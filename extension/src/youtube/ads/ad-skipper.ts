export type AdSkipperEvents = {
  onAdStart?: () => void
  onAdSkipped?: () => void
}

export type AdSkipper = {
  start: () => void
  stop: () => void
  inspect: () => void
}

const adPlayerSelector =
  ".html5-video-player.ad-showing, .html5-video-player.ad-interrupting"

const skipSelector = [
  ".ytp-skip-ad-button",
  ".ytp-ad-skip-button",
  ".ytp-ad-skip-button-modern",
  ".ytp-ad-overlay-close-button"
].join(", ")

const FAST_RATE = 16
const SETTLE_MS = 300
const MAX_SEEK_SECONDS = 600

type Saved = {
  video: HTMLVideoElement
  muted: boolean
  rate: number
}

export function createAdSkipper(events: AdSkipperEvents = {}): AdSkipper {
  let observer: MutationObserver | null = null
  let timer: number | null = null
  let saved: Saved | null = null
  let contentDuration = 0
  let adDuration = 0
  let adDurationSince = 0
  let seekedDuration = 0

  function restore(): void {
    if (!saved) {
      return
    }

    saved.video.muted = saved.muted
    saved.video.playbackRate = saved.rate
    saved = null
  }

  function inspect(): void {
    const player = document.querySelector(adPlayerSelector)
    const video = (player ?? document).querySelector("video")

    if (!player || !video) {
      if (saved) {
        restore()
        events.onAdSkipped?.()
      }

      adDuration = 0
      seekedDuration = 0

      const main = document.querySelector<HTMLVideoElement>(
        ".html5-video-player video"
      )

      if (main && Number.isFinite(main.duration) && main.duration > 0) {
        contentDuration = main.duration
      }

      return
    }

    if (!saved || saved.video !== video) {
      restore()
      saved = { video, muted: video.muted, rate: video.playbackRate }
      events.onAdStart?.()
    }

    player.querySelector<HTMLElement>(skipSelector)?.click()

    video.muted = true

    if (video.playbackRate !== FAST_RATE) {
      video.playbackRate = FAST_RATE
    }

    if (video.paused) {
      void video.play()?.catch(() => {})
    }

    const duration = video.duration
    const now = Date.now()

    if (duration !== adDuration) {
      adDuration = duration
      adDurationSince = now
    }

    // Seeking is only safe when this is certainly the ad, not the real video.
    if (
      Number.isFinite(duration) &&
      duration > 0 &&
      duration <= MAX_SEEK_SECONDS &&
      duration !== seekedDuration &&
      Math.abs(duration - contentDuration) > 0.5 &&
      now - adDurationSince >= SETTLE_MS &&
      player.querySelector(".ytp-ad-module > *")
    ) {
      seekedDuration = duration
      video.currentTime = duration
    }
  }

  function start(): void {
    if (timer !== null) {
      return
    }

    observer = new MutationObserver(inspect)
    observer.observe(document.documentElement, {
      subtree: true,
      attributes: true,
      attributeFilter: ["class"]
    })

    timer = window.setInterval(inspect, 200)
    inspect()
  }

  function stop(): void {
    observer?.disconnect()
    observer = null

    if (timer !== null) {
      window.clearInterval(timer)
      timer = null
    }

    restore()
  }

  return { start, stop, inspect }
}
