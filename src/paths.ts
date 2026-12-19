import { homedir } from "node:os"
import path from "node:path"

/** Expand a leading `~` using the supplied home directory. */
export function expandHome(value: string, home = homedir()): string {
  if (value === "~") return home
  if (value.startsWith("~/") || value.startsWith("~\\")) return path.join(home, value.slice(2))
  return value
}

/** The user's OpenCode config root (`$XDG_CONFIG_HOME` or `~/.config`). */
export function configHome(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  const configured = env.XDG_CONFIG_HOME?.trim()
  return configured ? path.resolve(expandHome(configured, home)) : path.join(home, ".config")
}

/** Claude Code's config root. `CLAUDE_CONFIG_DIR` replaces `~/.claude`. */
export function claudeConfigDir(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  const configured = env.CLAUDE_CONFIG_DIR?.trim()
  return configured ? path.resolve(expandHome(configured, home)) : path.join(home, ".claude")
}

export type StorageMode = "claude" | "own"

/** The isolated memory root OpenCode owns when not sharing Claude's memory. */
export function ownMemoryRoot(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return path.join(configHome(env, home), "opencode", "claude-memory")
}

/**
 * The user-level root for the chosen storage mode: `CLAUDE.md`, `rules/`,
 * `settings.json` and `projects/<key>/memory`. Claude mode keeps sharing
 * `~/.claude`; own mode keeps everything under OpenCode's own config folder.
 */
export function memoryConfigDir(
  storage: StorageMode = "claude",
  env: NodeJS.ProcessEnv = process.env,
  home = homedir(),
): string {
  return storage === "own" ? ownMemoryRoot(env, home) : claudeConfigDir(env, home)
}

/**
 * Claude Code stores projects under a directory key made from the canonical
 * project path. Every character that is not a letter, digit, underscore or
 * hyphen becomes a hyphen, so `/Users/me/My Project` becomes
 * `-Users-me-My-Project`.
 */
export function encodeProjectKey(projectRoot: string): string {
  return projectRoot.replace(/[^a-zA-Z0-9_-]/g, "-")
}

export function defaultAutoMemoryDir(input: {
  projectRoot: string
  home?: string
  env?: NodeJS.ProcessEnv
  storage?: StorageMode
}): string {
  const home = input.home ?? homedir()
  const env = input.env ?? process.env
  return path.join(
    memoryConfigDir(input.storage, env, home),
    "projects",
    encodeProjectKey(input.projectRoot),
    "memory",
  )
}

/** True when `child` is `parent` or is inside it. Both paths must be absolute. */
export function isInside(parent: string, child: string): boolean {
  const relative = path.relative(path.resolve(parent), path.resolve(child))
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))
}

/** Resolve a possibly-relative user path against a base directory. */
export function resolveFrom(base: string, value: string, home = homedir()): string {
  const expanded = expandHome(value, home)
  return path.isAbsolute(expanded) ? path.normalize(expanded) : path.resolve(base, expanded)
}

/** A stable, display-friendly path (no trailing slash). */
export function displayPath(value: string): string {
  return path.normalize(value).replace(/[/\\]+$/, "") || path.sep
}
