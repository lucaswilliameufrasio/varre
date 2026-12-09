import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

import { findRepos, scan } from "../src/scan.ts"

const NOW = new Date(2026, 11, 6, 12, 0, 0).getTime()

function gitRun(path: string, args: string[]): void {
  execFileSync("git", ["-C", path, ...args], { stdio: "ignore" })
}

function makeRepo(root: string, name: string): string {
  const path = join(root, name)
  mkdirSync(path, { recursive: true })
  execFileSync("git", ["init", "-q", "-b", "main", path], { stdio: "ignore" })
  gitRun(path, ["config", "user.email", "varre@example.test"])
  gitRun(path, ["config", "user.name", "varre"])
  writeFileSync(join(path, "arquivo.txt"), "conteudo\n")
  gitRun(path, ["add", "arquivo.txt"])
  gitRun(path, ["commit", "-q", "-m", "primeiro commit"])
  return realpathSync(path)
}

function tempRoot(): string {
  return realpathSync(mkdtempSync(join(tmpdir(), "varre-scan-")))
}

test("raiz inexistente não descarta os repos das demais raízes", async (t) => {
  const root = tempRoot()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const repo = makeRepo(root, "app")
  const missing = join(root, "nao-existe")

  const found = await findRepos([missing, root])
  assert.deepEqual(found.paths, [repo])
  assert.equal(found.errors.length, 1)
  assert.match(found.errors[0] ?? "", /nao-existe/)

  const data = await scan([missing, root], NOW)
  assert.equal(data.repos.length, 1)
  assert.equal(data.repos[0]?.path, repo)
  assert.equal(data.errors?.length, 1)
})
