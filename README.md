# opencode-claude-memory

Claude Code's memory system for OpenCode, backed by the same files unless you
choose a separate OpenCode-only store.

OpenCode already reads `AGENTS.md` and a `CLAUDE.md` fallback. This plugin adds
the rest of Claude Code's memory model without replacing that native loader:

- `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md`, managed policy, and
  `AGENTS.md` fallback with Claude's scope order and labels
- `@path` imports (four hops, escaped spaces, `~`, code-span/fence aware)
- `.claude/rules/*.md`, including `paths:`-scoped rules loaded on demand
- auto memory at `~/.claude/projects/<project>/memory/` in shared mode, or at
  `~/.config/opencode/claude-memory/projects/<project>/memory/` in separate mode
- a **Memory source** setting to choose between Claude Code's shared memory and
  OpenCode's own separate memory
- `MEMORY.md` index (first 200 lines / 25 KB), one topic file per memory, and
  pinned memories
- the same frontmatter as Claude Code: `name`, `description`,
  `metadata.type`, `metadata.node_type`, `metadata.modified`,
  `metadata.originSessionId`
- a `memory` tool for `view`, `create`, `str_replace`, `insert`, `delete`,
  `rename`, `list`, and `search`
- `/memory` to browse, search, open files, and toggle auto memory
- `/remember <note>` and a leading `#` message to save a note
- `/claude-init` to generate or improve `CLAUDE.md` (OpenCode's built-in `/init`
  keeps its own AGENTS.md workflow)
- a **Settings → Memory** page with a memory source selector, master stop/start
  switch, auto-memory switch, project selector, pin/unpin, delete, and
  open-folder/index actions

In shared mode (the default), Claude Code and OpenCode use the same paths and
formats, so a memory saved in one is available in the other. In separate mode,
OpenCode uses its own `~/.config/opencode/claude-memory/` root and leaves Claude
Code's `~/.claude` memory, settings, and auto-memory toggle untouched.

## Install from OpenPlugins

Install the OpenPlugins Marketplace plugin in OpenCode Desktop:

```sh
opencode plugin add github:openplugins-io/opencode-marketplace
```

Then open **Settings → Marketplace** and install **Claude Memory** from the seeded `openplugins-io/marketplace` source. You can also install directly from GitHub or use the local plugin directory with the steps below.

## Install

Install directly from GitHub with OpenCode's plugin installer:

```sh
opencode plugin add github:openplugins-io/opencode-claude-memory
```

Or add the local plugin directory to the global `plugins` array in
`~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "plugins": [
    "/Users/you/Documents/Default Project/opencode-claude-memory"
  ]
}
```

OpenCode reloads configuration live. In this repo:

```sh
npm install
npm run check
```

`npm run check` runs the server typecheck, the GUI typecheck, and the unit tests.
The desktop UI is a Psychoscript GUI plugin in `gui/` for OpenCode Desktop 2.6+,
exported as `./gui-experimental` (`gui/plugin.toml`); there is no build step or
prebuilt `.cjs` bundle.

## Settings → Memory

OpenCode Desktop shows a **Memory** page under Settings. The page talks to the
server over the `claude-memory` RPC and stays usable while memory is stopped.

- **Memory system** is the master switch. When it is off, the plugin injects no
  memory context, does not register the `memory` tool, hides `/memory`,
  `/remember`, and `/claude-init`, ignores leading-`#` prompts, and stops
  provenance stamping. Memory files stay on disk and are untouched.
- **Memory source** selects **Claude Code (shared)** or **OpenCode (separate)**.
  Shared mode reads and writes Claude Code's `~/.claude` user instructions,
  rules, settings, and auto memory. Separate mode uses OpenCode's own
  `~/.config/opencode/claude-memory/` root instead, so Claude Code's memory is
  not read, written, or interrupted. Project `CLAUDE.md`/`.claude/rules` and
  managed policy remain shared project/policy instructions in both modes.
- **Auto memory** reads and writes `autoMemoryEnabled` in Claude's shared
  `~/.claude/settings.json` in shared mode (so the choice is the same in Claude
  Code), or in `~/.config/opencode/claude-memory/settings.json` in separate
  mode (independent of Claude Code).
- **Project** chooses the OpenCode project whose memory is managed. It defaults
  to the project of the last routed session and can be switched at any time.
- **Memories** lists the project's files with pin/unpin and delete controls,
  type and pinned badges, and a warning badge when `MEMORY.md` was truncated on
  load;
  **Open folder** reveals the memory directory and **Open index** opens
  `MEMORY.md` in the system's default app. Deletes ask for confirmation first.

### GUI plugin

The window half lives in `gui/` as plain CommonJS modules loaded from
`gui/plugin.toml` (id `claude-memory`, contract `1.22`, capabilities
`server-write` and `process`; `@opencode/plugin` 2.6.4). `gui/init.js` registers the Settings page and the
**Open Memory settings** command, and remembers the last routed session so the
project picker defaults to it. `gui/settings-page.js` owns RPC/event flow and
actions, `gui/view.js` builds the declarative `@opencode/ui` layout,
`gui/state.js` and `gui/last-session.js` hold pure project/selection/formatting
helpers, and `gui/rpc.js` unwraps RPC responses and builds the platform opener
command. `npm run typecheck:gui` checks these files against the
`@opencode/plugin/gui-experimental` types; no Solid/Vite build or prebuilt
bundle is used.

The master state is stored outside Claude's files at:

```text
~/.config/opencode/claude-memory.json
{"version":1,"enabled":true,"storage":"claude"}
```

No file means enabled and shared with Claude Code (`"storage":"claude"`).
`"storage"` is `"claude"` or `"own"`. An unreadable file or invalid field fails
closed (memory stays stopped). The RPC id is `claude-memory`; its methods are
`status`, `setEnabled`, `setAutoMemory`, `setStorage`, `delete`, and `pin`.

## How it loads

Instructions are assembled in this order:

1. organization policy (`/Library/Application Support/ClaudeCode/CLAUDE.md` on
   macOS)
2. user instructions (`~/.claude/CLAUDE.md` and `~/.claude/rules/` in shared
   mode; `~/.config/opencode/claude-memory/CLAUDE.md` and `rules/` in separate
   mode)
3. ancestor directories from the filesystem root to the working directory:
   `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md`
4. project `.claude/rules/` (unscoped at launch, `paths:`-scoped on file access)
5. auto memory's `MEMORY.md` index and pinned memories

Separate mode respects `XDG_CONFIG_HOME` for
`$XDG_CONFIG_HOME/opencode/claude-memory/` and ignores `CLAUDE_CONFIG_DIR`.
Project files and managed policy still load because they belong to the
repository/organization, not to Claude Code's user memory.

`AGENTS.md` is used only when no `CLAUDE.md` or `CLAUDE.local.md` exists in the
working directory or above it, matching Claude Code.

Files over 4 MiB are skipped. HTML comments outside code fences are stripped.
Imports are cycle-safe and stop after four hops. Project-level imports are
limited to the working tree and the active user root (`~/.claude` in shared
mode, `~/.config/opencode/claude-memory` in separate mode); other external
paths are skipped instead of silently reading arbitrary files (Claude Code asks
for approval in that case; a context hook has no approval surface).

## Auto memory

The default directory depends on the **Memory source** setting:

```text
shared:   ~/.claude/projects/<project-key>/memory/
separate: ~/.config/opencode/claude-memory/projects/<project-key>/memory/
```

`<project-key>` is the canonical project path with every non-alphanumeric
character replaced by `-`, e.g.
`-Users-danishhakim-Documents-Default-Project`.

In shared mode, settings are read from the same places as Claude Code:

- managed: `/Library/Application Support/ClaudeCode/managed-settings.json`
- local: `<project>/.claude/settings.local.json`
- project: `<project>/.claude/settings.json`
- user: `~/.claude/settings.json`

`autoMemoryDirectory` overrides the directory. `autoMemoryEnabled: false` or
`CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` disables auto memory. `CLAUDE_CONFIG_DIR`
moves the whole `~/.claude` tree.

In separate mode, only OpenCode's own
`~/.config/opencode/claude-memory/settings.json` is read for
`autoMemoryEnabled` and `autoMemoryDirectory`. Claude's settings, project
`.claude/settings*.json`, `CLAUDE_CONFIG_DIR`, and
`CLAUDE_CODE_DISABLE_AUTO_MEMORY` are ignored, so toggling OpenCode's auto
memory never changes Claude Code's.

Each memory is one markdown file:

```markdown
---
name: testing-policy
description: Integration tests use a real database, never mocks
metadata:
  type: feedback
  node_type: memory
  originSessionId: ses_...
  modified: 2026-12-05T00:00:00.000Z
---

Integration tests must hit a real database.

**Why:** a mocked migration passed while the production migration failed.
**How to apply:** when adding or changing a migration test, start the test
database instead of mocking the client.
```

The index is one line per memory and has no frontmatter:

```markdown
- [Testing policy](testing-policy.md) — Integration tests use a real database, never mocks
```

## Context budget

Memory is designed to stay small and outlive compaction:

- **Always loaded:** the auto-memory policy/type guide (~10 KB / ~2.5k tokens),
  `MEMORY.md` (first 200 lines or 25 KB), and up to four pinned memories (4 KB
  each). Worst case is about **50 KB / ~13k tokens**.
- **Loaded on demand:** topic files. They are not injected at session start. A
  `memory view` or a normal file read adds one as a tool result, which
  autocompaction may later summarize away; the file stays on disk and can be
  read again.
- **Not conversation history:** the block is added to the model's system
  context, not as a message. It survives compaction, and the plugin re-adds it
  on the next request. It does count toward the provider's input tokens, so
  autocompact sees it and it raises the post-compaction floor slightly.
- **Current project:** one 140-byte index line and no pinned memories, so the
  eager auto-memory block is about **10.2 KB / ~2.5k tokens**. The user
  `~/.claude/CLAUDE.md` is de-duplicated against OpenCode's native copy.

`CLAUDE.md`, `CLAUDE.local.md`, rules, and imports are the one eager part not
covered by the `MEMORY.md` limits. Keep them under about 200 lines each, as
Claude Code recommends. Files over 4 MiB are skipped.

## Commands

```text
/memory                       status, storage mode, file locations, and memories
/memory list                  same as status
/memory search <query>        search memory contents
/memory on|off|toggle         change autoMemoryEnabled in the active settings file
/memory stop                  turn the master memory system off
/memory open [user|project|local|auto|path]
/remember <note>              save a note through the model
# <note>                      same, via Claude's leading-# shortcut
/claude-init                  create or improve CLAUDE.md
```

OpenCode's own `/init` command is left in place because it manages `AGENTS.md`.

## Tool

The `memory` tool accepts Claude's memory-tool operations. Paths may be
`foo.md`, `/foo.md`, or `/memories/foo.md`; they are always confined to the
auto-memory directory.

```json
{ "command": "view", "path": "MEMORY.md" }
{ "command": "create", "path": "user-role.md", "file_text": "...", "type": "user" }
{ "command": "str_replace", "path": "user-role.md", "old_str": "a", "new_str": "b" }
{ "command": "insert", "path": "user-role.md", "insert_line": 8, "insert_text": "..." }
{ "command": "rename", "old_path": "user-role.md", "new_path": "user/profile.md" }
{ "command": "delete", "path": "user-role.md" }
{ "command": "list" }
{ "command": "search", "query": "pnpm" }
```

Writes are atomic. `metadata.modified` and `metadata.originSessionId` are
stamped automatically, and `MEMORY.md` is updated after a create, update, rename,
or delete. The plugin also stamps provenance when a memory file is written with
OpenCode's normal `write`/`edit` tools. A memory over 4 KB or an index over
200 lines/25 KB returns a warning instead of silently losing content.

## Differences from Claude Code

These are deliberate, because OpenCode is the host:

- OpenCode's native `AGENTS.md` loader is left in place. A directory that has
  both `AGENTS.md` and `CLAUDE.md` may contribute both; Claude Code's default
  would pick the CLAUDE file.
- Project `@path` imports outside the working tree and the active user root
  (`~/.claude`, or `~/.config/opencode/claude-memory` in separate mode) are
  refused. Claude Code shows an approval dialog; a context hook has no approval
  surface.
- `/claude-init` is used because OpenCode already owns `/init` for AGENTS.md.
- Separate memory mode is OpenCode-specific: it keeps user instructions, rules,
  settings, and auto memory in OpenCode's own config folder so Claude Code's
  `~/.claude` memory can stay independent.
- Team/cloud memory sync is not implemented.

## Design notes

- Multiple plugins can write memory; atomic writes and mtime-based reads mean the
  latest write wins.
- The plugin uses OpenCode's experimental `context` and `tool.execute.after`
  hooks. If the hook shape changes, the pure loaders and the `memory` tool keep
  working; only automatic injection is affected.
- Team/cloud memory sync is out of scope. This implements Claude Code's local
  memory, not Anthropic's organization memory service.

## Tests

```sh
npm run check
```

Covers path encoding, JSONC settings, frontmatter/provenance, glob rules,
instruction discovery and imports, lazy nested rules, auto-memory CRUD, index
limits, pinning, settings precedence, prompt assembly, de-duplication, the
plugin definition, and the GUI plugin's pure project-selection, formatting,
session-tracking, RPC-unwrapping, and index-opener helpers.
