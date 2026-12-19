# Claude-compatible memory for OpenCode

## Intent

Give OpenCode the same persistent memory model as Claude Code, using the same
files that Claude Code already reads and writes. A user can move between the two
tools and keep one memory.

Success means:

- `CLAUDE.md`, `CLAUDE.local.md`, `.claude/rules/`, managed policy, imports, and
  `AGENTS.md` fallback load with Claude's scope order and labels.
- Auto memory lives at `~/.claude/projects/<project>/memory/`, with a `MEMORY.md`
  index, one markdown file per memory, Claude's frontmatter, 200-line/25 KB index
  limit, 4 KB per-memory guidance, and `modified`/`originSessionId` provenance.
- The model can save, read, update, rename, and delete memories through a
  `memory` tool.
- `/memory` lists/opens files and toggles auto memory using `autoMemoryEnabled`
  in `~/.claude/settings.json`; `/remember` and a leading `#` save a note;
  `/claude-init` creates CLAUDE.md without taking over OpenCode's `/init`.
- Worktree/subdirectory file access loads nested `CLAUDE.local.md`, nested rules,
  and path-scoped rules.
- Nothing breaks when OpenCode already loaded the same `CLAUDE.md` or `AGENTS.md`
  through its native instruction loader.

## Approaches considered

1. **Configuration only.** Add `instructions` globs to `opencode.jsonc`. Simple,
   but cannot do imports, `CLAUDE.local.md`, rules, auto memory, `/memory`, or
   provenance. Rejected.
2. **Plugin that complements OpenCode's native instruction loader.** OpenCode
   already loads `AGENTS.md` and a `CLAUDE.md` fallback. The plugin adds only what
   is missing, and de-duplicates by content. Chosen.
3. **Plugin that replaces native instruction loading.** Would require disabling
   OpenCode behavior globally and reimplementing AGENTS discovery, skill
   interaction, and live instruction updates. Too invasive for the benefit.

## Design

- A server plugin registers one `context` hook, one `tool.execute.after` hook,
  one `prompt` hook, a `memory` tool, and `/memory`, `/remember`, and
  `/claude-init` commands.
- Instruction discovery follows Claude Code:
  managed policy, user `CLAUDE.md` and `~/.claude/rules/`, ancestor directories
  root-to-cwd (`CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md`), project
  `.claude/rules/`, then `AGENTS.md` only when no CLAUDE file exists.
- `@path` imports expand to four hops, skip code spans/fences, support escaped
  spaces and `~`, and are cycle-safe. Project imports outside the working tree
  and `~/.claude` are refused because the context hook has no approval dialog.
- Instruction files over 4 MiB are skipped. HTML comments outside code fences
  are stripped.
- Auto memory resolves like Claude: `CLAUDE_CONFIG_DIR` or `~/.claude`, project
  key is the canonical project path with non-alphanumerics replaced by `-`,
  `autoMemoryDirectory` overrides it, and `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`
  or `autoMemoryEnabled: false` disables it.
- `MEMORY.md` loads the first 200 lines or 25 KB, with Claude's truncation
  warning. Pinned memories (`metadata.pinned: true`, up to four) load in full.
- Memory writes stamp `metadata.modified` and `metadata.originSessionId`, keep
  `metadata.node_type: memory`, and update the index entry.
- The tool accepts Claude's memory-tool operations (`view`, `create`,
  `str_replace`, `insert`, `delete`, `rename`) plus `list` and `search`.
- The context block reuses Claude's labels (`project instructions, checked into
  the codebase`, `user's private project instructions, not checked in`,
  `user's auto-memory, persists across conversations`, and so on).
- Native duplicates are removed by checking whether the assembled system text
  already contains a file's content.

## Non-goals

- Claude's cloud "team memory" service and org sync.
- A TUI-specific memory browser. `/memory` uses a synthetic message and opens
  files with the OS.
- Replacing OpenCode's native `AGENTS.md` handling.

## Risks

- OpenCode's system-prompt hook API is experimental. The plugin degrades to no
  injection if the hook shape changes; tests cover the pure builders.
- Multiple plugins can write memory. File writes are atomic (temp + rename) and
  reads re-check mtime, so the latest write wins.
- Auto memory is local and project-scoped, matching Claude Code.
