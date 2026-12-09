import assert from "node:assert/strict"
import { test } from "node:test"

import {
  abLabel,
  ageLabel,
  branchLabel,
  dirtyCount,
  dirtyLabel,
  isStale,
  type RepoEntry,
  sortRepos,
  summarize,
} from "../src/model.ts"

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

test("conta sujeira e detecta parado há 90 dias", () => {
  assert.equal(dirtyCount(repo({ modified: 2, untracked: 1 })), 3)
  assert.equal(isStale(repo({ lastCommitAt: NOW - 100 * DAY }), NOW), true)
  assert.equal(isStale(repo({ lastCommitAt: NOW - 3 * DAY }), NOW), false)
  assert.equal(isStale(repo({ lastCommitAt: null }), NOW), true)
})

test("sujeira desconhecida não é apresentada como limpa", () => {
  assert.equal(dirtyLabel(repo()), "—")
  assert.equal(dirtyLabel(repo({ modified: 2 })), "2")
  assert.equal(dirtyLabel(repo({ statusKnown: false })), "?")
  assert.equal(dirtyLabel(repo({ statusKnown: false, modified: 4 })), "?")
})

test("idade em dias, meses e anos", () => {
  assert.equal(ageLabel(NOW, NOW), "hoje")
  assert.equal(ageLabel(NOW - 5 * DAY, NOW), "5d")
  assert.equal(ageLabel(NOW - 70 * DAY, NOW), "2m")
  assert.equal(ageLabel(NOW - 800 * DAY, NOW), "2a")
  assert.equal(ageLabel(null, NOW), "—")
})

test("abLabel e branchLabel", () => {
  assert.equal(abLabel(repo({ ahead: 2, behind: 1 })), "↑2 ↓1")
  assert.equal(abLabel(repo()), "—")
  assert.equal(branchLabel(repo({ detached: true })), "(detached)")
})

test("branch e sincronia desconhecidas quando o status falhou", () => {
  const unknown = repo({ statusKnown: false, branch: null, ahead: 3, behind: 2 })
  assert.equal(abLabel(unknown), "?")
  assert.equal(branchLabel(unknown), "?")
  assert.equal(branchLabel(repo({ statusKnown: false, detached: true })), "?")
})

test("ordena por parado e por sujo", () => {
  const old = repo({ path: "/a", lastCommitAt: NOW - 300 * DAY })
  const recent = repo({ path: "/b", lastCommitAt: NOW - DAY })
  const dirty = repo({ path: "/c", modified: 5, lastCommitAt: NOW - 2 * DAY })
  assert.deepEqual(sortRepos([recent, dirty, old], "stale").map((item) => item.path), ["/a", "/c", "/b"])
  assert.deepEqual(sortRepos([recent, dirty, old], "dirty").map((item) => item.path), ["/c", "/a", "/b"])
})

test("resume o conjunto", () => {
  const counts = summarize(
    [
      repo({ modified: 1 }),
      repo({ lastCommitAt: NOW - 200 * DAY }),
      repo({ behind: 2, worktree: true }),
    ],
    NOW,
  )
  assert.deepEqual(counts, { total: 3, dirty: 1, stale: 1, behind: 1, worktrees: 1, unknown: 0 })
})

test("resumo conta os repos sem status", () => {
  const counts = summarize([repo({ statusKnown: false }), repo()], NOW)
  assert.equal(counts.total, 2)
  assert.equal(counts.unknown, 1)
  assert.equal(counts.dirty, 0)
})
