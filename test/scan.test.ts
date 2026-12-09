import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

import { findRepos, parseRepo, readRepo, scan } from "../src/scan.ts"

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

test("parseRepo não afirma repositório limpo quando o git status falha", () => {
  const output = [
    "ROOT\t/repos/app",
    "---VARRE-STATUS-FAIL---",
    "---VARRE-LOG---",
    "1700000000\tprimeiro commit",
    "---VARRE-DIRS---",
    ".git",
    ".git",
    "",
  ].join("\n")
  const repo = parseRepo("/repos/app", output)
  assert.ok(repo !== null)
  assert.equal(repo?.statusKnown, false)
  assert.equal(repo?.modified, 0)
})

test("falha real do git status fica marcada como desconhecida", async (t) => {
  const root = tempRoot()
  const path = makeRepo(root, "travado")
  // Índice inválido faz o git status falhar para qualquer usuário, inclusive
  // root; chmod 000 não impede a leitura por um processo privilegiado.
  writeFileSync(join(path, ".git", "index"), "indice corrompido\n")
  t.after(() => rmSync(root, { recursive: true, force: true }))

  const repo = await readRepo(path)
  assert.ok(repo !== null)
  assert.equal(repo?.statusKnown, false)
  assert.equal(repo?.branch, null, "sem status não há branch afirmada")
  assert.equal(repo?.ahead, 0)
  assert.equal(repo?.behind, 0)
})

test("git status acessível continua marcando o estado como conhecido", async (t) => {
  const root = tempRoot()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = makeRepo(root, "limpo")
  writeFileSync(join(path, "novo.txt"), "sujo\n")

  const repo = await readRepo(path)
  assert.ok(repo !== null)
  assert.equal(repo?.statusKnown, true)
  assert.equal(repo?.untracked, 1)
})
