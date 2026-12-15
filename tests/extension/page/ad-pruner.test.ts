import { describe, expect, it } from "vitest"
import {
  guardPlayability,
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

  it("removes prefetched player ads", () => {
    const prefetch = { playerResponse: { adSlots: [1] } }
    const data = {
      endpoint: { watchEndpoint: { unserializedPrefetchData: prefetch } }
    }

    expect(pruneAds(data)).toBe(true)
    expect(prefetch.playerResponse).toEqual({})
  })

  // simulates youtube flipping a playable response to an error
  it("rejects the wall written over a playable response", () => {
    const data: any = {
      playabilityStatus: { status: "OK" },
      videoDetails: { videoId: "a" },
      auxiliaryUi: {
        messageRenderers: { bkaEnforcementMessageViewModel: {} }
      }
    }

    guardPlayability(data, () => true)

    data.playabilityStatus.status = "ERROR"
    data.playabilityStatus.errorScreen = {}
    data.playabilityStatus = { status: "ERROR" }
    data.videoDetails = undefined

    expect(data.playabilityStatus).toEqual({ status: "OK" })
    expect(data.playabilityStatus.errorScreen).toBeUndefined()
    expect(data.videoDetails).toEqual({ videoId: "a" })
    expect(JSON.parse(JSON.stringify(data)).playabilityStatus.status).toBe("OK")
  })

  it("does not guard responses without the dormant wall", () => {
    const data = { playabilityStatus: { status: "OK" } }

    guardPlayability(data, () => true)
    data.playabilityStatus.status = "UNPLAYABLE"

    expect(data.playabilityStatus.status).toBe("UNPLAYABLE")
  })

  // a private video must stay private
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

  it("leaves a key name inside a longer string alone", () => {
    const text = '{"note":"the adPlacements and playerAds keys are fine"}'

    expect(renameAdKeys(text)).toBe(text)
  })

  it("only treats YouTube player data URLs as such", () => {
    expect(isPlayerDataUrl("/youtubei/v1/player?key=1")).toBe(true)
    expect(isPlayerDataUrl("https://m.youtube.com/watch?v=1")).toBe(true)
    expect(isPlayerDataUrl("https://example.com/youtubei/v1/player")).toBe(false)
    expect(isPlayerDataUrl("https://www.youtube.com/s/player/x/base.js")).toBe(false)
  })
})
