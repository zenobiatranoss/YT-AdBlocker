// Dismisses YouTube's "ad blockers are not allowed" dialog and nothing else,
// so real playback errors stay visible.
export function dismissEnforcement(root: Document = document): boolean {
  const message = root.querySelector("ytd-enforcement-message-view-model")

  if (!message) {
    return false
  }

  ;(message.closest("tp-yt-paper-dialog") ?? message).remove()
  root.querySelector("tp-yt-iron-overlay-backdrop")?.remove()
  void root.querySelector("video")?.play()?.catch(() => {})

  return true
}
