import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

import { readCache, sameRoots, saveScan, writeCache } from "../src/cache.ts"

const CACHE_MODULE = new URL("../src/cache.ts", import.meta.url).href
const NOW = new Date(2026, 11, 6, 12, 0, 0).getTime()

function repo(marker: string, index: number) {
  return {
    path: `/repos/${marker}/${index}`,
    name: `${marker}-${index}`,
    branch: "main",
    detached: false,
    ahead: 0,
    behind: 0,
    staged: 0,
    modified: 0,
    untracked: 0,
    conflicts: 0,
    lastCommitAt: NOW,
    lastSubject: "x".repeat(500),
    worktree: false,
    statusKnown: true,
  }
}

function child(marker: string, path: string, rounds: number): Promise<void> {
  const script = `
const { writeCache } = await import(${JSON.stringify(CACHE_MODULE)})
const marker = ${JSON.stringify(marker)}
const data = {
  generatedAt: ${NOW},
  roots: ["/roots/" + marker],
  repos: Array.from({ length: 40 }, (_, index) => ({
    path: "/repos/" + marker + "/" + index,
    name: marker + "-" + index,
    branch: "main",
    detached: false,
    ahead: 0,
    behind: 0,
    staged: 0,
    modified: 0,
    untracked: 0,
    conflicts: 0,
    lastCommitAt: ${NOW},
    lastSubject: "x".repeat(500),
    worktree: false,
    statusKnown: true,
  })),
}
for (let round = 0; round < ${rounds}; round++) writeCache(${JSON.stringify(path)}, data)
`
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      ["--input-type=module", "-e", script],
      { timeout: 30_000 },
      (error, _stdout, stderr) => {
        if (error) {
          reject(new Error(`${marker}: ${stderr.trim() || error.message}`))
          return
        }
        resolve()
      },
    )
  })
}

test("escritas concorrentes não se atropelam no arquivo temporário", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "varre-cache-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, "snapshot.json")

  const markers = ["a", "b", "c", "d", "e", "f"]
  await Promise.all(markers.map((marker) => child(marker, path, 40)))

  const entries = readdirSync(dir).sort()
  assert.deepEqual(entries, ["snapshot.json"])

  const parsed = JSON.parse(readFileSync(path, "utf8")) as {
    roots: string[]
    repos: Array<{ name: string }>
  }
  assert.equal(parsed.repos.length, 40)
  const root = parsed.roots[0] ?? ""
  const marker = root.slice("/roots/".length)
  assert.ok(markers.includes(marker), `marcador inesperado: ${marker}`)
  for (const entry of parsed.repos) {
    assert.ok(entry.name.startsWith(`${marker}-`), `entrada misturada: ${entry.name}`)
  }
})

test("writeCache grava de forma atômica e não deixa temporário", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "varre-cache-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, "snapshot.json")

  writeCache(path, {
    generatedAt: NOW,
    roots: ["/roots/a"],
    repos: [repo("a", 0)],
  })

  assert.deepEqual(readdirSync(dir), ["snapshot.json"])
  const cached = readCache(path)
  assert.equal(cached?.repos.length, 1)
  assert.equal(cached?.repos[0]?.name, "a-0")
})

test("readCache descarta snapshot malformado em vez de quebrar os consumidores", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "varre-cache-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, "snapshot.json")
  const valid = repo("a", 0)

  const malformed: unknown[] = [
    { generatedAt: NOW, roots: ["/roots/a"], repos: [{}] },
    { generatedAt: "agora", roots: ["/roots/a"], repos: [] },
    { generatedAt: NOW, roots: "a", repos: [] },
    { generatedAt: NOW, roots: ["/roots/a"], repos: [{ ...valid, lastCommitAt: "ontem" }] },
    { generatedAt: NOW, roots: ["/roots/a"], repos: [{ ...valid, branch: 1 }] },
    { generatedAt: NOW, roots: ["/roots/a"], repos: [{ ...valid, modified: "2" }] },
    { generatedAt: NOW, roots: ["/roots/a"], repos: [{ ...valid, statusKnown: undefined }] },
    { generatedAt: NOW, roots: ["/roots/a"], repos: [], errors: [1] },
  ]

  for (const value of malformed) {
    writeFileSync(path, JSON.stringify(value))
    assert.equal(readCache(path), null, `aceitou ${JSON.stringify(value)}`)
  }

  const ok = { generatedAt: NOW, roots: ["/roots/a"], repos: [valid], errors: ["find /x: ausente"] }
  writeFileSync(path, JSON.stringify(ok))
  const cached = readCache(path)
  assert.equal(cached?.repos.length, 1)
  assert.deepEqual(cached?.errors, ["find /x: ausente"])
})

test("varredura vazia com erro preserva o último inventário", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "varre-cache-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, "snapshot.json")

  const previous = { generatedAt: NOW - 60_000, roots: ["/roots/a"], repos: [repo("a", 0)] }
  writeCache(path, previous)

  const saved = saveScan(path, { generatedAt: NOW, roots: ["/roots/a"], repos: [], errors: ["find /roots/a: ausente"] }, previous)

  assert.equal(saved.written, false)
  assert.equal(saved.data.repos.length, 1)
  assert.equal(saved.data.generatedAt, previous.generatedAt, "idade preservada junto com o inventário")
  assert.deepEqual(saved.data.errors, ["find /roots/a: ausente"])

  const cached = readCache(path)
  assert.equal(cached?.repos.length, 1, "o arquivo não foi sobrescrito")
  assert.equal(cached?.generatedAt, previous.generatedAt)
})

test("varredura vazia sem cache anterior não cria inventário enganoso", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "varre-cache-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, "snapshot.json")

  const saved = saveScan(path, { generatedAt: NOW, roots: ["/roots/a"], repos: [], errors: ["find /roots/a: ausente"] }, null)

  assert.equal(saved.written, false)
  assert.equal(saved.preserved, null)
  assert.equal(readCache(path), null)
})

test("cache de outras raízes não é reaproveitado como preservação", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "varre-cache-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, "snapshot.json")

  const previous = { generatedAt: NOW, roots: ["/roots/b"], repos: [repo("b", 0)] }
  writeCache(path, previous)

  const saved = saveScan(path, { generatedAt: NOW, roots: ["/roots/a"], repos: [], errors: ["find /roots/a: ausente"] }, previous)

  assert.equal(saved.written, false)
  assert.equal(saved.preserved, null)
  assert.deepEqual(readCache(path)?.roots, ["/roots/b"])
})

test("sameRoots compara conjuntos, não multiplicidades", () => {
  assert.equal(sameRoots(["/a", "/b"], ["/b", "/a"]), true)
  assert.equal(sameRoots(["/a", "/a"], ["/a"]), true)
  assert.equal(sameRoots(["/a", "/b"], ["/a", "/a"]), false)
  assert.equal(sameRoots(["/a"], ["/a", "/b"]), false)
  assert.equal(sameRoots([], []), true)
})
