import { getSettings, saveSettings } from "../storage/settings"
import {
  getDefaultStatistics,
  getStatistics
} from "../storage/statistics"

type InstallReason =
  | "install"
  | "update"
  | "browser_update"
  | "shared_module_update"

type InstallDetails = {
  reason: InstallReason
  previousVersion?: string
}

type InstalledEvent = {
  addListener: (listener: (details: InstallDetails) => void | Promise<void>) => void
}

// under vitest there's no `chrome` at all, so don't poke it blindly
function hasInstalledEvent(): boolean {
  return (
    typeof chrome !== "undefined" &&
    Boolean(chrome.runtime?.onInstalled)
  )
}

// saving what we just read looks pointless but it isn't: getSettings() fills in
// defaults for any field missing, so someone upgrading from 0.1 ends up with the
// new fields written to disk instead of "undefined until they touch the popup"
export async function prepareExtension(): Promise<void> {
  const settings = await getSettings()
  await saveSettings(settings)

  await getStatistics()

  const storage = chrome.storage.local
  const result = await storage.get("statistics")

  // fresh install. getStatistics() above already returns zeros, but it doesn't
  // persist them, so we write them once to have something in storage
  if (!result.statistics) {
    await storage.set({
      statistics: getDefaultStatistics()
    })
  }
}

// onInstalled fires for install, update and browser update. we do the same
// (idempotent) setup for all of them, no need to branch on the reason
export function startLifecycle(): void {
  if (!hasInstalledEvent()) {
    throw new Error("Browser lifecycle API is not available")
  }

  const event = chrome.runtime.onInstalled as unknown as InstalledEvent

  event.addListener(async () => {
    await prepareExtension()
  })
}
