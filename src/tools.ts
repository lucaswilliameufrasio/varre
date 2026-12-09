/** Tools de leitura do varre: higiene dos repositorios. */
import { defaultCachePath, readCache, writeCache } from "./cache.ts"
import type { McpTool } from "./mcp.ts"
import {
  abLabel,
  ageLabel,
  branchLabel,
  dirtyCount,
  isStale,
  type RepoData,
  type RepoEntry,
  repoMatches,
  sortRepos,
  summarize,
} from "./model.ts"
import { defaultRoots, scan } from "./scan.ts"

const TTL = 300_000

function sameRoots(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false
  const set = new Set(left)
  return right.every((root) => set.has(root))
}

async function fresh(): Promise<RepoData> {
  const path = defaultCachePath()
  const roots = defaultRoots()
  const cached = readCache(path)
  const now = Date.now()
  if (cached !== null && now - cached.generatedAt <= TTL && sameRoots(cached.roots, roots)) return cached
  const data = await scan(roots, now)
  writeCache(path, data)
  return data
}

function repoView(repo: RepoEntry, now: number): Record<string, unknown> {
  return {
    path: repo.path,
    name: repo.name,
    branch: branchLabel(repo),
    ahead: repo.ahead,
    behind: repo.behind,
    dirty: repo.statusKnown ? dirtyCount(repo) : null,
    statusKnown: repo.statusKnown,
    staged: repo.staged,
    modified: repo.modified,
    untracked: repo.untracked,
    conflicts: repo.conflicts,
    worktree: repo.worktree,
    lastCommitAt: repo.lastCommitAt === null ? null : new Date(repo.lastCommitAt).toISOString(),
    parado: ageLabel(repo.lastCommitAt, now),
    stale: isStale(repo, now),
    lastSubject: repo.lastSubject,
  }
}

export function varreTools(): McpTool[] {
  return [
    {
      name: "list_repos",
      description:
        "Lista os repositórios com sujeira, atraso e tempo parado. Usa o cache; se estiver velho, varre na hora.",
      readOnly: true,
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "busca no caminho, nome e branch" },
          onlyDirty: { type: "boolean", description: "só repos com mudanças" },
          onlyStale: { type: "boolean", description: "só sem commit há mais de 90 dias" },
          sort: { type: "string", enum: ["stale", "dirty"], description: "padrão: parados primeiro" },
          limit: { type: "integer", description: "máximo de repos (padrão 200)" },
        },
        additionalProperties: false,
      },
      run: async (args) => {
        const now = Date.now()
        const data = await fresh()
        const query = typeof args["query"] === "string" ? args["query"] : ""
        const onlyDirty = args["onlyDirty"] === true
        const onlyStale = args["onlyStale"] === true
        const sort = args["sort"] === "dirty" ? "dirty" : "stale"
        const limit = typeof args["limit"] === "number" ? Math.max(1, Math.min(2000, Math.floor(args["limit"]))) : 200

        const filtered = data.repos
          .filter((repo) => repoMatches(repo, query))
          .filter((repo) => !onlyDirty || dirtyCount(repo) > 0)
          .filter((repo) => !onlyStale || isStale(repo, now))

        const sorted = sortRepos(filtered, sort)
        return {
          generatedAt: new Date(data.generatedAt).toISOString(),
          roots: data.roots,
          errors: data.errors ?? [],
          counts: summarize(data.repos, now),
          count: sorted.length,
          repos: sorted.slice(0, limit).map((repo) => repoView(repo, now)),
        }
      },
    },
    {
      name: "get_repo",
      description: "Devolve um repositório pelo caminho (ou por um nome único).",
      readOnly: true,
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "caminho absoluto do checkout" },
          name: { type: "string", description: "nome do repo, quando é único" },
        },
        additionalProperties: false,
      },
      run: async (args) => {
        const now = Date.now()
        const data = await fresh()
        const path = typeof args["path"] === "string" ? args["path"] : ""
        const name = typeof args["name"] === "string" ? args["name"] : ""
        let found: RepoEntry | undefined
        if (path !== "") {
          found = data.repos.find((repo) => repo.path === path)
        } else if (name !== "") {
          const matches = data.repos.filter((repo) => repo.name === name)
          if (matches.length > 1) {
            throw new Error(
              `"${name}" é ambíguo; use path: ${matches.map((repo) => repo.path).join(", ")}`,
            )
          }
          found = matches[0]
        } else {
          throw new Error("informe `path` ou `name`")
        }
        if (found === undefined) throw new Error("repositório não encontrado")
        return repoView(found, now)
      },
    },
  ]
}
