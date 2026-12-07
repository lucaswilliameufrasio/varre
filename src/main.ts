#!/usr/bin/env node
import { runApp } from "tui"

import { createVarre } from "./app.ts"
import { defaultCachePath, readCache, writeCache } from "./cache.ts"
import { serveMcp } from "./mcp.ts"
import { defaultRoots, scan } from "./scan.ts"
import { varreTools } from "./tools.ts"

if (process.argv.includes("--version") || process.argv.includes("-v")) {
  console.log("varre 0.1.0")
  process.exit(0)
}

const command = process.argv[2]
const cachePath = defaultCachePath()
const roots = defaultRoots()

if (command === "snapshot") {
  const now = Date.now()
  scan(roots, now).then(
    (data) => {
      writeCache(cachePath, data)
      console.log(`varre: ${data.repos.length} repos em ${cachePath}`)
    },
    (error: unknown) => {
      console.error(`varre snapshot: ${(error as Error).message}`)
      process.exitCode = 1
    },
  )
} else if (command === "mcp") {
  serveMcp("varre", "0.1.0", varreTools())
} else {
  runApp(
    createVarre({
      initial: readCache(cachePath),
      load: async () => {
        const data = await scan(roots, Date.now())
        writeCache(cachePath, data)
        return data
      },
      refreshMs: 60_000,
    }),
  )
}
