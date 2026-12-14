const adKeys = ["adPlacements", "adSlots", "playerAds"]

const adKeyPattern = /"(?:adPlacements|adSlots|playerAds)"/g

const playerDataPaths = /\/(?:youtubei\/v1\/(?:player|get_watch|reel\/reel_watch_sequence)|watch|playlist)(?:$|\?)/

type Json = Record<string, any>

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

function isShortsAd(entry: unknown): boolean {
  return Boolean(
    (entry as Json)?.command?.reelWatchEndpoint?.adClientParams?.isAd
  )
}

export function pruneAds(data: unknown): boolean {
  let removed = false

  for (const item of Array.isArray(data) ? data : [data]) {
    if (!isObject(item)) {
      continue
    }

    removed = pruneObject(item) || removed
    removed = pruneObject(item.playerResponse) || removed

    if (Array.isArray(item.entries) && item.entries.some(isShortsAd)) {
      item.entries = item.entries.filter((entry: unknown) => !isShortsAd(entry))
      removed = true
    }
  }

  return removed
}

export function renameAdKeys(text: string): string {
  return text.replace(adKeyPattern, "\"no_ads\"")
}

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
