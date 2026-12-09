/** TUI da higiene: repos sujos, parados e worktrees. */
import {
  type AppOptions,
  type Frame,
  Input,
  type Key,
  matchesShortcut,
  type Rect,
  type StyleInput,
  Table,
  type TableColumn,
  type TableRow,
  text,
} from "tui"

import {
  abLabel,
  ageLabel,
  branchLabel,
  dirtyLabel,
  type RepoData,
  type RepoEntry,
  repoMatches,
  type SortMode,
  sortRepos,
  summarize,
} from "./model.ts"

export interface VarreOptions {
  load: () => Promise<RepoData>
  initial?: RepoData | null
  refreshMs?: number
  now?: () => number
  onQuit?: () => void
}

type Mode = "list" | "filter" | "detail"

const BRANCH_WIDTH = 18
const DIRTY_WIDTH = 5
const AB_WIDTH = 7
const AGE_WIDTH = 8

function pad(value: string, size: number): string {
  return value.length >= size ? value : value + " ".repeat(size - value.length)
}

function clip(value: string, size: number): string {
  return value.length <= size ? value : `${value.slice(0, Math.max(0, size - 1))}…`
}

export function createVarre(options: VarreOptions): AppOptions {
  const refreshMs = options.refreshMs ?? 60_000
  const now = options.now ?? (() => Date.now())
  const onQuit = options.onQuit ?? (() => process.exit(0))

  let data: RepoData | null = options.initial ?? null
  let loadError = ""
  let loading = false
  let refreshPending = false
  let loadedAt = data?.generatedAt ?? 0
  let fromCache = data !== null
  let mode: Mode = "list"
  let query = ""
  let sortMode: SortMode = "stale"
  let cursor: string | null = null
  let detailPath: string | null = null
  let navigate: ((key: Key) => boolean) | null = null

  function apply(next: RepoData, frame: Frame): void {
    data = next
    loadError = ""
    loadedAt = now()
    loading = false
    fromCache = false
    frame.redraw()
    resumePending(frame)
  }

  function fail(error: unknown, frame: Frame): void {
    loadError = (error as Error).message
    loading = false
    loadedAt = now()
    frame.redraw()
    resumePending(frame)
  }

  /**
   * Um Ctrl+R durante a varredura não pode ser perdido, mas também não pode
   * rodar em paralelo: fica um único pedido pendente, atendido no fim.
   */
  function resumePending(frame: Frame): void {
    if (!refreshPending) return
    refreshPending = false
    loading = false
    loadedAt = 0
    ensureLoad(frame)
  }

  function ensureLoad(frame: Frame): void {
    if (loading) return
    if (data !== null && now() - loadedAt < refreshMs) return
    loading = true
    options.load().then(
      (next) => apply(next, frame),
      (error: unknown) => fail(error, frame),
    )
  }

  function refresh(frame: Frame): void {
    if (loading) {
      refreshPending = true
      return
    }
    loadedAt = 0
    ensureLoad(frame)
  }

  function visible(): RepoEntry[] {
    if (data === null) return []
    return sortRepos(data.repos.filter((repo) => repoMatches(repo, query)), sortMode)
  }

  function openDetail(path: string | null): void {
    if (path === null) return
    detailPath = path
    mode = "detail"
  }

  function drawHeader(frame: Frame): void {
    const right = frame.rect.columns - 2
    let x = text(frame, 1, 0, "varre", frame.theme.heading, frame.rect)
    x = text(frame, x, 0, " · higiene dos repos", frame.theme.muted, frame.rect)

    if (data === null) {
      if (loading) text(frame, x + 2, 0, "varrendo…", frame.theme.muted, frame.rect)
      return
    }

    const counts = summarize(data.repos, now())
    const segments: Array<{ text: string; style: StyleInput }> = [
      {
        text: loading ? "varrendo…" : `${fromCache ? "cache " : ""}${ageLabel(data.generatedAt, now())}`,
        style: frame.theme.muted,
      },
      { text: sortMode === "stale" ? "parados primeiro" : "sujos primeiro", style: frame.theme.muted },
      {
        text: `${counts.total} repos · ${counts.dirty} sujos · ${counts.stale} parados · ${counts.behind} atrás${counts.unknown > 0 ? ` · ${counts.unknown} sem status` : ""}`,
        style: counts.dirty > 0 || counts.unknown > 0 ? frame.theme.destructive : frame.theme.muted,
      },
    ]

    let cursorX = right
    for (let index = segments.length - 1; index >= 0; index--) {
      const segment = segments[index]
      if (!segment) continue
      const at = cursorX - segment.text.length
      if (at <= x + 1) break
      text(frame, at, 0, segment.text, segment.style, frame.rect)
      cursorX = at - 3
    }
  }

  function drawFilter(frame: Frame): void {
    const rect: Rect = { x: 1, y: 1, columns: frame.rect.columns - 2, rows: 1 }
    Input.Root(
      frame,
      {
        id: "filtro",
        label: "Filtro",
        value: query,
        placeholder: "filtrar por repo, caminho, branch…",
        onValueChange: (value) => {
          query = value
        },
        onSubmit: () => {
          mode = "list"
        },
      },
      (root) => Input.Field(root, rect),
    )
    const field = frame.focusables.find((focusable) => focusable.id.startsWith("filtro/"))
    if (field) frame.focused = field.id
  }

  function drawList(frame: Frame, list: RepoEntry[], rect: Rect): void {
    if (list.length === 0) {
      text(frame, 2, 2, "Nenhum repositório encontrado.", frame.theme.muted)
      return
    }
    if (cursor === null || !list.some((repo) => repo.path === cursor)) {
      cursor = list[0]?.path ?? null
    }

    const columns: TableColumn[] = [
      { label: "repo" },
      { label: "branch", width: BRANCH_WIDTH },
      { label: "sujo", width: DIRTY_WIDTH, align: "right" },
      { label: "↑↓", width: AB_WIDTH, align: "right" },
      { label: "parado", width: AGE_WIDTH, align: "right" },
    ]

    const rows: TableRow[] = list.map((repo) => {
      return {
        value: repo.path,
        cells: [
          clip(repo.worktree ? `${repo.name} (worktree)` : repo.name, Math.max(12, frame.rect.columns - 55)),
          clip(branchLabel(repo), BRANCH_WIDTH - 1),
          dirtyLabel(repo),
          abLabel(repo),
          ageLabel(repo.lastCommitAt, now()),
        ],
      }
    })

    Table.Root(
      frame,
      {
        id: "repos",
        label: "Repositórios",
        columns,
        rows,
        value: "",
        highlighted: cursor ?? undefined,
        loop: false,
        onHighlight: (value) => {
          cursor = value
        },
        onValueChange: (value) => {
          frame.redraw()
          openDetail(value)
        },
      },
      (root) => {
        navigate = root.api.navigate
        Table.Content(root, rect)
      },
    )
  }

  function drawDetail(frame: Frame, repo: RepoEntry, rect: Rect): void {
    const widths = 12
    let y = rect.y
    const field = (name: string, value: string): void => {
      text(frame, rect.x, y, pad(name, widths), frame.theme.muted, rect)
      text(frame, rect.x + widths, y, value, undefined, rect)
      y++
    }

    text(frame, rect.x, y, repo.name, frame.theme.heading, rect)
    y++
    text(frame, rect.x, y, "─".repeat(Math.max(0, rect.columns)), frame.theme.muted, rect)
    y += 2

    field("caminho", repo.path)
    field("branch", `${branchLabel(repo)}${repo.worktree ? " · worktree" : ""}`)
    field(
      "sincronia",
      repo.statusKnown ? abLabel(repo) : "desconhecida (git status falhou)",
    )
    field(
      "mudanças",
      repo.statusKnown
        ? `${repo.staged} staged · ${repo.modified} modified · ${repo.untracked} untracked · ${repo.conflicts} conflitos`
        : "desconhecido (git status falhou)",
    )
    field(
      "último",
      repo.lastCommitAt === null
        ? "—"
        : `${ageLabel(repo.lastCommitAt, now())} · ${new Date(repo.lastCommitAt).toISOString().slice(0, 10)}`,
    )
    const subjectLines = repo.lastSubject === "" ? ["—"] : repo.lastSubject.split("\n")
    for (const line of subjectLines.slice(0, 3)) {
      text(frame, rect.x + widths, y, clip(line, rect.columns - widths), undefined, rect)
      y++
    }
  }

  function drawFooter(frame: Frame): void {
    const y = frame.rect.rows - 1
    const hint = (key: string, what: string, x: number): number => {
      const next = text(frame, x, y, key, frame.theme.muted)
      return text(frame, next, y, ` ${what}  `, frame.theme.muted)
    }
    let x = 1
    if (mode === "detail") {
      x = hint("esc", "voltar", x)
      x = hint("ctrl+r", "varrer", x)
      x = hint("ctrl+c", "sair", x)
    } else if (mode === "filter") {
      x = hint("enter", "aplicar", x)
      x = hint("esc", "limpar", x)
      x = hint("↑↓", "escolher", x)
    } else {
      x = hint("↑↓", "escolher", x)
      x = hint("enter", "detalhes", x)
      x = hint("/", "filtrar", x)
      x = hint("ctrl+d", sortMode === "dirty" ? "parados" : "sujos", x)
      x = hint("ctrl+r", "varrer", x)
      x = hint("ctrl+c", "sair", x)
    }
    const total = String(visible().length)
    if (frame.rect.columns - total.length - 1 > x) {
      text(frame, frame.rect.columns - total.length - 1, y, total, frame.theme.muted)
    }
  }

  return {
    fps: 1,
    view: (frame) => {
      ensureLoad(frame)
      const list = visible()
      drawHeader(frame)

      if (mode === "filter") {
        drawFilter(frame)
      } else if (loadError !== "") {
        text(frame, 1, 1, loadError, frame.theme.destructive, frame.rect)
      } else if (data === null) {
        text(frame, 1, 1, "Primeira varredura em andamento.", frame.theme.muted)
      } else if ((data.errors?.length ?? 0) > 0) {
        text(frame, 1, 1, `descoberta incompleta: ${data.errors?.[0] ?? ""}`, frame.theme.destructive, frame.rect)
      } else if (query !== "") {
        text(frame, 1, 1, `filtro: ${query}`, frame.theme.primary)
      }

      const rect: Rect = {
        x: 1,
        y: 2,
        columns: frame.rect.columns - 2,
        rows: frame.rect.rows - 3,
      }

      if (mode === "detail") {
        const found = list.find((repo) => repo.path === detailPath) ?? null
        if (found === null) mode = "list"
        else drawDetail(frame, found, rect)
      }
      if (mode !== "detail") drawList(frame, list, rect)

      drawFooter(frame)
    },

    keys: (key, frame) => {
      if (matchesShortcut(key, "ctrl+c")) {
        onQuit()
        return true
      }
      if (matchesShortcut(key, "ctrl+d")) {
        sortMode = sortMode === "stale" ? "dirty" : "stale"
        cursor = null
        return true
      }
      if (mode === "detail") {
        if (matchesShortcut(key, "escape") || matchesShortcut(key, "enter")) {
          mode = "list"
          return true
        }
        if (matchesShortcut(key, "ctrl+r")) {
          refresh(frame)
          return true
        }
        return false
      }
      if (mode === "filter") {
        if (matchesShortcut(key, "escape") || matchesShortcut(key, "enter")) {
          mode = "list"
          return true
        }
        if (matchesShortcut(key, "up") || matchesShortcut(key, "down")) {
          return navigate?.(key) ?? false
        }
        return false
      }
      if (matchesShortcut(key, "enter")) {
        openDetail(cursor)
        return true
      }
      if (matchesShortcut(key, "/")) {
        mode = "filter"
        return true
      }
      if (matchesShortcut(key, "ctrl+r")) {
        refresh(frame)
        return true
      }
      if (matchesShortcut(key, "up") || matchesShortcut(key, "down")) {
        return navigate?.(key) ?? false
      }
      return false
    },
  }
}
