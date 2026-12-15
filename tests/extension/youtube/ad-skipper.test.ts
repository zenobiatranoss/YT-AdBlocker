import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createAdSkipper } from "../../../extension/src/youtube/ads/ad-skipper"
import { dismissEnforcement } from "../../../extension/src/youtube/ads/enforcement"

function setup(duration: number) {
  document.body.innerHTML = `
    <div class="html5-video-player">
      <video></video>
      <div class="video-ads ytp-ad-module"></div>
    </div>`

  const video = document.querySelector("video")!
  const state = { duration }

  Object.defineProperty(video, "duration", { get: () => state.duration })
  Object.defineProperty(video, "paused", { value: false })
  Object.defineProperty(video, "currentTime", { value: 0, writable: true })

  return {
    video,
    state,
    player: document.querySelector(".html5-video-player")!,
    module: document.querySelector(".ytp-ad-module")!
  }
}

describe("ad skipper", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it("jumps to the end of an ad and restores the player", () => {
    const { video, state, player, module } = setup(300)
    const onAdSkipped = vi.fn()
    const skipper = createAdSkipper({ onAdSkipped })

    skipper.inspect()
    player.classList.add("ad-showing")
    module.append(document.createElement("div"))
    state.duration = 15
    skipper.inspect()
    expect(video.muted).toBe(true)
    expect(video.currentTime).toBe(0)

    vi.advanceTimersByTime(400)
    skipper.inspect()
    expect(video.currentTime).toBe(15)

    player.classList.remove("ad-showing")
    state.duration = 300
    skipper.inspect()
    expect(video.muted).toBe(false)
    expect(video.playbackRate).toBe(1)
    expect(onAdSkipped).toHaveBeenCalledTimes(1)
  })

  // the worst possible bug here, hence its own test
  it("never seeks the real video while the ad class lingers", () => {
    const { video, player, module } = setup(300)
    const skipper = createAdSkipper()

    skipper.inspect()
    player.classList.add("ad-showing")
    module.append(document.createElement("div"))
    skipper.inspect()
    vi.advanceTimersByTime(400)
    skipper.inspect()

    expect(video.currentTime).toBe(0)
  })

  it("ignores an ad container without an ad state", () => {
    const { video, module } = setup(300)
    module.append(document.createElement("div"))
    createAdSkipper().inspect()

    expect(video.muted).toBe(false)
    expect(video.playbackRate).toBe(1)
  })

  it("dismisses only the ad blocker dialog", () => {
    document.body.innerHTML = `<div id="player-error-message-container">video unavailable</div>`
    expect(dismissEnforcement()).toBe(false)

    document.body.innerHTML += `<tp-yt-paper-dialog><ytd-enforcement-message-view-model></ytd-enforcement-message-view-model></tp-yt-paper-dialog>`
    expect(dismissEnforcement()).toBe(true)
    expect(document.querySelector("tp-yt-paper-dialog")).toBeNull()
  })
})
