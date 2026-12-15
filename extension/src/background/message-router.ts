import type { ExtensionMessage } from "../shared/types"
import {
  recordDetection,
  recordAdRequestBlocked,
  recordPlayerResponseIntercepted,
  recordAdDisplayed,
  recordInterruptionPrevented,
  recordPlaybackRecovery,
  getStatistics
} from "../storage/statistics"
import {
  getSettings,
  updateSettings
} from "../storage/settings"
import {
  failure,
  success,
  type MessageResponse
} from "../messaging/messages"
import {
  startRequestFiltering,
  stopRequestFiltering
} from "./request-manager"

// tell every open youtube tab that something changed, so the user doesn't have to
// refresh. the tab then re-reads the settings itself, see reload() in content.ts
async function notifyTabs(enabled: boolean): Promise<void> {
  if (!chrome.tabs?.query || !chrome.tabs?.sendMessage) {
    return
  }

  const tabs = await chrome.tabs.query({
    url: [
      "*://www.youtube.com/*",
      "*://youtube.com/*",
      "*://*.youtube.com/*"
    ]
  })

  await Promise.all(
    tabs
      .filter(tab => typeof tab.id === "number")
      // a tab that was opened before the extension loaded has no listener and the
      // promise rejects. that's normal, just swallow it.
      .map(tab =>
        chrome.tabs.sendMessage(tab.id!, {
          type: "protection-state-changed",
          enabled
        }).catch(() => {})
      )
  )
}

// one big switch. every branch must return a response, the popup waits for it.
export async function handleMessage(
  message: ExtensionMessage
): Promise<MessageResponse> {
  try {
    switch (message.type) {
      case "get-protection-state": {
        const settings = await getSettings()

        return success({
          enabled: settings.enabled
        })
      }

      // update storage first, then flip the network filter, then tell the tabs. in that
      // order, so a tab that re-reads settings never sees the old value.
      case "set-protection-state": {
        const settings = await updateSettings({
          enabled: message.enabled
        })

        if (settings.enabled) {
          startRequestFiltering()
        } else {
          stopRequestFiltering()
        }

        await notifyTabs(settings.enabled)

        return success(settings)
      }

      case "get-settings":
        return success(await getSettings())

      // the popup doesn't use this yet but hidePageAds / protectPlayback only matter
      // inside tabs, so they need the same ping as the main toggle
      case "update-settings": {
        const settings = await updateSettings(message.settings)

        await notifyTabs(settings.enabled)

        return success(settings)
      }

      case "get-statistics":
        return success(await getStatistics())

      // the guard in messages.ts used to reject this type, so this branch was dead code.
      // it's reachable now, the popup just doesn't ask for it yet.
      case "blocked-request-log": {
        const statistics = await getStatistics()
        return success(statistics.recentBlockedRequests)
      }

      // the content script sends this when youtube's "ad blockers not allowed" thing
      // showed up or got stopped. shows as "Warnings" in the popup.
      case "detection":
        await recordDetection(message.result.detectedAt)
        return success()

      // the rest is just counters for the popup
      case "ad-request-blocked":
        await recordAdRequestBlocked(message.details)
        return success()

      case "player-response-intercepted":
        await recordPlayerResponseIntercepted(
          message.removed ?? 0,
          message.details
        )
        return success()

      case "ad-displayed":
        await recordAdDisplayed(message.details)
        return success()

      case "interruption-prevented":
        await recordInterruptionPrevented()
        return success()

      case "playback-recovery":
        await recordPlaybackRecovery()
        return success()

      default:
        return failure("Unsupported extension message")
    }
  // never let an exception escape, the sender would wait forever for a reply
  } catch (error) {
    return failure(
      error instanceof Error ? error.message : "Unknown error"
    )
  }
}

