import { randomBytes } from "node:crypto"
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

import type { RepoData, RepoEntry } from "./model.ts"

export function defaultCachePath(): string {
  const base = process.env.XDG_STATE_HOME ?? join(process.env.HOME ?? "", ".local", "state")
  return process.env.VARRE_CACHE ?? join(base, "varre", "snapshot.json")
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string")
}

function isRepoEntry(value: unknown): value is RepoEntry {
  if (!isRecord(value)) return false
  return (
    typeof value["path"] === "string" &&
    typeof value["name"] === "string" &&
    (value["branch"] === null || typeof value["branch"] === "string") &&
    typeof value["detached"] === "boolean" &&
    isCount(value["ahead"]) &&
    isCount(value["behind"]) &&
    isCount(value["staged"]) &&
    isCount(value["modified"]) &&
    isCount(value["untracked"]) &&
    isCount(value["conflicts"]) &&
    (value["lastCommitAt"] === null ||
      (typeof value["lastCommitAt"] === "number" && Number.isFinite(value["lastCommitAt"]))) &&
    typeof value["lastSubject"] === "string" &&
    typeof value["worktree"] === "boolean" &&
    typeof value["statusKnown"] === "boolean"
  )
}

function isSnapshot(value: unknown): value is RepoData {
  if (!isRecord(value)) return false
  if (typeof value["generatedAt"] !== "number" || !Number.isFinite(value["generatedAt"])) return false
  if (!isStringArray(value["roots"])) return false
  if (!Array.isArray(value["repos"]) || !value["repos"].every(isRepoEntry)) return false
  if (value["errors"] !== undefined && !isStringArray(value["errors"])) return false
  return true
}

/** Compara as raízes como conjuntos: repetir uma raiz não muda o inventário. */
export function sameRoots(left: readonly string[], right: readonly string[]): boolean {
  const leftSet = new Set(left)
  const rightSet = new Set(right)
  if (leftSet.size !== rightSet.size) return false
  for (const root of leftSet) if (!rightSet.has(root)) return false
  return true
}

/**
 * Uma varredura sem nenhum repo e com falhas de descoberta pode ser só uma
 * indisponibilidade momentânea: gravar esse resultado apagaria o inventário
 * anterior sem oferecer nada no lugar.
 */
export function isScanIncomplete(data: RepoData): boolean {
  return data.repos.length === 0 && (data.errors?.length ?? 0) > 0
}

export interface ScanSave {
  /** O snapshot que os consumidores devem apresentar. */
  data: RepoData
  /** `false` quando o resultado foi descartado para preservar o cache anterior. */
  written: boolean
  /** Cache mantido, quando havia um válido para as mesmas raízes. */
  preserved: RepoData | null
}

/**
 * Política única de gravação: TUI, timer, MCP e `varre snapshot` passam por
 * aqui, então uma varredura incompleta nunca sobrescreve o último inventário.
 * O snapshot preservado carrega as falhas novas para que a idade e o erro
 * apareçam juntos.
 */
export function saveScan(path: string, data: RepoData, previous: RepoData | null): ScanSave {
  if (!isScanIncomplete(data)) {
    writeCache(path, data)
    return { data, written: true, preserved: null }
  }
  if (previous === null || !sameRoots(previous.roots, data.roots)) {
    return { data, written: false, preserved: null }
  }
  const errors = [...(previous.errors ?? [])]
  for (const error of data.errors ?? []) if (!errors.includes(error)) errors.push(error)
  const preserved: RepoData = {
    generatedAt: previous.generatedAt,
    roots: previous.roots,
    repos: previous.repos,
    errors,
  }
  return { data: preserved, written: false, preserved }
}

export function readCache(path: string): RepoData | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"))
    if (!isSnapshot(parsed)) return null
    return parsed
  } catch {
    return null
  }
}

export function writeCache(path: string, data: RepoData): void {
  mkdirSync(dirname(path), { recursive: true })
  // Arquivo temporário exclusivo por escrita: TUI, timer e MCP podem gravar ao
  // mesmo tempo, e um nome fixo faria um rename apagar o arquivo do outro.
  const temporary = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`
  try {
    writeFileSync(temporary, JSON.stringify(data))
    renameSync(temporary, path)
  } catch (error) {
    try {
      unlinkSync(temporary)
    } catch {
      // o temporário pode já ter sido renomeado ou nem ter sido criado
    }
    throw error
  }
}
