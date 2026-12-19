import { readdir, readFile, stat } from "node:fs/promises"
import path from "node:path"
import { memoryConfigDir, isInside, type StorageMode } from "./paths"
import { managedClaudeMdPath } from "./settings"
import { matchesAnyGlob } from "./glob"
import { parseFrontmatter } from "./frontmatter"

export const MAX_INSTRUCTION_BYTES = 4 * 1024 * 1024
const MAX_IMPORT_DEPTH = 4

export type InstructionScope =
  | "managed"
  | "user"
  | "project"
  | "local"
  | "agents"
  | "import"
  | "rule"

export interface InstructionFile {
  path: string
  scope: InstructionScope
  label: string
  content: string
}

export interface RuleFile extends InstructionFile {
  paths: string[]
  base: string
}

export interface InstructionSet {
  files: InstructionFile[]
  rules: RuleFile[]
  skipped: string[]
}

export interface LazyInstructionSet {
  files: InstructionFile[]
  rules: RuleFile[]
}

const LABELS: Record<InstructionScope, string> = {
  managed: "organization-managed policy instructions",
  user: "user's private global instructions for all projects",
  project: "project instructions, checked into the codebase",
  local: "user's private project instructions, not checked in",
  agents: "project instructions, checked into the codebase",
  import: "imported instructions",
  rule: "project rule",
}

export function labelFor(scope: InstructionScope, importedFrom?: string): string {
  if (scope === "import" && importedFrom) return `imported from ${importedFrom}`
  return LABELS[scope]
}

/** Remove block HTML comments while preserving fenced code blocks. */
export function stripHtmlComments(text: string): string {
  const lines = text.split(/\r?\n/)
  const output: string[] = []
  let buffer: string[] = []
  let fence: string | undefined

  const flush = () => {
    if (buffer.length === 0) return
    const joined = buffer.join("\n").replace(/<!--[\s\S]*?-->/g, "")
    output.push(...joined.split("\n"))
    buffer = []
  }

  for (const line of lines) {
    const match = line.match(/^\s*(`{3,}|~{3,})/)
    if (match) {
      if (!fence) {
        flush()
        fence = match[1]!
      } else if (line.trimStart().startsWith(fence)) {
        fence = undefined
      }
      output.push(line)
      continue
    }

    if (fence) {
      output.push(line)
      continue
    }

    buffer.push(line)
  }
  flush()
  return output.join("\n")
}

/** Expand `@path` imports, skipping fenced blocks and inline code spans. */
export async function expandImports(
  content: string,
  fromFile: string,
  options: {
    home?: string
    maxDepth?: number
    trusted?: boolean
    allowedRoots?: string[]
  } = {},
): Promise<InstructionFile[]> {
  const out: InstructionFile[] = []
  const visited = new Set<string>([path.resolve(fromFile)])
  await collectImports(path.resolve(fromFile), content, 0, visited, out, options)
  return out
}

async function collectImports(
  fromFile: string,
  content: string,
  depth: number,
  visited: Set<string>,
  out: InstructionFile[],
  options: {
    home?: string
    maxDepth?: number
    trusted?: boolean
    allowedRoots?: string[]
  },
): Promise<void> {
  const maxDepth = options.maxDepth ?? MAX_IMPORT_DEPTH
  if (depth >= maxDepth) return

  for (const token of findImportTokens(content)) {
    const resolved = resolveImport(token, path.dirname(fromFile), options.home)
    if (!resolved) continue
    const absolute = path.resolve(resolved)
    if (visited.has(absolute)) continue
    if (
      !options.trusted &&
      options.allowedRoots &&
      !options.allowedRoots.some((root) => isInside(root, absolute))
    ) {
      // Claude asks before loading project imports that resolve outside the
      // working tree. We cannot prompt from the context hook, so refuse them;
      // imports under the project or ~/.claude remain available.
      continue
    }
    visited.add(absolute)

    const text = await readInstruction(absolute)
    if (text === undefined) continue

    out.push({
      path: absolute,
      scope: "import",
      label: labelFor("import", fromFile),
      content: text,
    })
    await collectImports(absolute, text, depth + 1, visited, out, options)
  }
}

export function findImportTokens(content: string): string[] {
  const tokens: string[] = []
  let inFence = false
  let fence = ""

  for (const line of content.split(/\r?\n/)) {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/)
    if (fenceMatch) {
      if (!inFence) {
        inFence = true
        fence = fenceMatch[1]!
      } else if (line.trimStart().startsWith(fence)) {
        inFence = false
      }
      continue
    }
    if (inFence) continue

    const masked = line.replace(/`[^`]*`/g, (span) => " ".repeat(span.length))
    const matcher = /(^|[\s(])@((?:\\.|[^\s])+)/g
    let match: RegExpExecArray | null
    while ((match = matcher.exec(masked)) !== null) {
      let token = match[2]!.replace(/\\ /g, " ").replace(/[.,;:!?]+$/, "")
      if (!token || token.startsWith('"') || token.startsWith("'")) continue
      if (token.startsWith("//")) continue
      tokens.push(token)
    }
  }

  return tokens
}

function resolveImport(token: string, base: string, home = process.env.HOME ?? ""): string | undefined {
  if (token.includes("\0")) return undefined
  if (token === "~") return home || undefined
  if (token.startsWith("~/") || token.startsWith("~\\")) {
    return home ? path.join(home, token.slice(2)) : undefined
  }
  if (path.isAbsolute(token)) return token
  if (/^[a-zA-Z]:[\\/]/.test(token)) return token
  if (token.startsWith("<") || token.includes("://")) return undefined
  return path.resolve(base, token)
}

async function readInstruction(pathname: string): Promise<string | undefined> {
  try {
    const info = await stat(pathname)
    if (!info.isFile() || info.size > MAX_INSTRUCTION_BYTES) return undefined
    const text = await readFile(pathname, "utf8")
    return stripHtmlComments(text)
  } catch {
    return undefined
  }
}

export async function loadInstructions(input: {
  directory: string
  projectRoot: string
  home?: string
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  storage?: StorageMode
}): Promise<InstructionSet> {
  const home = input.home ?? process.env.HOME ?? ""
  const env = input.env ?? process.env
  const platform = input.platform ?? process.platform
  const directory = path.resolve(input.directory)
  const projectRoot = path.resolve(input.projectRoot)
  const configDir = memoryConfigDir(input.storage, env, home)

  const files: InstructionFile[] = []
  const rules: RuleFile[] = []
  const skipped: string[] = []
  const seen = new Set<string>()

  const addFile = async (
    pathname: string,
    scope: InstructionScope,
    label = labelFor(scope),
  ) => {
    const absolute = path.resolve(pathname)
    if (seen.has(absolute)) return
    const content = await readInstruction(absolute)
    if (content === undefined) {
      if (await exists(absolute)) skipped.push(absolute)
      return
    }
    if (!content.trim()) {
      seen.add(absolute)
      return
    }
    seen.add(absolute)
    files.push({ path: absolute, scope, label, content })
    const imports = await expandImports(content, absolute, {
      home,
      trusted: scope === "user" || scope === "managed",
      allowedRoots: [projectRoot, directory, configDir],
    })
    for (const imported of imports) {
      if (seen.has(imported.path)) continue
      seen.add(imported.path)
      files.push(imported)
    }
  }

  // 1. Organization policy.
  await addFile(managedClaudeMdPath(platform), "managed")

  // 2. User instructions and unscoped/path-scoped user rules.
  await addFile(path.join(configDir, "CLAUDE.md"), "user")
  await collectRules(path.join(configDir, "rules"), directory, "rule", rules)

  // 3. Ancestor project instructions, root to working directory.
  const ancestors = ancestorsOf(directory)
  let claudeFound = false
  for (const dir of ancestors) {
    for (const candidate of [
      path.join(dir, "CLAUDE.md"),
      path.join(dir, ".claude", "CLAUDE.md"),
      path.join(dir, "CLAUDE.local.md"),
      path.join(dir, ".claude", "CLAUDE.local.md"),
    ]) {
      if (await exists(candidate)) claudeFound = true
      const scope: InstructionScope = candidate.includes("CLAUDE.local.md") ? "local" : "project"
      await addFile(candidate, scope)
    }
  }

  // 4. CLAUDE.md fallback to AGENTS.md, only when no CLAUDE file was found.
  if (!claudeFound) {
    for (const dir of ancestors) {
      await addFile(path.join(dir, "AGENTS.md"), "agents")
      await addFile(path.join(dir, ".claude", "AGENTS.md"), "agents")
    }
  }

  // 5. Project rules. Claude loads these at launch, scoped rules on demand.
  await collectRules(path.join(projectRoot, ".claude", "rules"), projectRoot, "rule", rules)
  if (path.resolve(directory) !== path.resolve(projectRoot)) {
    await collectRules(path.join(directory, ".claude", "rules"), directory, "rule", rules)
  }

  return { files, rules: dedupeRules(rules), skipped }
}

export async function loadLazyInstructions(input: {
  directory: string
  projectRoot: string
  home?: string
  env?: NodeJS.ProcessEnv
  accessedFiles: Iterable<string>
  storage?: StorageMode
}): Promise<LazyInstructionSet> {
  const home = input.home ?? process.env.HOME ?? ""
  const env = input.env ?? process.env
  const directory = path.resolve(input.directory)
  const projectRoot = path.resolve(input.projectRoot)
  const configDir = memoryConfigDir(input.storage, env, home)

  const files: InstructionFile[] = []
  const rules: RuleFile[] = []
  const seen = new Set<string>()

  for (const accessed of input.accessedFiles) {
    const absolute = path.resolve(accessed)
    if (!isInside(projectRoot, absolute) && !isInside(directory, absolute)) continue

    const fileDir = path.dirname(absolute)
    const boundary = isInside(projectRoot, absolute) ? projectRoot : directory

    // Nearest directory first, walking up to the project root.
    for (const dir of ancestorsFrom(fileDir, boundary)) {
      for (const candidate of [
        path.join(dir, "CLAUDE.local.md"),
        path.join(dir, ".claude", "CLAUDE.local.md"),
        path.join(dir, ".claude", "CLAUDE.md"),
        path.join(dir, "CLAUDE.md"),
      ]) {
        if (seen.has(candidate)) continue
        const content = await readInstruction(candidate)
        if (content === undefined || !content.trim()) continue
        seen.add(candidate)
        files.push({
          path: candidate,
          scope: candidate.includes("CLAUDE.local.md") ? "local" : "project",
          label: labelFor(candidate.includes("CLAUDE.local.md") ? "local" : "project"),
          content,
        })
        const imports = await expandImports(content, candidate, {
          home,
          allowedRoots: [projectRoot, directory, configDir],
        })
        for (const imported of imports) {
          if (seen.has(imported.path)) continue
          seen.add(imported.path)
          files.push(imported)
        }
      }

      await collectRules(
        path.join(dir, ".claude", "rules"),
        dir,
        "rule",
        rules,
        {
          candidates: [
            path.relative(dir, absolute).replaceAll("\\", "/"),
            path.relative(projectRoot, absolute).replaceAll("\\", "/"),
            path.relative(directory, absolute).replaceAll("\\", "/"),
            `/${path.relative(dir, absolute).replaceAll("\\", "/")}`,
          ],
        },
      )
    }
  }

  // Path-scoped user rules apply when a matching file is touched. Their base
  // is the session's working directory.
  const candidates: string[] = []
  for (const accessed of input.accessedFiles) {
    const absolute = path.resolve(accessed)
    candidates.push(path.relative(directory, absolute).replaceAll("\\", "/"))
    candidates.push(path.relative(projectRoot, absolute).replaceAll("\\", "/"))
  }
  await collectMatchedRules(path.join(configDir, "rules"), directory, "rule", rules, candidates)

  return { files: dedupeFiles(files), rules: dedupeRules(rules) }
}

async function collectRules(
  root: string,
  base: string,
  scope: InstructionScope,
  out: RuleFile[],
  match?: { candidates: string[] },
): Promise<void> {
  const ruleFiles = await walkMarkdown(root)
  for (const file of ruleFiles) {
    const content = await readInstruction(file)
    if (content === undefined) continue
    const parsed = parseFrontmatter(content)
    const paths = readRulePaths(parsed.attributes.paths)
    const body = parsed.hasFrontmatter ? parsed.body : content
    if (!body.trim()) continue

    if (match && paths.length > 0) {
      if (!matchesAnyGlobAny(match.candidates, paths)) continue
    }

    out.push({
      path: file,
      scope,
      label: labelFor(scope),
      content: body,
      paths,
      base,
    })
  }
}

async function collectMatchedRules(
  root: string,
  base: string,
  scope: InstructionScope,
  out: RuleFile[],
  candidates: string[],
): Promise<void> {
  for (const file of await walkMarkdown(root)) {
    const content = await readInstruction(file)
    if (content === undefined) continue
    const parsed = parseFrontmatter(content)
    const paths = readRulePaths(parsed.attributes.paths)
    if (paths.length === 0) continue
    if (!matchesAnyGlobAny(candidates.filter(Boolean), paths)) continue
    out.push({
      path: file,
      scope,
      label: labelFor(scope),
      content: parsed.body,
      paths,
      base,
    })
  }
}

function readRulePaths(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
  }
  if (typeof value === "string") {
    return value
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean)
  }
  return []
}

function matchesAnyGlobAny(candidates: string[], patterns: string[]): boolean {
  return candidates.some((candidate) => matchesAnyGlob(candidate, patterns))
}

export async function walkMarkdown(root: string): Promise<string[]> {
  const out: string[] = []
  async function visit(dir: string): Promise<void> {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === ".git") continue
        await visit(full)
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        out.push(full)
      }
    }
  }
  await visit(root)
  return out
}

export function ancestorsOf(directory: string): string[] {
  const found: string[] = []
  let current = path.resolve(directory)
  while (true) {
    found.push(current)
    const parent = path.dirname(current)
    if (parent === current) break
    current = parent
  }
  return found.reverse()
}

export function ancestorsFrom(start: string, stop: string): string[] {
  const found: string[] = []
  let current = path.resolve(start)
  const boundary = path.resolve(stop)
  while (true) {
    found.push(current)
    if (current === boundary) break
    const parent = path.dirname(current)
    if (parent === current || !isInside(boundary, parent)) break
    current = parent
  }
  return found
}

async function exists(pathname: string): Promise<boolean> {
  try {
    await stat(pathname)
    return true
  } catch {
    return false
  }
}

function dedupeFiles(files: InstructionFile[]): InstructionFile[] {
  const seen = new Set<string>()
  return files.filter((file) => {
    if (seen.has(file.path)) return false
    seen.add(file.path)
    return true
  })
}

function dedupeRules(rules: RuleFile[]): RuleFile[] {
  const seen = new Set<string>()
  return rules.filter((rule) => {
    const key = `${rule.path}\0${rule.paths.join(",")}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
