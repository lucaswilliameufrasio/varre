#!/usr/bin/env node
import { runApp } from "tui"

import { createVarre } from "./app.ts"
import { defaultCachePath, readCache, writeCache } from "./cache.ts"
import { serveMcp } from "./mcp.ts"
import { defaultRoots, scan } from "./scan.ts"
import { varreTools } from "./tools.ts"

import { VERSION } from "./version.ts"

const HELP = `varre — higiene dos repositórios

uso:
  varre                 abre a TUI
  varre snapshot        varre ~/projects e ~/git-worktrees e grava o cache
  varre mcp             servidor MCP (stdio, somente leitura)
  varre --version       mostra a versão
  varre --help          mostra esta ajuda`

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(HELP)
  process.exit(0)
}

if (process.argv.includes("--version") || process.argv.includes("-v")) {
  console.log(`varre ${VERSION}`)
  process.exit(0)
}

const command = process.argv[2]
const cachePath = defaultCachePath()
const roots = defaultRoots()

if (command === "snapshot") {
  const now = Date.now()
  scan(roots, now).then(
    (data) => {
      const errors = data.errors ?? []
      for (const error of errors) console.error(`varre: ${error}`)
      if (errors.length > 0 && data.repos.length === 0) {
        console.error("varre snapshot: nenhum repositório encontrado; cache preservado")
        process.exitCode = 1
        return
      }
      writeCache(cachePath, data)
      console.log(`varre: ${data.repos.length} repos em ${cachePath}`)
      if (errors.length > 0) process.exitCode = 1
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
