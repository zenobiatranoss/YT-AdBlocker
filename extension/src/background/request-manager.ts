import { getSettings } from "../storage/settings"
import { recordBlockedRequest } from "../storage/statistics"
import { parseRules, type ParsedRule } from "../rules/rule-parser"
import { youtubeRules } from "../generated/youtube-rules"
import { generalRules } from "../generated/general-rules"
import {
  createRuleEngine,
  type RuleEngine
} from "../rules/rule-engine"

// this runs once when the background script loads. only network + exception rules
// are kept, cosmetic ones are baked into youtube.css by the build.
// the big lists (easylist etc.) make this the slowest bit of startup, around tens of ms.
const rules = parseRules(
  [...youtubeRules, ...generalRules].join("\n")
).filter(
  rule =>
    rule.type === "network" ||
    rule.type === "exception"
)

let filter: RuleEngine | null = null
let installed = false
let enabled = true

export type CachedDecision = {
  blocked: boolean
  rule: string
  reason: string
  exception: boolean
  expiresAt: number
}

const decisionCache = new Map<string, CachedDecision>()

// youtube asks for the same url a lot in a short time (retries, preloads).
// 3s is long enough to save the work and short enough that a settings change
// shows up quickly.
const DECISION_CACHE_TTL = 3000
const MAX_CACHE_ENTRIES = 1024

// this is the "pre filter": the browser only wakes our listener for these patterns,
// so requests to your bank, github, whatever never even reach us.
const requestUrls = [
  "*://www.youtube.com/*",
  "*://youtube.com/*",
  "*://*.youtube.com/*",
  "*://googlevideo.com/*",
  "*://*.googlevideo.com/*",
  "*://doubleclick.net/*",
  "*://*.doubleclick.net/*",
  "*://googlesyndication.com/*",
  "*://*.googlesyndication.com/*",
  "*://googleadservices.com/*",
  "*://*.googleadservices.com/*",
  "*://adservice.google.com/*",
  "*://*.adservice.google.com/*",
  "*://imasdk.googleapis.com/*",
  "*://*.imasdk.googleapis.com/*",
  "*://googletagservices.com/*",
  "*://*.googletagservices.com/*",
  "*://googletagmanager.com/*",
  "*://*.googletagmanager.com/*",
  "*://2mdn.net/*",
  "*://*.2mdn.net/*"
]

// firefox gives us originUrl / documentUrl, chromium gives us initiator.
// the typings only know the chromium one.
type RequestDetails = chrome.webRequest.OnBeforeRequestDetails & {
  originUrl?: string
  documentUrl?: string
}

// the page that caused the request, e.g. "https://www.youtube.com/watch?v=abc".
// empty string when the browser doesn't tell us (some background fetches).
function requestOrigin(details: RequestDetails): string {
  return details.originUrl ?? details.documentUrl ?? details.initiator ?? ""
}

// method + type + origin + url. the origin matters: the same url can be fine for
// one page and blocked for another because of $domain= rules.
function cacheKey(
  details: chrome.webRequest.OnBeforeRequestDetails
): string {
  return [
    details.method,
    details.type,
    requestOrigin(details),
    details.url
  ].join("|")
}

// delete + set puts the entry at the end of the map, so the map order is
// "least recently used first" and eviction below is just "drop the first key"
function getCachedDecision(
  key: string
): CachedDecision | null {
  const cached = decisionCache.get(key)

  if (!cached) {
    return null
  }

  if (cached.expiresAt <= Date.now()) {
    decisionCache.delete(key)
    return null
  }

  decisionCache.delete(key)
  decisionCache.set(key, cached)

  return cached
}

// a plain Map keeps insertion order, which is all the lru we need here
function cacheDecision(
  key: string,
  decision: CachedDecision
): void {
  decisionCache.delete(key)
  decisionCache.set(key, decision)

  while (decisionCache.size > MAX_CACHE_ENTRIES) {
    const first = decisionCache.keys().next().value

    if (first === undefined) {
      break
    }

    decisionCache.delete(first)
  }
}

function hostnameFromUrl(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return null
  }
}

// endsWith(".youtube.com") on purpose: "notyoutube.com" must not match,
// "music.youtube.com" must.
function isYouTubeUrl(url: string): boolean {
  const hostname = hostnameFromUrl(url)

  if (!hostname) {
    return false
  }

  return (
    hostname === "youtube.com" ||
    hostname === "www.youtube.com" ||
    hostname.endsWith(".youtube.com")
  )
}

function isGoogleVideoUrl(url: string): boolean {
  const hostname = hostnameFromUrl(url)

  if (!hostname) {
    return false
  }

  return (
    hostname === "googlevideo.com" ||
    hostname.endsWith(".googlevideo.com")
  )
}

// hard coded on purpose. the rule lists are big and might skip a host, this is
// the short list of "if you see this, it's an ad" that we always check.
function isKnownAdHost(url: string): boolean {
  const hostname = hostnameFromUrl(url)

  if (!hostname) {
    return false
  }

  const hosts = [
    "doubleclick.net",
    "googlesyndication.com",
    "googleadservices.com",
    "adservice.google.com",
    "imasdk.googleapis.com",
    "googletagservices.com",
    "2mdn.net"
  ]

  return hosts.some(
    host =>
      hostname === host ||
      hostname.endsWith(`.${host}`)
  )
}

// these live on youtube.com itself, so a host check alone wouldn't catch them
function isYouTubeAdEndpoint(url: string): boolean {
  try {
    const parsed = new URL(url)

    if (
      parsed.hostname !== "www.youtube.com" &&
      parsed.hostname !== "youtube.com"
    ) {
      return false
    }

    return (
      parsed.pathname === "/get_midroll_info" ||
      parsed.pathname === "/api/stats/ads" ||
      parsed.pathname === "/ad_data" ||
      parsed.pathname === "/pagead/adview" ||
      parsed.pathname === "/pagead/interaction"
    )
  } catch {
    return false
  }
}

function isAdRelatedUrl(url: string): boolean {
  return (
    isKnownAdHost(url) ||
    isYouTubeAdEndpoint(url)
  )
}

// cheap early exit so we don't run the rule engine for unrelated stuff
function shouldCheckRules(
  details: chrome.webRequest.OnBeforeRequestDetails
): boolean {
  if (
    isYouTubeUrl(details.url) ||
    isGoogleVideoUrl(details.url) ||
    isAdRelatedUrl(details.url)
  ) {
    return true
  }

  const initiator = requestOrigin(details)

  return (
    isYouTubeUrl(initiator) ||
    isGoogleVideoUrl(initiator)
  )
}

// `initiator` feeds $domain= and $third-party rules, `resourceType` feeds $script, $image etc.
function createMatchContext(
  details: chrome.webRequest.OnBeforeRequestDetails
) {
  return {
    initiator: requestOrigin(details) || undefined,
    resourceType: details.type,
    method: details.method
  }
}

// no await: the blocking listener must answer immediately, and a failed stats write
// isn't worth cancelling anything for
function recordBlocked(
  details: chrome.webRequest.OnBeforeRequestDetails,
  rule: string,
  reason: string
): void {
  const event = {
    timestamp: Date.now(),
    url: details.url,
    resourceType: details.type,
    method: details.method,
    initiator: requestOrigin(details),
    rule,
    reason
  }

  void recordBlockedRequest(event).catch(() => {})
}

// "local" because an older version asked a native engine. that's gone, but the
// name stuck and renaming it wasn't worth the diff noise.
function localDecision(
  details: chrome.webRequest.OnBeforeRequestDetails
): CachedDecision {
  if (!filter) {
    return {
      blocked: false,
      rule: "",
      reason: "filter-unavailable",
      exception: false,
      expiresAt: Date.now() + DECISION_CACHE_TTL
    }
  }

  const decision = filter.decide(
    details.url,
    createMatchContext(details)
  )

  const rule = decision.matchedRule?.raw ?? ""

  const result: CachedDecision = {
    blocked: decision.blocked,
    rule,
    reason: decision.reason,
    exception: decision.exception,
    expiresAt: Date.now() + DECISION_CACHE_TTL
  }

  return result
}

// runs for every matching request, so keep it fast. must return a plain object,
// not a promise, otherwise the request waits (and firefox may time it out).
function handleRequest(
  details: chrome.webRequest.OnBeforeRequestDetails
): chrome.webRequest.BlockingResponse {
  // protection off: don't even look
  if (!enabled) {
    return {}
  }

  // the important one. an earlier version cancelled requests that youtube's own
  // page made (pagead stuff, ad pings) and that's exactly how youtube noticed us.
  // now the page's own traffic is untouched and the ads are removed from the
  // player data instead, see page/ad-pruner.ts.
  if (isYouTubeUrl(requestOrigin(details))) {
    return {}
  }

  // main_frame = the user typing a url or clicking a link. blocking that just looks
  // like the browser is broken, so never.
  if (
    !filter ||
    details.type === "main_frame" ||
    !shouldCheckRules(details)
  ) {
    return {}
  }

  const key = cacheKey(details)
  const cached = getCachedDecision(key)

  if (cached) {
    if (!cached.blocked) {
      return {}
    }

    recordBlocked(
      details,
      cached.rule || "cached-rule-match",
      cached.reason || "cached-network-rule"
    )

    return {
      cancel: true
    }
  }

  // cache miss, ask the engine and remember the answer (blocked or not)
  const decision = localDecision(details)

  cacheDecision(key, decision)

  if (!decision.blocked) {
    return {}
  }

  recordBlocked(
    details,
    decision.rule || "matched-rule",
    decision.reason
  )

  return {
    cancel: true
  }
}

// safe to call more than once: the popup toggle calls it every time you switch on
export function startRequestFiltering(): void {
  enabled = true

  if (
    installed ||
    typeof chrome === "undefined" ||
    !chrome.webRequest?.onBeforeRequest
  ) {
    return
  }

  filter = createRuleEngine(rules)

  chrome.webRequest.onBeforeRequest.addListener(
    handleRequest,
    {
      urls: requestUrls
    },
    ["blocking"]
  )

  installed = true

  // we can't await before addListener (see background.ts), so `enabled` starts true
  // and gets corrected a few ms later. worst case one early request is judged with
  // the default, which is "on".
  void getSettings().then(settings => {
    enabled = settings.enabled
  }).catch(() => {})
}

// we don't removeListener, just flip the flag. cheaper, and the listener
// returning {} for everything is basically free.
export function stopRequestFiltering(): void {
  enabled = false
  decisionCache.clear()
}
