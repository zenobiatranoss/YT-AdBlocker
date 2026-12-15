import { describe, expect, it } from "vitest"
import { parseRule, parseRules } from "../../../extension/src/rules/rule-parser"
import { createRuleEngine } from "../../../extension/src/rules/rule-engine"
import { youtubeRules } from "../../../extension/src/generated/youtube-rules"
import { generalRules } from "../../../extension/src/generated/general-rules"

const rules = parseRules([...youtubeRules, ...generalRules].join("\n"))
const engine = createRuleEngine(rules)
const context = {
  resourceType: "xmlhttprequest",
  initiator: "https://www.youtube.com/watch?v=a"
}

describe("shipped filter lists", () => {
  it("skips rules with options it cannot honour", () => {
    expect(parseRule("@@||www.youtube.com^$generichide")).toBeNull()
    expect(parseRule("||example.com^$removeparam=x")).toBeNull()
  })

  it("blocks YouTube ad endpoints with all lists loaded", () => {
    for (const path of ["api/stats/ads?x", "pagead/adview?x", "get_midroll_info"]) {
      expect(engine.decide(`https://www.youtube.com/${path}`, context).blocked, path).toBe(true)
    }
  })

  // regression guard: the public lists must not break playback
  it("does not block what playback needs", () => {
    for (const url of [
      "https://www.youtube.com/watch?v=a",
      "https://www.youtube.com/youtubei/v1/player?key=1",
      "https://www.youtube.com/youtubei/v1/next",
      "https://www.youtube.com/s/player/abc/base.js",
      "https://rr1---sn-x.googlevideo.com/videoplayback?itag=251",
      "https://i.ytimg.com/vi/a/hq.jpg"
    ]) {
      expect(engine.decide(url, context).blocked, url).toBe(false)
    }
  })
})
