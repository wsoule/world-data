# Rankodex

Rankodex (rankodex.com) is a site for exploring, overlaying and ranking
thousands of statistics about countries, US states, US cities, world cities and
US counties. The data comes from worldpopulationreview.com, cached and
normalized by the pipeline in `apps/web/scripts`. Built on the Pierre-derived
monorepo template (moon, pnpm catalog, TypeScript 7, oxlint/oxfmt, Bun tests).

## Projects

- `apps/web` (`web`): the TanStack Start app (React 19, TanStack Router, Query,
  Table v9, Virtual and Charts). Every page is prerendered to static HTML at
  build time (`scripts/prerender-pages.ts` lists them and feeds the sitemap);
  `/compare`, `/vs` and `/search` are `ssr: false`, so theirs is a
  client-rendered shell. Unknown paths get `404.html`, a server render of the
  not-found view written by `scripts/seo-files.ts`. Deploy
  `apps/web/dist/client` as a static site, or build the root `Dockerfile` (Caddy
  serving it with the root `Caddyfile`; see README "Docker and Railway").
  `public/data` holds the generated dataset, which is committed.
  `moonx web:dev --ignore-ci-checks` starts it on port 5173 + worktree offset
  with server rendering.
- `packages/stats` (`stats`): the statistics behind every comparison (ranks,
  percentiles, Pearson/Spearman with p-values, regression, composite scores).
  The app imports it as `@world-data/stats` through its built `dist`.

Regenerate data with `moonx web:data-fetch` (polite, resumable page cache in
`apps/web/.cache/pages`) and then `moonx web:data-build`. Server-rendered code
must not touch `window`/`document`/`localStorage` during render, must give
`useSyncExternalStore` a server snapshot, and must render the same markup on the
server and in the first client render (no `Date.now()`, locale-dependent
formatting or search params before `useHydrated()`). Route `head()` uses
`pageHead()` from `src/lib/seo.ts`; brand and canonical URL live in
`src/site.ts` and `src/site-url.ts`. Read the `world-data-model` skill before
touching data, URL state or metric semantics, and the `tanstack-charts` skill
before writing any chart.

## Agent Environment

Set `AGENT=1` at the start of every terminal session so Bun's test runner emits
AI-friendly output (Claude Code sets it automatically from
`.claude/settings.json`):

```bash
export AGENT=1
```

Claude Code also picks up committed hooks from `.claude/settings.json`: in
Claude Code on the web, a SessionStart hook runs `pnpm install` and puts
`node_modules/.bin` on PATH, and after every file write or edit a PostToolUse
hook formats that file with oxfmt.

Most local moon tasks (formatters, worktree management) are configured with
`runInCI: 'always'` so they keep working in CI-marked shells like agent
harnesses. Tasks connected to the build graph (dev servers, prod serves, e2e
variants, publish guards) stay CI-skipped — run those with
`moonx <target> --ignore-ci-checks`, e.g.
`moonx template:dev --ignore-ci-checks`. For non-moon commands that CI-gate
themselves, unset the var: `CI= pnpm publish --dry-run`.

## Toolchain

- Tool versions (bun, pnpm, node, moon, gh) are pinned in `.prototools` and
  managed by [proto](https://moonrepo.dev/docs/proto); run `proto use` if a tool
  is missing or a pin changed. Never install toolchain versions globally; bump
  pins only in `.prototools`.
- [moon](https://moonrepo.dev/docs) is the task runner; `package.json` scripts
  are npm lifecycle hooks only.

### When moon cannot start

moon downloads its toolchain plugins from ghcr.io on first use. In sandboxes
whose network policy blocks that (moon fails with
`plugin::loader::registry::load_failure`), install dependencies with
`pnpm install` and run the same tools directly. Each line mirrors the moon task
in the comment:

```bash
export PATH="$PWD/node_modules/.bin:$PATH"               # from the repo root
oxfmt .                                                  # root:format
oxlint --type-aware --tsconfig tsconfig.oxlint.json .    # root:lint
stylelint "**/*.css" --allow-empty-input                 # root:lint-css
cd packages/<name>
./node_modules/.bin/tsdown --clean                       # <name>:build
tsc --noEmit --pretty                                    # <name>:typecheck
bun test                                                 # <name>:test
```

Build a package's workspace dependencies before typechecking or testing it; moon
normally does that ordering for you. Say in your handoff that moon itself was
not run.

## Core Rules

- Use `pnpm` for install/add/remove/dedupe/package-manager and publishing work.
  Do not use `bun`, `npm`, `yarn`, `npx`, or similar tools for package
  operations unless there is a specific reason.
- Dependencies use the `catalog` in `pnpm-workspace.yaml`. Never add dependency
  versions directly to package-level `package.json` files unless a published
  package intentionally needs its own range.
- Run tasks through moon: `moon run <project>:<task>` (or the `moonx` shorthand)
  works from anywhere in the repo. `moonx <project>:<task> -- args` forwards
  arguments. Discover tasks with `moon tasks <project>`.
- **Write in blood.** In anything people see, write as little as possible and
  let the UI and design do the talking.
- Preserve trailing newlines at the end of files.

## Skills

Domain-specific context and conventions live in `.agents/skills/`. Before
starting any task:

1. List `.agents/skills/*/SKILL.md`
2. Read only each skill's frontmatter description to identify relevant skills
3. Read only the full `SKILL.md` files relevant to your task

Do not load skills that are not relevant to the task.

### Cross-agent layout

`AGENTS.md` and `.agents/skills/` are the single source of truth. Most agents
(Codex, Cursor, Copilot, Windsurf, Amp, opencode, Goose, Roo, Kilo, Zed) read
both natively; everything else points back at them:

| Path                                               | For                | Kind                                  |
| -------------------------------------------------- | ------------------ | ------------------------------------- |
| `CLAUDE.md`                                        | Claude Code        | imports `@AGENTS.md`                  |
| `.claude/skills/<name>`                            | Claude Code, Cline | one symlink per skill                 |
| `.junie/skills`, `.kiro/skills`, `.factory/skills` | Junie, Kiro, Droid | directory symlink to `.agents/skills` |
| `.gemini/settings.json`                            | Gemini CLI         | `context.fileName: ["AGENTS.md"]`     |
| `.aider.conf.yml`                                  | Aider              | `read: AGENTS.md`                     |

When adding a skill, create `.agents/skills/<name>/SKILL.md`, then add its
Claude Code symlink (the directory symlinks pick it up automatically):

```bash
ln -s ../../.agents/skills/<name> .claude/skills/<name>
```

Do not add `.rules`, `.cursorrules`, or `.github/copilot-instructions.md`: Zed
loads only the first instruction file it finds, and those names rank ahead of
`AGENTS.md`.

## Agent Artifacts

Write agent-only planning and scratch artifacts under `.agents/ignore/` by
default:

- Plans: `.agents/ignore/plans/YYYY-MM-DD-<topic>.md`
- Specs: `.agents/ignore/specs/YYYY-MM-DD-<topic>.md`

`.agents/ignore/` is gitignored. Do not put source files, tests, or committed
documentation there.

## Verification Baseline

After code changes, verification is not complete until you have run these from
anywhere in the repo:

```bash
moon run root:format root:lint
```

Also run the affected typecheck and focused tests for the changed area, e.g.
`moonx <project>:typecheck` and `moonx <project>:test` (or
`moonx :typecheck --affected`). For docs-only or AGENTS/skill-only changes,
formatting and linting are sufficient unless the edit touches executable code or
package config.

## Code Readability

- When adding non-trivial helpers, prefer a short comment directly above the
  function explaining what the helper does and why it exists.
- Write comments for readers new to the codepath. Avoid vague shorthand like
  "snapshot" unless you immediately explain what data is captured or derived.
- Prefer function-level comments over many inline comments. Use inline comments
  only when a specific step is still non-obvious.
- Keep comments concrete and behavior-focused.
