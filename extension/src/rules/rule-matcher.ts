import type { ParsedRule } from "./rule-parser"

export type RuleMatchContext = {
  initiator?: string
  resourceType?: string
  method?: string
  thirdParty?: boolean
}

// not escaping * and ^ here, they have their own meaning in filters
function escapeRegex(value: string): string {
  return value.replace(
    /[.+?^${}()|[\]\\]/g,
    "\\$&"
  )
}

// "a.example.com" matches "example.com", "badexample.com" doesn't
function domainMatches(
  hostname: string,
  domain: string
): boolean {
  const host = hostname.toLowerCase().replace(/^\.+/, "")
  const target = domain.toLowerCase().replace(/^\.+/, "")

  return host === target || host.endsWith(`.${target}`)
}

function hostnameFromUrl(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return null
  }
}

// quick and dirty "main domain": good enough to tell youtube.com from
// doubleclick.net. a proper public suffix list would be overkill here.
function getSite(hostname: string): string {
  const parts = hostname.split(".").filter(Boolean)

  if (parts.length <= 2) {
    return parts.join(".")
  }

  const secondLevelSuffixes = new Set([
    "co.uk",
    "org.uk",
    "ac.uk",
    "gov.uk",
    "com.au",
    "net.au",
    "org.au",
    "co.jp",
    "co.nz",
    "com.br",
    "com.cn",
    "com.mx",
    "co.in"
  ])

  const suffix = parts.slice(-2).join(".")

  if (secondLevelSuffixes.has(parts.slice(-2).join("."))) {
    return parts.slice(-3).join(".")
  }

  return suffix
}

function getThirdParty(
  url: string,
  initiator?: string
): boolean | null {
  if (!initiator) {
    return null
  }

  const targetHost = hostnameFromUrl(url)
  const sourceHost = hostnameFromUrl(initiator)

  if (!targetHost || !sourceHost) {
    return null
  }

  return getSite(targetHost) !== getSite(sourceHost)
}

// $domain=youtube.com means "only when the page is on youtube", ~ negates
function matchesDomainContext(
  domains: string[],
  context?: RuleMatchContext
): boolean {
  if (domains.length === 0) {
    return true
  }

  const initiator = context?.initiator

  if (!initiator) {
    return false
  }

  const hostname = hostnameFromUrl(initiator)

  if (!hostname) {
    return false
  }

  let included = false
  let hasIncludedDomain = false

  for (const domain of domains) {
    if (!domain) {
      continue
    }

    if (domain.startsWith("~")) {
      if (
        domainMatches(
          hostname,
          domain.slice(1)
        )
      ) {
        return false
      }

      continue
    }

    hasIncludedDomain = true

    if (domainMatches(hostname, domain)) {
      included = true
    }
  }

  return hasIncludedDomain ? included : true
}

function matchesRequestOptions(
  rule: ParsedRule,
  url: string,
  context?: RuleMatchContext
): boolean {
  if (rule.resourceTypes.length > 0) {
    if (
      !context?.resourceType ||
      !rule.resourceTypes.includes(context.resourceType)
    ) {
      return false
    }
  }

  if (
    context?.resourceType &&
    rule.excludedResourceTypes.includes(context.resourceType)
  ) {
    return false
  }

  if (rule.thirdParty !== null) {
    const thirdParty =
      context?.thirdParty ??
      getThirdParty(url, context?.initiator)

    if (
      thirdParty === null ||
      thirdParty !== rule.thirdParty
    ) {
      return false
    }
  }

  return true
}

// bad regexes exist in public lists, one of them must not crash everything
function matchRegexRule(
  pattern: string,
  target: string
): boolean {
  try {
    return new RegExp(
      pattern.slice(1, -1),
      "i"
    ).test(target)
  } catch {
    return false
  }
}

const compiled = new Map<string, RegExp>()

// "||" is handled elsewhere, this one is for plain patterns:
// `ads*banner^` -> /ads.*banner(?:[^a-z0-9._%-]|$)/i
function compile(pattern: string): RegExp {
  const cached = compiled.get(pattern)

  if (cached) {
    return cached
  }

  let source = pattern

  const startAnchored = source.startsWith("|")
  const endAnchored = source.endsWith("|")

  if (startAnchored) {
    source = source.slice(1)
  }

  if (endAnchored) {
    source = source.slice(0, -1)
  }

  let regexSource = ""

  for (const char of source) {
    if (char === "*") {
      regexSource += ".*"
      continue
    }

    if (char === "^") {
      regexSource += "(?:[^a-zA-Z0-9._%-]|$)"
      continue
    }

    regexSource += escapeRegex(char)
  }

  const expression = new RegExp(
    `${startAnchored ? "^" : ""}${regexSource}${endAnchored ? "$" : ""}`,
    "i"
  )

  compiled.set(pattern, expression)

  return expression
}

function matchPattern(
  pattern: string,
  target: string
): boolean {
  return compile(pattern).test(target)
}

// "||example.com/ads" = host is example.com (or a subdomain) AND path starts with /ads
function matchDomainAnchor(
  pattern: string,
  target: string
): boolean {
  const source = pattern.slice(2)

  let hostEnd = source.search(/[\/^*|]/)

  if (hostEnd < 0) {
    hostEnd = source.length
  }

  const hostPattern = source
    .slice(0, hostEnd)
    .toLowerCase()

  const hostname = hostnameFromUrl(target)

  if (
    !hostPattern ||
    !hostname ||
    !domainMatches(hostname, hostPattern)
  ) {
    return false
  }

  const remainder = source.slice(hostEnd)

  if (!remainder || remainder === "^") {
    return true
  }

  let targetUrl: URL

  try {
    targetUrl = new URL(target)
  } catch {
    return false
  }

  const targetPath =
    `${targetUrl.pathname}${targetUrl.search}${targetUrl.hash}`

  if (remainder.startsWith("/")) {
    return matchPattern(`|${remainder}`, targetPath)
  }

  if (remainder.startsWith("^")) {
    return matchPattern(
      `|/*${remainder.slice(1)}`,
      targetPath
    ) || matchPattern(remainder.slice(1), targetPath)
  }

  return matchPattern(
    remainder,
    targetPath
  )
}

export function matchRule(
  rule: ParsedRule,
  url: string,
  context?: RuleMatchContext
): boolean {
  if (rule.type === "cosmetic") {
    return false
  }

  if (!matchesDomainContext(rule.domains, context)) {
    return false
  }

  if (!matchesRequestOptions(rule, url, context)) {
    return false
  }

  const target = url.trim().toLowerCase()

  if (rule.isRegex) {
    return matchRegexRule(rule.pattern, target)
  }

  if (rule.pattern.startsWith("||")) {
    return matchDomainAnchor(rule.pattern, target)
  }

  return matchPattern(rule.pattern, target)
}

export function matchCosmeticRule(
  rule: ParsedRule,
  hostname: string
): boolean {
  if (rule.type !== "cosmetic") {
    return false
  }

  if (rule.domains.length === 0) {
    return true
  }

  const normalized = hostname.toLowerCase()

  let included = false
  let hasIncludedDomain = false

  for (const domain of rule.domains) {
    if (domain.startsWith("~")) {
      if (
        domainMatches(
          normalized,
          domain.slice(1)
        )
      ) {
        return false
      }

      continue
    }

    hasIncludedDomain = true

    if (domainMatches(normalized, domain)) {
      included = true
    }
  }

  return hasIncludedDomain ? included : true
}
