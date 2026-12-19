# opencode-claude-memory

A local OpenCode server plugin that implements Claude Code's memory model,
plus a Psychoscript GUI plugin for Settings → Memory. Claude Code and OpenCode
share one memory by default; the Memory source setting can switch OpenCode to
its own `~/.config/opencode/claude-memory/` root without touching `~/.claude`.

## Commands

- `npm run typecheck` — server TypeScript only, no emit
- `npm run typecheck:gui` — check the CommonJS GUI plugin against
  `@opencode/plugin/gui-experimental` types
- `npm test` — Vitest unit tests
- `npm run check` — server typecheck + GUI typecheck + tests; run this after
  every change
- `npm install` — dependencies (`@opencode/plugin` 2.6.4, `yaml`, TypeScript,
  Vitest)

## Architecture

- `src/index.ts` — plugin registration: `context` hook, `tool.execute.after`
  hook, leading-`#` prompt hook, `memory` tool, `/memory`, `/remember`,
  `/claude-init`, master gating, and the `claude-memory` RPC.
- `src/master.ts` — master stop/start state and storage mode (`"claude"` or
  `"own"`) in `~/.config/opencode/claude-memory.json`; missing file means
  enabled + shared, invalid file or storage field fails closed.
- `src/rpc.ts` — RPC contract: `status`, `setEnabled`, `setAutoMemory`,
  `setStorage`, `delete`, `pin`, plus the `changed` event. Status includes
  `storageMode`, `memoryDir`, `settingsPath`, and both roots' paths.
- `src/instructions.ts` — CLAUDE.md discovery, `@path` imports, HTML comment
  stripping, `.claude/rules` parsing, lazy nested rules. The user root is
  `memoryConfigDir(storage)` (`~/.claude` shared, own root separate).
- `src/auto-memory.ts` — auto-memory store, CRUD, index, 4 KB/200-line/25 KB
  limits, pinning, atomic writes.
- `src/frontmatter.ts` — YAML frontmatter, slug/index helpers, `modified` and
  `originSessionId` provenance.
- `src/settings.ts` — auto-memory settings (`autoMemoryEnabled`,
  `autoMemoryDirectory`): Claude scopes (`managed`, `local`, `project`, `user`)
  and `CLAUDE_CONFIG_DIR` in shared mode; only OpenCode's own `settings.json`
  under the own root in separate mode.
- `src/prompt.ts` — the injected `# auto memory` and instruction text.
- `src/glob.ts` — `paths:` rule matching.
- `src/paths.ts` / `src/jsonc.ts` — project key encoding, `configHome`,
  `ownMemoryRoot`, `memoryConfigDir(storage)`, and settings parsing.

### GUI plugin (`gui/`)

OpenCode Desktop 2.6 loads GUI plugins as Psychoscript CommonJS modules from a
folder with `plugin.toml`, not as a prebuilt `.cjs` bundle. `gui/package.json`
marks the folder CommonJS and `gui/tsconfig.json` extends
`@opencode/plugin/gui-experimental/tsconfig.json` with `checkJs`.

- `gui/plugin.toml` — window-half manifest: id `claude-memory` (matches the
  server plugin id), contract `1.22`, entry `init.js`, capabilities
  `server-write` and `process`. Package export `./gui-experimental` points here.
- `gui/init.js` — `plugin.defineWindow` entry that registers Settings → Memory,
  the Open Memory settings command (`Layout.OpenSettings("memory")`), and tracks
  the last routed session via `Sessions.RoutedChanged` so the page can keep
  defaulting to that project while Settings is open.
- `gui/settings-page.js` — Settings → Memory controller: calls the
  `claude-memory` RPC through `Server.RpcAsync`, reads `/api/project` for project
  choices, subscribes to `Server.OnEvent("rpc.claude-memory.changed")`, uses
  `System.Reveal` for the memory folder, `Process.RunAsync` (`open`, `cmd /c
  start ""`, `xdg-open`) for `MEMORY.md`, `Dialog.ConfirmAsync` for deletes, and
  `view.Memo` keyed on the changed signal/version.
- `gui/view.js` — declarative `@opencode/ui` page nodes: memory-source select
  with a Shared/Separate `ui.badge`, master and auto-memory switches (auto
  description changes by storage mode), stopped/degraded banners, project
  select, memory directory and `MEMORY.md` rows (with a `Truncated` warning
  badge when needed), memories list with pin/delete and `ui.badge` metadata for
  pinned/type, refresh, errors and loading. No JSX, Solid, DOM or custom CSS.
- `gui/state.js` — pure project filtering/labels/default selection, scope,
  byte/index/memory formatting, `memoryBadges` metadata, and error helpers.
- `gui/last-session.js` — plain snapshot tracker for the last routed session;
  ignores route-away (`undefined`) events from Settings.
- `gui/rpc.js` — RPC response unwrap/error helpers, platform opener specs and
  process failure messages.
- `gui/copy.js` — page, command and toast copy.

The legacy Solid/Vite bundle (`src/gui.tsx`, `src/gui/*`, `vite.config.ts`,
`dist/gui-experimental.cjs`, `solid-js`/`vite` deps and `build:gui` script) is
removed. Keep GUI modules plain CommonJS (`require`/`module.exports`); do not
add Node APIs, DOM globals, JSX or CSS strings. Bump `/api/...` and RPC calls
with `Server.RpcAsync` only in async handlers/tasks, never in render.

## Contract

- Memory format is Claude Code's: `name`, `description`, `metadata.type`,
  `metadata.node_type: memory`, `metadata.modified`,
  `metadata.originSessionId`.
- Auto memory path: `~/.claude/projects/<encoded-project>/memory/` in shared
  mode; `~/.config/opencode/claude-memory/projects/<encoded-project>/memory/`
  in own mode. Own mode leaves `~/.claude` untouched (never reads/writes Claude
  settings, env toggles, user CLAUDE.md/rules, or Claude auto memory); project
  `CLAUDE.md`/`.claude/rules` and managed policy still load in both modes.
- Storage mode is persisted in the master file and changed via
  `setStorage`/Settings; missing mode defaults to `"claude"` for compatibility.
- `MEMORY.md` is an index only: one line per memory, no frontmatter, first 200
  lines / 25 KB loaded.
- Auto memory is eager-bounded: policy ~10 KB, index 25 KB, four 4 KB pinned
  files; topic files load on demand. Keep `CLAUDE.md`/rules under ~200 lines so
  they do not raise the autocompaction floor.
- The master stop is OpenCode-only metadata and lives outside Claude's files.
  Stopped memory must not inject context, register the tool, expose the
  commands, capture `#` prompts, or stamp provenance. The Settings page and its
  RPC stay available.
- Settings → Memory manages one project at a time, defaulting to the last routed
  session's project (directory or project id match, else the first choice). It
  sends `{ directory: root, projectRoot: root }` as the RPC scope. Pin/delete use
  the same auto-memory store as the tool.
- Do not replace OpenCode's native `AGENTS.md`/`CLAUDE.md` loader. De-duplicate
  by content and add only what is missing.
- Project imports outside the working tree and the active user root are refused;
  a context hook has no approval surface.
- Server plugin source changes reload live in OpenCode. Do not restart the
  shared service unless the plugin fails to reload; GUI changes in `gui/` are
  loaded as plugin files, so reload the OpenCode window/plugin if Desktop still
  shows the old page.
