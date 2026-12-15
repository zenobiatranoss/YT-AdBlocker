// the popup. plain dom code, no framework, it's a 360px window.
import { requestData, sendMessage } from "../src/messaging/client"
import type {
  ProtectionSettings,
  ProtectionStatistics,
  StatisticsEvent
} from "../src/shared/types"

const status = document.querySelector("#status")
const toggle = document.querySelector("#toggle")
const warnings = document.querySelector("#warnings")
const displayed = document.querySelector("#displayed")
const playerResponses = document.querySelector("#player-responses")
const placements = document.querySelector("#placements")
const prevented = document.querySelector("#prevented")
const lastEvent = document.querySelector("#last-event")
const lastEventTime = document.querySelector("#last-event-time")
const eventList = document.querySelector("#event-list")
const statisticsToggle = document.querySelector("#statistics-toggle")
const statisticsPanel = document.querySelector("#statistics-panel")

// textContent only. building html from strings is how you get xss in an extension popup.
function setText(
  element: Element | null,
  value: string
): void {
  if (element) {
    element.textContent = value
  }
}

function eventName(event: StatisticsEvent): string {
  const names: Record<StatisticsEvent["type"], string> = {
    "ad-detected": "Blocker warning stopped",
    "request-blocked": "Ad request blocked",
    "player-response": "Player response modified",
    "ad-placement": "Ad placement removed",
    "ad-displayed": "Ad appeared",
    "interruption-prevented": "Ad skipped",
    "playback-recovery": "Playback recovered"
  }

  return names[event.type]
}

function eventTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString()
}

function renderEvents(
  events: StatisticsEvent[]
): void {
  if (!eventList) {
    return
  }

  eventList.replaceChildren()

  if (events.length === 0) {
    const empty = document.createElement("span")
    empty.className = "event-meta"
    empty.textContent = "No events yet"
    eventList.appendChild(empty)
    return
  }

  for (const event of [...events].reverse()) {
    const item = document.createElement("div")
    item.className = "event"

    const name = document.createElement("span")
    name.className = "event-name"
    name.textContent = eventName(event)

    const meta = document.createElement("span")
    meta.className = "event-meta"
    meta.textContent = [
      eventTime(event.timestamp),
      event.details ?? ""
    ].filter(Boolean).join(" · ")

    item.append(name, meta)
    eventList.appendChild(item)
  }
}

function renderStatistics(
  statistics: ProtectionStatistics
): void {
  setText(warnings, String(statistics.detections))
  setText(displayed, String(statistics.adsDisplayed))
  setText(
    playerResponses,
    String(statistics.playerResponsesIntercepted)
  )
  setText(placements, String(statistics.adPlacementsRemoved))
  setText(
    prevented,
    String(statistics.interruptionsPrevented)
  )
  if (statistics.lastEvent) {
    setText(
      lastEvent,
      eventName(statistics.lastEvent)
    )
    setText(
      lastEventTime,
      eventTime(statistics.lastEvent.timestamp)
    )
  } else {
    setText(lastEvent, "No events yet")
    setText(lastEventTime, "")
  }

  renderEvents(statistics.recentEvents)
}

// two requests, then one paint. if the background isn't ready the message
// shows up in the status line instead of an empty popup.
async function refresh(): Promise<void> {
  try {
    const settings =
      await requestData<ProtectionSettings>({
        type: "get-settings"
      })

    const statistics =
      await requestData<ProtectionStatistics>({
        type: "get-statistics"
      })

    setText(status, settings.enabled ? "Active" : "Disabled")

    setText(
      toggle,
      settings.enabled ? "Turn off" : "Turn on"
    )

    renderStatistics(statistics)
  } catch (error) {
    setText(
      status,
      error instanceof Error
        ? error.message
        : String(error)
    )
  }
}

// read the current value again instead of trusting the button text
toggle?.addEventListener(
  "click",
  async () => {
    const settings =
      await requestData<ProtectionSettings>({
        type: "get-settings"
      })

    await sendMessage({
      type: "set-protection-state",
      enabled: !settings.enabled
    })

    await refresh()
  }
)

statisticsToggle?.addEventListener("click", () => {
  if (!statisticsPanel || !statisticsToggle) {
    return
  }

  const expanded = statisticsPanel.classList.toggle("expanded")

  statisticsToggle.textContent = ""
  statisticsToggle.appendChild(document.createTextNode("Statistics "))

  const arrow = document.createElement("span")
  arrow.textContent = expanded ? "▴" : "▾"
  statisticsToggle.appendChild(arrow)
})

void refresh()

