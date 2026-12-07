import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

import type { RepoData } from "./model.ts"

export function defaultCachePath(): string {
  const base = process.env.XDG_STATE_HOME ?? join(process.env.HOME ?? "", ".local", "state")
  return process.env.VARRE_CACHE ?? join(base, "varre", "snapshot.json")
}

export function readCache(path: string): RepoData | null {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as RepoData
    if (!Array.isArray(parsed.repos)) return null
    return parsed
  } catch {
    return null
  }
}

export function writeCache(path: string, data: RepoData): void {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.tmp`
  writeFileSync(temporary, JSON.stringify(data))
  renameSync(temporary, path)
}
