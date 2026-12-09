/** Higiene dos repos: o que está sujo, parado ou em worktree. */

export interface RepoEntry {
  path: string
  name: string
  branch: string | null
  detached: boolean
  ahead: number
  behind: number
  staged: number
  modified: number
  untracked: number
  conflicts: number
  lastCommitAt: number | null
  lastSubject: string
  worktree: boolean
  /** `false` quando `git status` falhou: a sujeira do repo é desconhecida. */
  statusKnown: boolean
}

export interface RepoData {
  generatedAt: number
  roots: string[]
  repos: RepoEntry[]
  /** Falhas de descoberta (raiz ausente ou inacessível); ausente em caches antigos. */
  errors?: string[]
}

export const STALE_DAYS = 90
const DAY = 24 * 60 * 60 * 1000

export function dirtyCount(repo: RepoEntry): number {
  return repo.staged + repo.modified + repo.untracked + repo.conflicts
}

/** "—" quando limpo, "?" quando o git status falhou e a sujeira é desconhecida. */
export function dirtyLabel(repo: RepoEntry): string {
  if (!repo.statusKnown) return "?"
  const count = dirtyCount(repo)
  return count === 0 ? "—" : String(count)
}

export function isStale(repo: RepoEntry, now: number): boolean {
  if (repo.lastCommitAt === null) return true
  return now - repo.lastCommitAt > STALE_DAYS * DAY
}

export function daysSince(at: number | null, now: number): number | null {
  if (at === null) return null
  return Math.max(0, Math.floor((now - at) / DAY))
}

export function ageLabel(at: number | null, now: number): string {
  const days = daysSince(at, now)
  if (days === null) return "—"
  if (days === 0) return "hoje"
  if (days < 30) return `${days}d`
  if (days < 365) return `${Math.round(days / 30)}m`
  return `${Math.round(days / 365)}a`
}

export function abLabel(repo: RepoEntry): string {
  // ahead/behind também vêm do git status; sem status não há sincronia medida.
  if (!repo.statusKnown) return "?"
  if (repo.ahead === 0 && repo.behind === 0) return "—"
  const parts: string[] = []
  if (repo.ahead > 0) parts.push(`↑${repo.ahead}`)
  if (repo.behind > 0) parts.push(`↓${repo.behind}`)
  return parts.join(" ")
}

export function branchLabel(repo: RepoEntry): string {
  if (!repo.statusKnown) return "?"
  if (repo.detached) return "(detached)"
  return repo.branch ?? "—"
}

export type SortMode = "stale" | "dirty"

export function sortRepos(list: readonly RepoEntry[], mode: SortMode): RepoEntry[] {
  return list.slice().sort((left, right) => {
    if (mode === "dirty") {
      const byDirty = dirtyCount(right) - dirtyCount(left)
      if (byDirty !== 0) return byDirty
    }
    const leftAt = left.lastCommitAt ?? 0
    const rightAt = right.lastCommitAt ?? 0
    if (leftAt !== rightAt) return leftAt - rightAt
    return left.path < right.path ? -1 : left.path > right.path ? 1 : 0
  })
}

export function repoMatches(repo: RepoEntry, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (needle === "") return true
  return [repo.path, repo.name, repo.branch ?? ""].join(" ").toLowerCase().includes(needle)
}

export function summarize(repos: readonly RepoEntry[], now: number): {
  total: number
  dirty: number
  stale: number
  behind: number
  worktrees: number
  unknown: number
} {
  let dirty = 0
  let stale = 0
  let behind = 0
  let worktrees = 0
  let unknown = 0
  for (const repo of repos) {
    if (dirtyCount(repo) > 0) dirty++
    if (!repo.statusKnown) unknown++
    if (isStale(repo, now)) stale++
    if (repo.behind > 0) behind++
    if (repo.worktree) worktrees++
  }
  return { total: repos.length, dirty, stale, behind, worktrees, unknown }
}
