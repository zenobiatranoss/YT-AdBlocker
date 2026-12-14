import { requestData, sendMessage } from "../messaging/client"
import type { ExtensionMessage, ProtectionSettings } from "../shared/types"
import { createAdSkipper } from "../youtube/ads/ad-skipper"
import { dismissEnforcement } from "../youtube/ads/enforcement"

let enabled = false
let enforcementTimer: number | null = null

function send(message: ExtensionMessage): void {
  void sendMessage(message).catch(() => {})
}

const skipper = createAdSkipper({
  onAdStart: () => send({ type: "ad-displayed", details: "dom" }),
  onAdSkipped: () => send({ type: "interruption-prevented" })
})

// The page world script and the stylesheet read these flags synchronously.
function publishState(): void {
  try {
    window.localStorage.setItem("yt-adblocker-off", enabled ? "0" : "1")
  } catch {
    // storage can be blocked by the user
  }

  document.documentElement.toggleAttribute("data-yt-adblocker-off", !enabled)
}

function apply(next: boolean): void {
  enabled = next
  publishState()

  if (enabled) {
    skipper.start()
    enforcementTimer ??= window.setInterval(() => dismissEnforcement(), 1000)
    return
  }

  skipper.stop()

  if (enforcementTimer !== null) {
    window.clearInterval(enforcementTimer)
    enforcementTimer = null
  }
}

window.addEventListener("yt-adblocker-player-response", event => {
  if (!enabled) return

  const detail = (event as CustomEvent).detail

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

void requestData<ProtectionSettings>({ type: "get-settings" })
  .then(settings => apply(settings.enabled))
  .catch(() => apply(true))
