// this file is injected into the page itself (world: MAIN) at document_start, so it
// runs before youtube's code. it can't use any extension api. what it can do is
// replace the functions youtube uses to receive data.
// bundled by esbuild into one iife, so the top level code is fine.
import {
  guardPlayability,
  isPlayerDataUrl,
  pruneAds,
  renameAdKeys
} from "./ad-pruner"


// reads the flag content.ts writes. no flag = on, which also covers the first
// few ms before the content script has run.
function isActive(): boolean {
  try {
    return window.localStorage.getItem("__nb_off") !== "1"
  } catch {
    return true
  }
}

// same idea for the playback protection switch (hidden by default = on)
function guardActive(): boolean {
  try {
    return window.localStorage.getItem("__nb_np") !== "1"
  } catch {
    return true
  }
}

// dispatched in a microtask so the event handler never runs in the middle of
// youtube's own JSON.parse call
function report(source: string): void {
  queueMicrotask(() => {
    window.dispatchEvent(
      new CustomEvent("__nb_pr", {
        detail: { source, removed: 1 }
      })
    )
  })
}

// a proxy instead of a plain wrapper so `fn.toString()` still says "[native code]"
// and `fn.name` / `fn.length` still match. some scripts check exactly that.
function wrap<T extends Function>(
  target: T,
  apply: (target: any, self: any, args: any[]) => unknown
): T {
  return new Proxy(target, { apply })
}

// the callback for pin(): true = refuse the write
function rejectWall(): boolean {
  if (!isActive() || !guardActive()) {
    return false
  }

  report("wall")
  return true
}

// every hook funnels into this: remove ads, then guard the status
function prune(data: unknown, source: string): void {
  if (!isActive()) {
    return
  }

  if (pruneAds(data)) {
    report(source)
  }

  if (guardActive()) {
    guardPlayability(data, rejectWall)
  }
}

// same for hooks that only see raw text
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

// hook 1: youtube parses most player data with JSON.parse(text)
JSON.parse = wrap(JSON.parse, (target, self, args) => {
  const result = Reflect.apply(target, self, args)
  prune(result, "json")
  return result
})

// hook 2: fetch(...).then(r => r.json())
Response.prototype.json = wrap(Response.prototype.json, (target, self, args) =>
  (Reflect.apply(target, self, args) as Promise<any>).then((data: unknown) => {
    prune(data, "fetch")
    return data
  })
)

// hook 3: fetch(...).then(r => r.text()). self.url filter keeps this to player endpoints,
// we don't want to rewrite random text responses.
Response.prototype.text = wrap(Response.prototype.text, (target, self, args) =>
  (Reflect.apply(target, self, args) as Promise<any>).then((text: string) =>
    isPlayerDataUrl(self.url) ? rewrite(text, "fetch") : text
  )
)

// hook 4: XMLHttpRequest. response and responseText are getters on the prototype, so
// we wrap the getter. responseURL tells us which request it was.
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

      // not player data, hands off
      if (!isPlayerDataUrl(self.responseURL)) {
        return value
      }

      // responseType "" or "text" gives a string, "json" gives an object
      if (typeof value === "string") {
        return rewrite(value, "xhr")
      }

      prune(value, "xhr")
      return value
    })
  })
}

// hook 5: the first video on a page load is written straight into the html as
// `var ytInitialPlayerResponse = {...}`. no request, so none of the hooks above
// see it. we define the global ourselves with a setter that prunes on assignment.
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

// hook 6: when an ad is expected but never shows, youtube waits 17 s (native timer)
// before giving up and playing the video. that's the "stuck on a black screen"
// thing. 17 ms makes the wait disappear. only native callbacks with exactly 17000
// are touched, normal page timers are safe.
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

// hook 7: some youtube code creates a blank iframe and steals fetch / JSON.parse from
// inside it to get the original, unhooked versions. we copy our patched versions
// into every about:blank iframe so that trick returns our hooks.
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
      // cross-origin iframe, can't touch it. nothing to do.
      } catch {
        return node
      }
    }

    return node
  }
)
