import assert from "node:assert/strict"
import { test } from "node:test"

import { createTestApp } from "tui"

import { createVarre } from "../src/app.ts"
import type { RepoData, RepoEntry } from "../src/model.ts"

const NOW = new Date(2026, 11, 6, 12, 0, 0).getTime()
const DAY = 24 * 60 * 60 * 1000

function repo(overrides: Partial<RepoEntry> = {}): RepoEntry {
  return {
    path: "/home/u/projects/app",
    name: "app",
    branch: "main",
    detached: false,
    ahead: 0,
    behind: 0,
    staged: 0,
    modified: 0,
    untracked: 0,
    conflicts: 0,
    lastCommitAt: NOW - DAY,
    lastSubject: "feat: algo",
    worktree: false,
    statusKnown: true,
    ...overrides,
  }
}

function data(): RepoData {
  return {
    generatedAt: NOW,
    roots: ["/home/u/projects"],
    repos: [
      repo({ path: "/home/u/projects/api", name: "api", modified: 13, lastCommitAt: NOW - 2 * DAY }),
      repo({ path: "/home/u/projects/velho", name: "velho", lastCommitAt: NOW - 200 * DAY }),
      repo({ path: "/home/u/projects/novo", name: "novo", branch: "dev", lastCommitAt: NOW - 3600_000 }),
    ],
  }
}

function appWith() {
  return createTestApp({
    ...createVarre({
      initial: data(),
      load: async () => data(),
      now: () => NOW,
      refreshMs: 60_000,
      onQuit: () => {},
    }),
    columns: 110,
    rows: 20,
  })
}

test("lista os repos com sujeira e idade", () => {
  const app = appWith()
  app.settle()
  const screen = app.screen().join("\n")
  assert.match(screen, /varre · higiene dos repos/)
  assert.match(screen, /3 repos · 1 sujos · 1 parados/)
  assert.match(screen, /api/)
  assert.match(screen, /7m/)
})

test("enter abre os detalhes", () => {
  const app = appWith()
  app.settle()
  app.press("enter")
  app.settle()
  const screen = app.screen().join("\n")
  assert.match(screen, /caminho/)
  assert.match(screen, /feat: algo/)
  assert.match(screen, /worktree|main/)
})

test("o filtro reduz a lista", () => {
  const app = appWith()
  app.settle()
  app.press("/")
  app.settle()
  app.type("novo")
  app.settle()
  const screen = app.screen().join("\n")
  assert.match(screen, /novo/)
  assert.doesNotMatch(screen, /api/)
})

test("ctrl+d alterna a ordenação", () => {
  const app = appWith()
  app.settle()
  assert.match(app.screen().join("\n"), /parados primeiro/)
  app.press("ctrl+d")
  app.settle()
  assert.match(app.screen().join("\n"), /sujos primeiro/)
})

test("ctrl+r durante uma varredura agenda uma única nova varredura", async () => {
  let calls = 0
  let release: (value: RepoData) => void = () => {}
  const first = new Promise<RepoData>((resolve) => {
    release = resolve
  })
  const newer: RepoData = {
    generatedAt: NOW,
    roots: ["/home/u/projects"],
    repos: [repo({ path: "/home/u/projects/novo", name: "novo" })],
  }
  const app = createTestApp({
    ...createVarre({
      initial: data(),
      load: () => {
        calls++
        return calls === 1 ? first : Promise.resolve(newer)
      },
      now: () => NOW,
      refreshMs: 60_000,
      onQuit: () => {},
    }),
    columns: 110,
    rows: 20,
  })
  app.settle()
  app.press("ctrl+r")
  app.settle()
  assert.equal(calls, 1)
  app.press("ctrl+r")
  app.press("ctrl+r")
  app.settle()
  assert.equal(calls, 1, "não deve começar uma segunda varredura enquanto a primeira roda")
  release(newer)
  for (let round = 0; round < 4; round++) {
    await new Promise((resolve) => setImmediate(resolve))
    app.settle()
  }
  assert.equal(calls, 2, "o pedido pendente roda uma única vez, depois da primeira varredura")
  assert.match(app.screen().join("\n"), /novo/)
})

test("repo sem git status aparece como desconhecido, não como limpo", () => {
  const planted = {
    generatedAt: NOW,
    roots: ["/home/u/projects"],
    repos: [
      repo({
        path: "/home/u/projects/travado",
        name: "travado",
        statusKnown: false,
        lastCommitAt: NOW - DAY,
      }),
    ],
  }
  const app = createTestApp({
    ...createVarre({
      initial: planted,
      load: async () => planted,
      now: () => NOW,
      refreshMs: 60_000,
      onQuit: () => {},
    }),
    columns: 110,
    rows: 20,
  })
  app.settle()
  const screen = app.screen().join("\n")
  assert.match(screen, /travado.*\?/)
  assert.match(screen, /1 sem status/)
  app.press("enter")
  app.settle()
  assert.match(app.screen().join("\n"), /desconhecido \(git status falhou\)/)
  assert.match(app.screen().join("\n"), /sincronia\s+desconhecida \(git status falhou\)/)
})
