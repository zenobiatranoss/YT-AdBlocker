// tsc isn't used for bundling, esbuild is (typecheck is a separate npm script).
import { build } from "esbuild";
import { mkdir, cp, rm, readFile, writeFile } from "node:fs/promises";
await rm("dist", { recursive: true, force: true });

await mkdir("dist/extension/popup", { recursive: true });

// four entry points: background, content script, page script, popup.
// iife because the page script and content script aren't modules.
await build({
  entryPoints: {
    background: "extension/src/background/background.ts",
    content: "extension/src/content/content.ts",
    "page-interceptor": "extension/src/page/page-interceptor.ts",
    "popup/popup": "extension/popup/popup.ts"
  },
  outdir: "dist/extension",
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2022",
  sourcemap: false
});

await cp("extension/manifest.json", "dist/extension/manifest.json");
await cp("extension/popup/index.html", "dist/extension/popup/index.html");
await cp("extension/popup/popup.css", "dist/extension/popup/popup.css");
await cp("extension/assets", "dist/extension/assets", { recursive: true });

// only lines like `youtube.com##.ytp-ad-text` are used. the css only applies while
// the html tag has neither data-nb-off (protection off) nor data-nb-nocss (user turned off page hiding).
const cosmetic = await readFile("rules/youtube/cosmetic.rules", "utf8");
const selectors = cosmetic
  .split(/\r?\n/)
  .filter(line => line.startsWith("youtube.com##"))
  .map(line => `html:not([data-nb-off]):not([data-nb-nocss]) ${line.slice("youtube.com##".length)}`);

await writeFile(
  "dist/extension/youtube.css",
  `${selectors.join(",\n")} {\n  display: none !important;\n}\n`
);
