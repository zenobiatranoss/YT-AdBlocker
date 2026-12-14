import { describe, expect, it } from "vitest"
import {
  isPlayerDataUrl,
  pruneAds,
  renameAdKeys
} from "../../../extension/src/page/ad-pruner"

describe("ad pruner", () => {
  it("removes ad data and keeps playback data", () => {
    const data = {
      adSlots: [1],
      playerResponse: { adPlacements: [1], videoDetails: { videoId: "a" } }
    }

    expect(pruneAds(data)).toBe(true)
    expect(data).toEqual({ playerResponse: { videoDetails: { videoId: "a" } } })
  })

  it("leaves playability errors alone", () => {
    const data = {
      playabilityStatus: { status: "LOGIN_REQUIRED", reason: "private" }
    }

    expect(pruneAds(data)).toBe(false)
    expect(data.playabilityStatus.status).toBe("LOGIN_REQUIRED")
  })

  it("removes Shorts ads", () => {
    const ad = {
      command: { reelWatchEndpoint: { adClientParams: { isAd: true } } }
    }
    const data = { entries: [ad, { command: {} }] }

    expect(pruneAds(data)).toBe(true)
    expect(data.entries).toHaveLength(1)
  })

  it("renames keys in response text but not inside strings", () => {
    expect(renameAdKeys('{"adSlots":[],"t":"\\"adSlots\\""}'))
      .toBe('{"no_ads":[],"t":"\\"adSlots\\""}')
  })

  it("only treats YouTube player data URLs as such", () => {
    expect(isPlayerDataUrl("/youtubei/v1/player?key=1")).toBe(true)
    expect(isPlayerDataUrl("https://m.youtube.com/watch?v=1")).toBe(true)
    expect(isPlayerDataUrl("https://example.com/youtubei/v1/player")).toBe(false)
    expect(isPlayerDataUrl("https://www.youtube.com/s/player/x/base.js")).toBe(false)
  })
})
