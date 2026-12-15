// runs in the page's javascript world at document_start, ahead of youtube's scripts
import {
  guardPlayability,
  isPlayerDataUrl,
  pruneAds,
  renameAdKeys
} from "./ad-pruner"


function isActive(): boolean {
  try {
    return window.localStorage.getItem("__nb_off") !== "1"
  } catch {
    return true
  }
}

// deferred so listeners don't run in the middle of youtube's parsing
function report(source: string): void {
  queueMicrotask(() => {
    window.dispatchEvent(
      new CustomEvent("__nb_pr", {
        detail: { source, removed: 1 }
      })
    )
  })
}

// a proxy preserves name, length and tostring() of the native function
function wrap<T extends Function>(
  target: T,
  apply: (target: any, self: any, args: any[]) => unknown
): T {
  return new Proxy(target, { apply })
}

// true means the write is refused
function rejectWall(): boolean {
  if (!isActive()) {
    return false
  }

  report("wall")
  return true
}

function prune(data: unknown, source: string): void {
  if (!isActive()) {
    return
  }

  if (pruneAds(data)) {
    report(source)
  }

  guardPlayability(data, rejectWall)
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

// json parsed from strings
JSON.parse = wrap(JSON.parse, (target, self, args) => {
  const result = Reflect.apply(target, self, args)
  prune(result, "json")
  return result
})

// fetch read as json
Response.prototype.json = wrap(Response.prototype.json, (target, self, args) =>
  (Reflect.apply(target, self, args) as Promise<any>).then((data: unknown) => {
    prune(data, "fetch")
    return data
  })
)

// fetch read as text, player endpoints only
Response.prototype.text = wrap(Response.prototype.text, (target, self, args) =>
  (Reflect.apply(target, self, args) as Promise<any>).then((text: string) =>
    isPlayerDataUrl(self.url) ? rewrite(text, "fetch") : text
  )
)

// xmlhttprequest getters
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

// the first video's data is inlined in the html and never crosses the network,
// so the global is intercepted with an accessor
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

// youtube delays playback with a native 17 s timer when ads are missing.
// 17 ms is plenty.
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

// a fresh about:blank iframe would hand scripts unpatched functions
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
      // cross-origin frame, nothing to patch
      } catch {
        return node
      }
    }

    return node
  }
)
