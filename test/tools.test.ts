import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

import { readCache, writeCache } from "../src/cache.ts"
import type { RepoEntry } from "../src/model.ts"
import { varreTools } from "../src/tools.ts"

const NOW = new Date(2026, 11, 6, 12, 0, 0).getTime()

function repo(path: string): RepoEntry {
  return {
    path,
    name: path.split("/").pop() ?? path,
    branch: "main",
    detached: false,
    ahead: 0,
    behind: 0,
    staged: 0,
    modified: 0,
    untracked: 0,
    conflicts: 0,
    lastCommitAt: NOW,
    lastSubject: "x",
    worktree: false,
    statusKnown: true,
  }
}

function listRepos() {
  const tool = varreTools().find((candidate) => candidate.name === "list_repos")
  assert.ok(tool !== undefined)
  return tool
}

function withEnv(t: { after: (fn: () => void) => void }): void {
  const roots = process.env["VARRE_ROOTS"]
  const cache = process.env["VARRE_CACHE"]
  t.after(() => {
    if (roots === undefined) delete process.env["VARRE_ROOTS"]
    else process.env["VARRE_ROOTS"] = roots
    if (cache === undefined) delete process.env["VARRE_CACHE"]
    else process.env["VARRE_CACHE"] = cache
  })
}

test("cache fresco só é reutilizado para o mesmo conjunto de raízes", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "varre-tools-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const rootA = join(dir, "a")
  const rootB = join(dir, "b")
  mkdirSync(rootA)
  mkdirSync(rootB)
  withEnv(t)
  process.env["VARRE_CACHE"] = join(dir, "snapshot.json")
  process.env["VARRE_ROOTS"] = rootA

  writeCache(join(dir, "snapshot.json"), {
    generatedAt: Date.now(),
    roots: [rootA],
    repos: [repo(join(rootA, "antigo"))],
  })

  const same = (await listRepos().run({})) as Record<string, unknown>
  assert.deepEqual(same["roots"], [rootA])
  assert.equal(same["count"], 1)

  process.env["VARRE_ROOTS"] = rootB
  const other = (await listRepos().run({})) as Record<string, unknown>
  assert.deepEqual(other["roots"], [rootB])
  assert.equal(other["count"], 0)
})

test("varredura MCP com erro não sobrescreve o último cache válido", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "varre-tools-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const root = join(dir, "sumiu")
  const cachePath = join(dir, "snapshot.json")
  withEnv(t)
  process.env["VARRE_CACHE"] = cachePath
  process.env["VARRE_ROOTS"] = root
  const original = Date.now() - 3_600_000

  writeCache(cachePath, {
    generatedAt: original,
    roots: [root],
    repos: [repo(join(root, "antigo"))],
  })

  const listed = (await listRepos().run({})) as Record<string, unknown>
  assert.equal(listed["count"], 1, "o inventário anterior continua visível")
  assert.equal(new Date(String(listed["generatedAt"])).getTime(), original, "a idade preservada aparece")
  assert.equal((listed["errors"] as string[]).length, 1)

  const cached = readCache(cachePath)
  assert.equal(cached?.repos.length, 1, "o arquivo manteve o inventário válido")
  assert.equal(cached?.generatedAt, original)
})

test("onlyDirty não esconde repositórios com status desconhecido", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "varre-tools-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const root = join(dir, "root")
  const cachePath = join(dir, "snapshot.json")
  withEnv(t)
  process.env["VARRE_CACHE"] = cachePath
  process.env["VARRE_ROOTS"] = root

  writeCache(cachePath, {
    generatedAt: Date.now(),
    roots: [root],
    repos: [
      repo(join(root, "limpo")),
      { ...repo(join(root, "travado")), statusKnown: false },
    ],
  })

  const listed = (await listRepos().run({ onlyDirty: true })) as Record<string, unknown>
  const repos = listed["repos"] as Array<Record<string, unknown>>
  assert.equal(listed["count"], 1)
  assert.equal(repos[0]?.["path"], join(root, "travado"))
  assert.equal(repos[0]?.["statusKnown"], false)
  assert.equal(repos[0]?.["dirty"], null)
  assert.equal(repos[0]?.["branch"], "?", "branch também depende do git status")
  assert.equal(repos[0]?.["ahead"], null, "sincronia desconhecida não vira zero")
  assert.equal(repos[0]?.["behind"], null)
})
