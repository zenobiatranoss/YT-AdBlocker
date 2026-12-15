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

// output is generated and gitignored
await mkdir("extension/src/generated", { recursive: true })

for (const [name, files] of Object.entries(sources)) {
  const contents = await Promise.all(
    files.map(file => readFile(file, "utf8"))
  )

  const rules = [
    ...new Set(
      contents
        .join("\n")
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(line => line && !line.startsWith("!") && !line.startsWith("["))
        // only network rules are needed from the general lists
        .filter(line => name === "youtube" || !/#[@?$]?#/.test(line))
    )
  ]

  await writeFile(
    `extension/src/generated/${name}-rules.ts`,
    `export const ${name}Rules: readonly string[] = ${JSON.stringify(rules)}\n`
  )
}
