export type ProtectionState = "enabled" | "disabled"

export type DetectionSource =
  | "dom"
  | "player"
  | "behavior"
  | "network"

export type DetectionResult = {
  detected: boolean
  confidence: number
  source: DetectionSource
  detectedAt: number
}

// not used by anything right now, kept for future playback checks
export type PlaybackSnapshot = {
  videoId: string | null
  currentTime: number
  duration: number
  paused: boolean
  seeking: boolean
  playbackRate: number
  capturedAt: number
}

// what one row in the popup's "Recent events" looks like
export type StatisticsEvent = {
  type:
    | "ad-detected"
    | "request-blocked"
    | "player-response"
    | "ad-placement"
    | "ad-displayed"
    | "interruption-prevented"
    | "playback-recovery"
  timestamp: number
  details?: string
}

export type BlockedRequestEvent = {
  timestamp: number
  url: string
  resourceType: string
  method: string
  initiator: string
  rule: string
}

// the counters. note adPlacementsRemoved counts *batches* with ads removed, not
// individual ads, because that's what we can observe cheaply.
export type ProtectionStatistics = {
  detections: number
  interruptionsPrevented: number
  playbackRecoveries: number
  adRequestsBlocked: number
  playerResponsesIntercepted: number
  adPlacementsRemoved: number
  adsDisplayed: number
  lastDetectionAt: number | null
  lastEvent: StatisticsEvent | null
  recentEvents: StatisticsEvent[]
  recentBlockedRequests: BlockedRequestEvent[]
}

export type ProtectionSettings = {
  enabled: boolean
  hidePageAds: boolean
  protectPlayback: boolean
  collectStatistics: boolean
}

export type ExtensionMessage =
  | { type: "get-protection-state" }
  | { type: "set-protection-state"; enabled: boolean }
  | { type: "get-settings" }
  | { type: "update-settings"; settings: Partial<ProtectionSettings> }
  | { type: "get-statistics" }
  | { type: "blocked-request-log" }
  | { type: "detection"; result: DetectionResult }
  | { type: "ad-request-blocked"; details?: string }
  | { type: "player-response-intercepted"; removed?: number; details?: string }
  | { type: "ad-displayed"; details?: string }
  | { type: "interruption-prevented" }
  | { type: "playback-recovery" }
  | { type: "protection-state-changed"; enabled: boolean }

