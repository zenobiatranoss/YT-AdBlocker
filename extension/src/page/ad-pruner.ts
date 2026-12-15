// fields of the player response that schedule ads
const adKeys = ["adPlacements", "adSlots", "playerAds"]

// same fields, for rewriting raw response text
const adKeyPattern = /"(?:adPlacements|adSlots|playerAds)"/g

// endpoints whose responses carry player data
const playerDataPaths = /\/(?:youtubei\/v1\/(?:player|get_watch|reel\/reel_watch_sequence|navigation\/resolve_url)|watch|playlist)(?:$|\?)/

type Json = Record<string, any>

// typeof null is "object", thanks javascript
function isObject(value: unknown): value is Json {
  return value !== null && typeof value === "object"
}

function pruneObject(value: unknown): boolean {
  if (!isObject(value)) {
    return false
  }

  let removed = false

  for (const key of adKeys) {
    if (key in value) {
      delete value[key]
      removed = true
    }
  }

  return removed
}

// in the shorts feed an ad is a normal entry flagged with isad
function isShortsAd(entry: unknown): boolean {
  return Boolean(
    (entry as Json)?.command?.reelWatchEndpoint?.adClientParams?.isAd
  )
}

// edits the data in place and reports whether anything was removed
export function pruneAds(data: unknown): boolean {
  let removed = false

  for (const item of Array.isArray(data) ? data : [data]) {
    if (!isObject(item)) {
      continue
    }

    removed = pruneObject(item) || removed
    removed = pruneObject(item.playerResponse) || removed
    // player data prefetched during link resolution
    removed =
      pruneObject(
        (item as Json).endpoint?.watchEndpoint?.unserializedPrefetchData
          ?.playerResponse
      ) || removed

    if (Array.isArray(item.entries) && item.entries.some(isShortsAd)) {
      item.entries = item.entries.filter((entry: unknown) => !isShortsAd(entry))
      removed = true
    }
  }

  return removed
}

// renaming avoids a parse and re-serialize; the player ignores unknown keys
export function renameAdKeys(text: string): string {
  return text.replace(adKeyPattern, "\"no_ads\"")
}

// restricted to youtube hosts so unrelated responses are never touched
export function isPlayerDataUrl(url: string): boolean {
  try {
    const parsed = new URL(url, "https://www.youtube.com")

    return (
      (parsed.hostname === "youtube.com" ||
        parsed.hostname.endsWith(".youtube.com")) &&
      playerDataPaths.test(parsed.pathname)
    )
  } catch {
    return false
  }
}

// matches the ad blocker dialog's renderer key
const enforcementKey = /EnforcementMessageViewModel$/

// freezes one property: later writes are dropped without throwing
function pin(target: Json, key: string, onWrite: () => boolean): void {
  let value = target[key]

  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: key in target,
    get: () => value,
    // rewriting the same value is allowed; a change goes through only if onwrite() is false
    set: next => {
      if (next === value || !onWrite()) {
        value = next
      }
    }
  })
}

// youtube ships the warning dormant inside a playable response, and page code
// later flips the status once it decides a blocker is present. pinning the
// status defeats that. onwrite() returns true to reject a write.
export function guardPlayability(
  data: unknown,
  onWrite: () => boolean
): void {
  for (const item of Array.isArray(data) ? data : [data]) {
    if (!isObject(item)) {
      continue
    }

    for (const response of [item, item.playerResponse]) {
      const status = response?.playabilityStatus
      const messages = response?.auxiliaryUi?.messageRenderers

    // both conditions must hold, so real errors such as private videos pass through.
    // the getter check prevents pinning twice.
      if (
        status?.status !== "OK" ||
        !messages ||
        !Object.keys(messages).some(key => enforcementKey.test(key)) ||
        Object.getOwnPropertyDescriptor(response, "playabilityStatus")?.get
      ) {
        continue
      }

      for (const key of ["status", "reason", "errorScreen"]) {
        pin(status, key, onWrite)
      }

      // also block replacing the whole object
      pin(response, "playabilityStatus", onWrite)

      if (response.videoDetails) {
        pin(response, "videoDetails", onWrite)
      }
    }
  }
}
