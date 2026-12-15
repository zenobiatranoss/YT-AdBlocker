// these three fields of the player response are what schedules ads:
// adPlacements (preroll/midroll slots), adSlots (newer format), playerAds (old format).
// no key, no ad.
const adKeys = ["adPlacements", "adSlots", "playerAds"]

// same names for raw text, where we can't touch objects yet
const adKeyPattern = /"(?:adPlacements|adSlots|playerAds)"/g

// e.g. /youtubei/v1/player, /watch?..., /playlist?... we only touch responses from
// these, everything else (comments, search...) is left alone.
const playerDataPaths = /\/(?:youtubei\/v1\/(?:player|get_watch|reel\/reel_watch_sequence|navigation\/resolve_url)|watch|playlist)(?:$|\?)/

// `any` on purpose. youtube's shapes change every other week and typing them
// properly would break the build more often than it would catch bugs.
type Json = Record<string, any>

// typeof null === "object", so check null too
function isObject(value: unknown): value is Json {
  return value !== null && typeof value === "object"
}

// returns true if it deleted something, callers use that to decide whether to report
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

// shorts put ads in the feed as normal entries, e.g.
// { command: { reelWatchEndpoint: { adClientParams: { isAd: true } } } }
function isShortsAd(entry: unknown): boolean {
  return Boolean(
    (entry as Json)?.command?.reelWatchEndpoint?.adClientParams?.isAd
  )
}

// takes one response or an array of them (youtube sometimes sends [{...}, {...}]).
// mutates in place, because the page is going to read this very same object next.
export function pruneAds(data: unknown): boolean {
  let removed = false

  for (const item of Array.isArray(data) ? data : [data]) {
    if (!isObject(item)) {
      continue
    }

    // `|| removed` and not `removed ||`: we want to prune every target even after
    // the first hit, a short circuit would skip the others.
    removed = pruneObject(item) || removed
    // when you hover or click a video, youtube prefetches its player data inside the
    // navigation endpoint. if we don't clean that, the ad comes back on the next video.
    removed = pruneObject(item.playerResponse) || removed
    removed =
      pruneObject(
        (item as Json).endpoint?.watchEndpoint?.unserializedPrefetchData
          ?.playerResponse
      ) || removed

    // shorts: remove the entry itself, there's no key to delete
    if (Array.isArray(item.entries) && item.entries.some(isShortsAd)) {
      item.entries = item.entries.filter((entry: unknown) => !isShortsAd(entry))
      removed = true
    }
  }

  return removed
}

// used for responses that arrive as text. rewriting `"adSlots"` to `"no_ads"` is
// way cheaper than parse -> prune -> stringify, and the player doesn't care about
// unknown keys. only exact quoted key names match, so a value that merely
// contains the word (like "the adSlots field") is safe.
export function renameAdKeys(text: string): string {
  return text.replace(adKeyPattern, "\"no_ads\"")
}

// new URL(url, base) so relative urls work too (xhr gives us "/youtubei/v1/player?...")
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

// the dormant wall shows up as something like "bkaEnforcementMessageViewModel"
// inside auxiliaryUi.messageRenderers. matching the suffix survives small renames.
const enforcementKey = /EnforcementMessageViewModel$/

// turns a plain property into getter/setter that ignores writes.
// if onWrite() says "reject", the old value stays and the writer never knows.
// if they write the same value we let it through, no point fighting that.
function pin(target: Json, key: string, onWrite: () => boolean): void {
  let value = target[key]

  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: key in target,
    get: () => value,
    set: next => {
      if (next === value || !onWrite()) {
        value = next
      }
    }
  })
}

// background: youtube sends a perfectly playable response (status "OK") with the
// blocker warning hidden inside. later its own page code decides "this user has an
// adblocker" and overwrites status with an error. we can't stop the decision, but
// we can make the overwrite a no-op, so the video just keeps playing.
export function guardPlayability(
  data: unknown,
  onWrite: () => boolean
): void {
  for (const item of Array.isArray(data) ? data : [data]) {
    // only guard when BOTH are true: status is OK and the dormant wall is present.
    // a private video or a region block has an error status from the start and no wall,
    // so it passes through and the user still sees the real error.
    // the getter check is "did we already pin this one".
    if (!isObject(item)) {
      continue
    }

    for (const response of [item, item.playerResponse]) {
      const status = response?.playabilityStatus
      const messages = response?.auxiliaryUi?.messageRenderers

      if (
        status?.status !== "OK" ||
        !messages ||
        !Object.keys(messages).some(key => enforcementKey.test(key)) ||
        Object.getOwnPropertyDescriptor(response, "playabilityStatus")?.get
      ) {
        continue
      }

      // pin the fields youtube is known to rewrite first (status, reason, the error screen)
      for (const key of ["status", "reason", "errorScreen"]) {
        pin(status, key, onWrite)
      }

      // and the whole object, in case it assigns a fresh one instead of editing
      pin(response, "playabilityStatus", onWrite)

      // videoDetails gets swapped out too in some flows, keep the real one
      if (response.videoDetails) {
        pin(response, "videoDetails", onWrite)
      }
    }
  }
}
