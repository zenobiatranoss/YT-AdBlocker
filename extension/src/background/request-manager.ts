import { getSettings } from "../storage/settings"
import { recordBlockedRequest } from "../storage/statistics"
import { parseRules, type ParsedRule } from "../rules/rule-parser"
import { youtubeRules } from "../generated/youtube-rules"
import { generalRules } from "../generated/general-rules"
import {
  createRuleEngine,
  type RuleEngine
} from "../rules/rule-engine"

// parsed once at load. cosmetic rules are handled by the generated stylesheet.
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

// short ttl, so a stale verdict never lives long
const DECISION_CACHE_TTL = 3000
const MAX_CACHE_ENTRIES = 1024

// only youtube, its video servers and known ad hosts are observed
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

// firefox-only fields missing from the chrome typings
type RequestDetails = chrome.webRequest.OnBeforeRequestDetails & {
  originUrl?: string
  documentUrl?: string
}

// firefox: originurl / documenturl. chromium: initiator.
function requestOrigin(details: RequestDetails): string {
  return details.originUrl ?? details.documentUrl ?? details.initiator ?? ""
}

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

// lru: a hit moves the entry to the end of the map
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

// a map iterates in insertion order, so the first key is the oldest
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

// exact host or subdomain, so notyoutube.com doesn't match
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

// first-party ad endpoints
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

function createMatchContext(
  details: chrome.webRequest.OnBeforeRequestDetails
) {
  return {
    initiator: requestOrigin(details) || undefined,
    resourceType: details.type,
    method: details.method
  }
}

// not awaited: the request must not wait on storage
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

// blocking listener, has to return synchronously
function handleRequest(
  details: chrome.webRequest.OnBeforeRequestDetails
): chrome.webRequest.BlockingResponse {
  if (!enabled) {
    return {}
  }

  // youtube detects cancelled or faked requests coming from its own pages.
  // ads are stripped from the player data instead, so this traffic is left alone.
  if (isYouTubeUrl(requestOrigin(details))) {
    return {}
  }

  // a top-level navigation is never cancelled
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

export function startRequestFiltering(): void {
  enabled = true

  if (
    installed ||
    typeof chrome === "undefined" ||
    !chrome.webRequest?.onBeforeRequest
  ) {
    return
  }

  // built here so the first request doesn't pay for it
  filter = createRuleEngine(rules)

  chrome.webRequest.onBeforeRequest.addListener(
    handleRequest,
    {
      urls: requestUrls
    },
    ["blocking"]
  )

  installed = true

  // apply the saved toggle after registering, without delaying registration
  void getSettings().then(settings => {
    enabled = settings.enabled
  }).catch(() => {})
}

// the listener stays registered and simply lets everything through
export function stopRequestFiltering(): void {
  enabled = false
  decisionCache.clear()
}
