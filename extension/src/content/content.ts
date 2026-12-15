import { requestData, sendMessage } from "../messaging/client"
import type { ExtensionMessage, ProtectionSettings } from "../shared/types"
import { createAdSkipper } from "../youtube/ads/ad-skipper"
import { dismissEnforcement } from "../youtube/ads/enforcement"

// the three flags start at defaults and get replaced as soon as the settings arrive
let enabled = false
let hidePageAds = true
let protectPlayback = true
let enforcementTimer: number | null = null

// fire and forget. if the background is asleep and the message fails we lose one
// counter tick, who cares.
function send(message: ExtensionMessage): void {
  void sendMessage(message).catch(() => {})
}

const skipper = createAdSkipper({
  onAdStart: () => send({ type: "ad-displayed", details: "dom" }),
  onAdSkipped: () => send({ type: "interruption-prevented" })
})

// two channels, because two different readers:
// - localStorage: page-interceptor.ts runs in the page world, can't call browser apis,
//   and needs the answer before the first youtube script. localStorage is sync.
// - html attributes: the stylesheet can only react to dom state.
function publishState(): void {
  // when protection is on we remove the flag instead of writing "0". leaves nothing
  // on the page that a site could look for.
  try {
    if (enabled) {
      window.localStorage.removeItem("__nb_off")
    } else {
      window.localStorage.setItem("__nb_off", "1")
    }
    // old flag name from 0.1.x, clean it up so it doesn't confuse anyone
    window.localStorage.removeItem("yt-adblocker-off")

    if (protectPlayback) {
      window.localStorage.removeItem("__nb_np")
    } else {
      window.localStorage.setItem("__nb_np", "1")
    }
  // localStorage can throw (blocked cookies, private mode quirks). the defaults
  // (everything on) are the right fallback, so nothing to do here.
  } catch {
  }

  document.documentElement.toggleAttribute("data-nb-off", !enabled)
  document.documentElement.toggleAttribute("data-nb-nocss", !hidePageAds)
}

// counts a "blocker warning stopped" in the popup
function reportWarning(): void {
  send({
    type: "detection",
    result: {
      detected: true,
      confidence: 100,
      source: "dom",
      detectedAt: Date.now()
    }
  })
}

// dismissEnforcement() is a no-op when there's no dialog, so calling it every
// second is fine
function checkEnforcement(): void {
  if (dismissEnforcement()) {
    reportWarning()
  }
}

// single place that turns features on/off from a settings object.
// call it as often as you like, it only does what changed.
function apply(settings: ProtectionSettings): void {
  enabled = settings.enabled
  hidePageAds = settings.hidePageAds
  protectPlayback = settings.protectPlayback
  publishState()

  if (enabled) {
    skipper.start()
  } else {
    skipper.stop()
  }

  // the dialog remover is part of "protect playback", so it follows that switch too
  const wantTimer = enabled && protectPlayback

  if (wantTimer) {
    // ??= so repeated apply() calls don't stack intervals
    enforcementTimer ??= window.setInterval(checkEnforcement, 1000)
  } else if (enforcementTimer !== null) {
    window.clearInterval(enforcementTimer)
    enforcementTimer = null
  }
}

// used when the popup or background says something changed
function reload(): void {
  void requestData<ProtectionSettings>({ type: "get-settings" })
    .then(apply)
    .catch(() => {})
}

// the page world script can't call chrome.runtime, so it dispatches this event
// on window and we forward it. the odd name is on purpose, a readable one like
// "adblock-event" would be trivial for a site to listen for.
window.addEventListener("__nb_pr", event => {
  if (!enabled) return

  const detail = (event as CustomEvent).detail

  // "wall" = youtube tried to flip the video to an error and we refused
  if (detail?.source === "wall") {
    reportWarning()
    return
  }

  // anything else means ads were cut out of player data, `source` says which hook
  // caught it (json / fetch / xhr / initial)
  send({
    type: "player-response-intercepted",
    removed: 1,
    details: String(detail?.source ?? "unknown")
  })
})

// "protection-state-changed" is just a ping now, the real values come from
// get-settings so there's one source of truth
chrome.runtime.onMessage.addListener(message => {
  if (message?.type === "protection-state-changed") {
    reload()
  }
})

void requestData<ProtectionSettings>({ type: "get-settings" })
  .then(apply)
  .catch(() =>
    apply({
      enabled: true,
      hidePageAds: true,
      protectPlayback: true,
      collectStatistics: true
    })
  )
