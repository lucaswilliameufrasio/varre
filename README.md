# varre

Higiene dos repositórios numa TUI: o que está sujo, o que não recebe commit há
meses, o que está atrás do remoto e o que é worktree.

```
 varre · higiene dos repos         parados primeiro   141 repos · 22 sujos · 37 parados · 6 atrás
 repo                                   branch              sujo      ↑↓   parado
 velho                                  main                   —       —      2a
 api                                 main    13       —      2d
 app (worktree)                         feat/x                 2      ↓4      5d
```

## Como funciona

1. `find` acha os `.git` em `~/projects` e `~/git-worktrees` (até 4 níveis).
2. Cada repo é medido uma vez com um `sh`: `git status --porcelain=v2 --branch`,
   `git log -1` e `git rev-parse --git-dir --git-common-dir`.
3. O resultado fica em `~/.local/state/varre/snapshot.json`; a TUI pinta o
   cache na hora e revarre em segundo plano ao abrir.

Numa máquina com 141 repos, a varredura inteira leva ~200 ms (16 em paralelo).

## MCP

`varre mcp` sobe um servidor MCP em stdin/stdout, só leitura, sem abrir a TUI:

| tool | o que devolve |
|---|---|
| `list_repos` | repos com sujeira, atraso e tempo parado (filtros `query`, `onlyDirty`, `onlyStale`, `sort`, `limit`) |
| `get_repo` | um repo pelo `path` ou por um `name` único |

Usa o cache de 5 min; se estiver velho, varre na hora.

```json
"mcp": {
  "varre": { "type": "local", "command": ["varre", "mcp"], "enabled": true }
}
```

## Uso

```sh
npm install
npm run build                 # binário nativo (scriptc)
ln -sfn "$PWD/bin/varre" ~/.local/bin/varre
varre
```

Teclas: `↑↓` escolhe, `enter` detalha, `/` filtra, `ctrl+d` alterna
parados/sujos, `ctrl+r` revarre, `ctrl+c` sai.

## Variáveis

- `VARRE_ROOTS` — raízes separadas por `:` (padrão `~/projects:~/git-worktrees`).
- `VARRE_CACHE` — caminho do snapshot.

## Limites

- "parado" é commit mais antigo que 90 dias; não olha branches individuais.
- Se `git status` falhar (índice corrompido, permissão), o repo aparece com
  `?` e sujeira, branch e sincronia ficam desconhecidas; nunca é contado como
  limpo nem como sincronizado.
- Se uma varredura não achar nenhum repo e tiver falhas de descoberta (raiz
  desmontada, sem permissão), o snapshot anterior é mantido; a TUI e o MCP
  mostram o erro junto com a idade do inventário preservado.
- Não apaga nada: é só leitura. Para limpar, use o resultado como lista.
