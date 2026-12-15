// plan b. pruning removes almost all ads, but if one still starts playing this
// speeds it up, mutes it and jumps to the end, so you don't wait.
export type AdSkipperEvents = {
  onAdStart?: () => void
  onAdSkipped?: () => void
}

export type AdSkipper = {
  start: () => void
  stop: () => void
  inspect: () => void
}

// youtube adds these classes to the player while an ad runs
const adPlayerSelector =
  ".html5-video-player.ad-showing, .html5-video-player.ad-interrupting"

// the skip button has had a bunch of class names over the years, we try them all
const skipSelector = [
  ".ytp-skip-ad-button",
  ".ytp-ad-skip-button",
  ".ytp-ad-skip-button-modern",
  ".ytp-ad-overlay-close-button"
].join(", ")

// 16 is the max browsers accept for playbackRate in most cases
const FAST_RATE = 16
// the ad's duration shows up a moment after the ad class does. waiting 300ms
// avoids seeking while the duration still belongs to the previous video.
const SETTLE_MS = 300
// an ad longer than 10 min is almost certainly the real video with a stale class.
// better to sit through one weird ad than skip someone's lecture.
const MAX_SEEK_SECONDS = 600

type Saved = {
  video: HTMLVideoElement
  muted: boolean
  rate: number
}

// everything is local to this closure, so tests can create independent skippers
export function createAdSkipper(events: AdSkipperEvents = {}): AdSkipper {
  let observer: MutationObserver | null = null
  let timer: number | null = null
  let saved: Saved | null = null
  let contentDuration = 0
  let adDuration = 0
  let adDurationSince = 0
  let seekedDuration = 0

  // back to whatever the user had: muted state and speed
  function restore(): void {
    if (!saved) {
      return
    }

    saved.video.muted = saved.muted
    saved.video.playbackRate = saved.rate
    saved = null
  }

  // runs on every class change and every 200ms, so no heavy work in here
  function inspect(): void {
    const player = document.querySelector(adPlayerSelector)
    const video = (player ?? document).querySelector("video")

    // no ad. if we were in one a second ago, put things back and count it.
    if (!player || !video) {
      if (saved) {
        restore()
        events.onAdSkipped?.()
      }

      adDuration = 0
      seekedDuration = 0

      // remember how long the real video is. needed later to tell ad from content.
      const main = document.querySelector<HTMLVideoElement>(
        ".html5-video-player video"
      )

      if (main && Number.isFinite(main.duration) && main.duration > 0) {
        contentDuration = main.duration
      }

      return
    }

    // first look at a new ad (or the video element got replaced): store the old values
    if (!saved || saved.video !== video) {
      restore()
      saved = { video, muted: video.muted, rate: video.playbackRate }
      events.onAdStart?.()
    }

    // if there's a skip button, press it. cheapest way out.
    player.querySelector<HTMLElement>(skipSelector)?.click()

    video.muted = true

    // the player likes to reset the speed, so check every time
    if (video.playbackRate !== FAST_RATE) {
      video.playbackRate = FAST_RATE
    }

    // .play() can reject (autoplay rules), nobody cares, hence the empty catch
    if (video.paused) {
      void video.play()?.catch(() => {})
    }

    const duration = video.duration
    const now = Date.now()

    // restart the "stable for 300ms" clock whenever the duration changes
    if (duration !== adDuration) {
      adDuration = duration
      adDurationSince = now
    }

    // the seek conditions, all of them must hold:
    // - duration is a real number and at most 10 min
    // - we didn't already seek this ad
    // - it's not the same length as the real video (+-0.5s)
    // - the number has been stable for 300ms
    // - the ad module actually has content
    // example: ad is 15s, content is 8 min -> seek to 15s. content is 15s too ->
    // the check fails and we don't touch it.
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

  // the observer reacts fast, the interval catches cases where no class changes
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

  // used when the user turns protection off, also gives the player its old state back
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
