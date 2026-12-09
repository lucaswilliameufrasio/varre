/** Varre as raízes atrás de repositórios e mede cada um. */
import { execFile } from "node:child_process"
import { join } from "node:path"

import type { RepoData, RepoEntry } from "./model.ts"

const SCRIPT = `
cd -- "$1" 2>/dev/null || exit 3
root=$(git rev-parse --show-toplevel 2>/dev/null) || exit 4
printf 'ROOT\\t%s\\n' "$root"
if status=$(git status --porcelain=v2 --branch --untracked-files=normal 2>/dev/null); then
  printf '%s\\n' "$status"
  printf '%s\\n' '---VARRE-STATUS-OK---'
else
  printf '%s\\n' '---VARRE-STATUS-FAIL---'
fi
printf '%s\\n' '---VARRE-LOG---'
git log -1 --format='%ct%x09%s' 2>/dev/null
printf '%s\\n' '---VARRE-DIRS---'
git rev-parse --git-dir --git-common-dir 2>/dev/null
`

export function defaultRoots(): string[] {
  const env = process.env.VARRE_ROOTS
  if (env !== undefined && env !== "") return env.split(":").filter((root) => root !== "")
  const home = process.env.HOME ?? ""
  return [join(home, "projects"), join(home, "git-worktrees")]
}

export function readRepo(path: string): Promise<RepoEntry | null> {
  return new Promise((resolve) => {
    execFile(
      "sh",
      ["-c", SCRIPT, "sh", path],
      { timeout: 15_000, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout) => {
        if (error) {
          resolve(null)
          return
        }
        resolve(parseRepo(path, stdout))
      },
    )
  })
}

export function parseRepo(path: string, output: string): RepoEntry | null {
  const [statusPart = "", rest = ""] = output.split("---VARRE-LOG---")
  const [logPart = "", dirsPart = ""] = rest.split("---VARRE-DIRS---")

  const lines = statusPart.split("\n")
  const rootLine = lines.find((line) => line.startsWith("ROOT\t"))
  if (!rootLine) return null
  const root = rootLine.slice("ROOT\t".length).trim()
  if (root === "") return null
  const statusKnown = !lines.includes("---VARRE-STATUS-FAIL---")

  let branch: string | null = null
  let detached = false
  let ahead = 0
  let behind = 0
  let staged = 0
  let modified = 0
  let untracked = 0
  let conflicts = 0

  for (const line of lines) {
    if (line.startsWith("# branch.head ")) {
      const head = line.slice("# branch.head ".length).trim()
      if (head === "(detached)") detached = true
      else branch = head
      continue
    }
    if (line.startsWith("# branch.ab ")) {
      const match = /\+(\d+)\s+-(\d+)/.exec(line)
      if (match) {
        ahead = Number(match[1])
        behind = Number(match[2])
      }
      continue
    }
    if (line.startsWith("1 ") || line.startsWith("2 ")) {
      const xy = line.split(" ")[1] ?? ".."
      if (xy[0] !== undefined && xy[0] !== ".") staged++
      if (xy[1] !== undefined && xy[1] !== ".") modified++
      continue
    }
    if (line.startsWith("u ")) {
      conflicts++
      continue
    }
    if (line.startsWith("? ")) untracked++
  }

  let lastCommitAt: number | null = null
  let lastSubject = ""
  const logLine = logPart.trim()
  if (logLine !== "") {
    const tab = logLine.indexOf("\t")
    const seconds = Number(tab >= 0 ? logLine.slice(0, tab) : logLine)
    if (Number.isFinite(seconds) && seconds > 0) lastCommitAt = seconds * 1000
    lastSubject = tab >= 0 ? logLine.slice(tab + 1) : ""
  }

  const dirs = dirsPart
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
  const gitDir = dirs[0] ?? ""
  const commonDir = dirs[1] ?? gitDir

  const name = root.split("/").filter((part) => part !== "").pop() ?? root

  return {
    path: root,
    name,
    branch,
    detached,
    ahead,
    behind,
    staged,
    modified,
    untracked,
    conflicts,
    lastCommitAt,
    lastSubject,
    worktree: gitDir !== "" && commonDir !== "" && gitDir !== commonDir,
    statusKnown,
  }
}

interface RootSearch {
  paths: string[]
  error: string | null
}

function findInRoot(root: string): Promise<RootSearch> {
  return new Promise((resolve) => {
    const args = [
      root,
      "-maxdepth",
      "4",
      "(",
      "-name",
      "node_modules",
      "-o",
      "-name",
      "target",
      ")",
      "-prune",
      "-o",
      "-name",
      ".git",
      "-prune",
      "-print",
    ]
    execFile("find", args, { maxBuffer: 32 * 1024 * 1024, timeout: 20_000 }, (error, stdout, stderr) => {
      const found = new Set<string>()
      for (const line of stdout.split("\n")) {
        const value = line.trim()
        if (value === "" || !value.endsWith("/.git")) continue
        found.add(value.slice(0, value.length - 5))
      }
      if (error === null) {
        resolve({ paths: [...found], error: null })
        return
      }
      const detail = stderr.trim().split("\n")[0] ?? ""
      resolve({
        paths: [...found],
        error: `find ${root}: ${detail !== "" ? detail : error.message}`,
      })
    })
  })
}

/**
 * Procura os `.git` de cada raiz em separado: uma raiz ausente ou sem permissão
 * só invalida ela mesma, e os resultados já encontrados são preservados.
 */
export async function findRepos(
  roots: readonly string[],
): Promise<{ paths: string[]; errors: string[] }> {
  const searches = await Promise.all(roots.map(findInRoot))
  const found = new Set<string>()
  const errors: string[] = []
  for (const search of searches) {
    if (search.error !== null) errors.push(search.error)
    for (const path of search.paths) found.add(path)
  }
  return { paths: [...found].sort(), errors }
}

async function mapLimit<T>(items: readonly T[], limit: number, run: (item: T) => Promise<void>): Promise<void> {
  let index = 0
  const workers: Promise<void>[] = []
  for (let worker = 0; worker < Math.min(limit, items.length); worker++) {
    workers.push(
      (async () => {
        while (true) {
          const at = index++
          if (at >= items.length) return
          await run(items[at] as T)
        }
      })(),
    )
  }
  await Promise.all(workers)
}

export async function scan(roots: readonly string[], now: number): Promise<RepoData> {
  const { paths, errors } = await findRepos(roots)
  const repos: RepoEntry[] = []
  await mapLimit(paths, 16, async (path) => {
    const repo = await readRepo(path)
    if (repo !== null) repos.push(repo)
  })
  return { repos, generatedAt: now, roots: [...roots], errors }
}
