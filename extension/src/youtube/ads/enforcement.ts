// last line of defence. if the "ad blockers are not allowed" popup still gets
// rendered, remove it plus the dark backdrop and press play.
// only that element is touched. other errors ("video unavailable") are left alone.
export function dismissEnforcement(root: Document = document): boolean {
  const message = root.querySelector("ytd-enforcement-message-view-model")

  if (!message) {
    return false
  }

  // closest dialog if there is one, otherwise just the message itself
  ;(message.closest("tp-yt-paper-dialog") ?? message).remove()
  root.querySelector("tp-yt-iron-overlay-backdrop")?.remove()
  void root.querySelector("video")?.play()?.catch(() => {})

  return true
}
