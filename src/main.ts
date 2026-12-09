#!/usr/bin/env node
import { runApp } from "tui"

import { createVarre } from "./app.ts"
import { defaultCachePath, readCache, saveScan } from "./cache.ts"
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
  const previous = readCache(cachePath)
  scan(roots, now).then(
    (data) => {
      const errors = data.errors ?? []
      for (const error of errors) console.error(`varre: ${error}`)
      const saved = saveScan(cachePath, data, previous)
      if (!saved.written) {
        if (saved.preserved === null) {
          console.error("varre snapshot: nenhum repositório encontrado; cache não gravado")
        } else {
          const age = new Date(saved.preserved.generatedAt).toISOString()
          console.error(`varre snapshot: varredura incompleta; cache de ${age} preservado`)
        }
        process.exitCode = 1
        return
      }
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
        const previous = readCache(cachePath)
        const data = await scan(roots, Date.now())
        return saveScan(cachePath, data, previous).data
      },
      refreshMs: 60_000,
    }),
  )
}
