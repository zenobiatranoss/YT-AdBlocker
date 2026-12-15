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
// every path resolves to a response, errors included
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

      case "set-protection-state": {
        const settings = await updateSettings({
          enabled: message.enabled
        })

        // keep the network filter in sync with the toggle
        if (settings.enabled) {
          startRequestFiltering()
        } else {
          stopRequestFiltering()
        }

        // notify open youtube tabs so no reload is needed
        if (chrome.tabs?.query && chrome.tabs?.sendMessage) {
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
              .map(tab =>
                // tabs without a content script reject, which is harmless
                chrome.tabs.sendMessage(tab.id!, {
                  type: "protection-state-changed",
                  enabled: settings.enabled
                }).catch(() => {})
              )
          )
        }

        return success(settings)
      }

      case "get-settings":
        return success(await getSettings())

      case "update-settings":
        return success(await updateSettings(message.settings))

      case "get-statistics":
        return success(await getStatistics())

      // currently unreachable: isextensionmessage() in messages.ts doesn't accept this type
      case "blocked-request-log": {
        const statistics = await getStatistics()
        return success(statistics.recentBlockedRequests)
      }

      // sent when youtube's blocker warning is intercepted or dismissed
      case "detection":
        await recordDetection(message.result.detectedAt)
        return success()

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
  } catch (error) {
    return failure(
      error instanceof Error ? error.message : "Unknown error"
    )
  }
}

