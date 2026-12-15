// rules/*.rules -> extension/src/generated/*.ts, so the lists get bundled by esbuild
// and there's no fetch at runtime.
import { mkdir, readFile, writeFile } from "node:fs/promises"

const sources = {
  youtube: [
    "rules/youtube/ads.rules",
    "rules/youtube/cosmetic.rules"
  ],
  general: [
    "rules/general/easylist.rules",
    "rules/general/easyprivacy.rules",
    "rules/general/peter-lowe.rules"
  ]
}

await mkdir("extension/src/generated", { recursive: true })

for (const [name, files] of Object.entries(sources)) {
  const contents = await Promise.all(
    files.map(file => readFile(file, "utf8"))
  )

  // a set removes duplicates, which are common when lists overlap
  const rules = [
    ...new Set(
      contents
        .join("\n")
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(line => line && !line.startsWith("!") && !line.startsWith("["))
        .filter(line => name === "youtube" || !/#[@?$]?#/.test(line))
    )
  ]

  await writeFile(
    `extension/src/generated/${name}-rules.ts`,
    `export const ${name}Rules: readonly string[] = ${JSON.stringify(rules)}\n`
  )
}
