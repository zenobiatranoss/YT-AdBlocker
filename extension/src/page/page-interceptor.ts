import { isPlayerDataUrl, pruneAds, renameAdKeys } from "./ad-pruner"

// Runs in the page's own JavaScript world before any YouTube script.

function isActive(): boolean {
  try {
    return window.localStorage.getItem("yt-adblocker-off") !== "1"
  } catch {
    return true
  }
}

function report(source: string): void {
  queueMicrotask(() => {
    window.dispatchEvent(
      new CustomEvent("yt-adblocker-player-response", {
        detail: { source, removed: 1 }
      })
    )
  })
}

// A Proxy keeps the native name, length and toString output.
function wrap<T extends Function>(
  target: T,
  apply: (target: any, self: any, args: any[]) => unknown
): T {
  return new Proxy(target, { apply })
}

function prune(data: unknown, source: string): void {
  if (isActive() && pruneAds(data)) {
    report(source)
  }
}

function rewrite(text: string, source: string): string {
  if (!isActive()) {
    return text
  }

  const result = renameAdKeys(text)

  if (result !== text) {
    report(source)
  }

  return result
}

JSON.parse = wrap(JSON.parse, (target, self, args) => {
  const result = Reflect.apply(target, self, args)
  prune(result, "json")
  return result
})

Response.prototype.json = wrap(Response.prototype.json, (target, self, args) =>
  (Reflect.apply(target, self, args) as Promise<any>).then((data: unknown) => {
    prune(data, "fetch")
    return data
  })
)

Response.prototype.text = wrap(Response.prototype.text, (target, self, args) =>
  (Reflect.apply(target, self, args) as Promise<any>).then((text: string) =>
    isPlayerDataUrl(self.url) ? rewrite(text, "fetch") : text
  )
)

for (const name of ["response", "responseText"]) {
  const descriptor = Object.getOwnPropertyDescriptor(
    XMLHttpRequest.prototype,
    name
  )

  if (!descriptor?.get) {
    continue
  }

  Object.defineProperty(XMLHttpRequest.prototype, name, {
    ...descriptor,
    get: wrap(descriptor.get, (target, self, args) => {
      const value = Reflect.apply(target, self, args)

      if (!isPlayerDataUrl(self.responseURL)) {
        return value
      }

      if (typeof value === "string") {
        return rewrite(value, "xhr")
      }

      prune(value, "xhr")
      return value
    })
  })
}

let initialPlayerResponse: unknown = (window as any).ytInitialPlayerResponse

prune(initialPlayerResponse, "initial")

Object.defineProperty(window, "ytInitialPlayerResponse", {
  configurable: true,
  enumerable: true,
  get: () => initialPlayerResponse,
  set: value => {
    prune(value, "initial")
    initialPlayerResponse = value
  }
})

// YouTube stalls playback with a 17 second native timer when ads are missing.
window.setTimeout = wrap(window.setTimeout, (target, self, args) => {
  if (
    isActive() &&
    args[1] === 17000 &&
    typeof args[0] === "function" &&
    Function.prototype.toString.call(args[0]).includes("[native code]")
  ) {
    args[1] = 17
  }

  return Reflect.apply(target, self, args)
})

// Stops scripts from borrowing unpatched functions from a blank iframe.
Node.prototype.appendChild = wrap(
  Node.prototype.appendChild,
  (target, self, args) => {
    const node = Reflect.apply(target, self, args)

    if (node instanceof HTMLIFrameElement && node.contentWindow) {
      try {
        const frame = node.contentWindow as any

        if (frame.location.href === "about:blank") {
          frame.fetch = window.fetch.bind(window)
          frame.Request = window.Request
          frame.JSON.parse = JSON.parse
        }
      } catch {
        return node
      }
    }

    return node
  }
)
