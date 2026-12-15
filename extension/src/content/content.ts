import { requestData, sendMessage } from "../messaging/client"
import type { ExtensionMessage, ProtectionSettings } from "../shared/types"
import { createAdSkipper } from "../youtube/ads/ad-skipper"
import { dismissEnforcement } from "../youtube/ads/enforcement"

let enabled = false
let enforcementTimer: number | null = null

// the background may still be waking up; a lost counter update is acceptable
function send(message: ExtensionMessage): void {
  void sendMessage(message).catch(() => {})
}

const skipper = createAdSkipper({
  onAdStart: () => send({ type: "ad-displayed", details: "dom" }),
  onAdSkipped: () => send({ type: "interruption-prevented" })
})

// the page script and stylesheet need the state synchronously,
// so it goes through localstorage and a root attribute
function publishState(): void {
  // no marker is left on the page while protection is on
  try {
    if (enabled) {
      window.localStorage.removeItem("__nb_off")
    } else {
      window.localStorage.setItem("__nb_off", "1")
    }
    // flag name used by older versions
    window.localStorage.removeItem("yt-adblocker-off")
  } catch {
  }

  document.documentElement.toggleAttribute("data-nb-off", !enabled)
}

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

function checkEnforcement(): void {
  if (dismissEnforcement()) {
    reportWarning()
  }
}

function apply(next: boolean): void {
  enabled = next
  publishState()

  if (enabled) {
    skipper.start()
    // ??= guards against stacking intervals
    enforcementTimer ??= window.setInterval(checkEnforcement, 1000)
    return
  }

  skipper.stop()

  if (enforcementTimer !== null) {
    window.clearInterval(enforcementTimer)
    enforcementTimer = null
  }
}

// the page world has no extension apis, so it reports through this event.
// the name is deliberately meaningless.
window.addEventListener("__nb_pr", event => {
  if (!enabled) return

  const detail = (event as CustomEvent).detail

  // "wall": an attempt to write the blocker error was rejected
  if (detail?.source === "wall") {
    reportWarning()
    return
  }

  send({
    type: "player-response-intercepted",
    removed: 1,
    details: String(detail?.source ?? "unknown")
  })
})

chrome.runtime.onMessage.addListener(message => {
  if (
    message?.type === "protection-state-changed" &&
    typeof message.enabled === "boolean"
  ) {
    apply(message.enabled)
  }
})

// if the background can't answer, default to protected
void requestData<ProtectionSettings>({ type: "get-settings" })
  .then(settings => apply(settings.enabled))
  .catch(() => apply(true))
