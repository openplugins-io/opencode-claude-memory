import { access, mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import {
  ensureMemoryContent,
  indexLine,
  memoryMeta,
  parseFrontmatter,
  removeIndexLine,
  stampModified,
  titleFromSlug,
  upsertIndexLine,
  type MemoryType,
} from "./frontmatter"
import { isInside } from "./paths"

export const INDEX_MAX_LINES = 200
export const INDEX_MAX_BYTES = 25_000
export const MEMORY_MAX_BYTES = 4 * 1024
export const PINNED_LIMIT = 4

export interface IndexSnapshot {
  content: string
  lineCount: number
  byteCount: number
  truncated: boolean
  warning?: string
}

export interface MemoryEntry {
  path: string
  relativePath: string
  name: string
  description: string
  type?: MemoryType
  pinned: boolean
  modified?: string
  size: number
  mtime: number
}

export interface WriteResult {
  path: string
  relativePath: string
  warnings: string[]
}

export class AutoMemoryStore {
  readonly dir: string
  readonly indexPath: string
  private readonly sessionID?: string
  private readonly now: () => Date

  constructor(input: { dir: string; sessionID?: string; now?: () => Date }) {
    this.dir = path.resolve(input.dir)
    this.indexPath = path.join(this.dir, "MEMORY.md")
    this.sessionID = input.sessionID
    this.now = input.now ?? (() => new Date())
  }

  async ensureDir(): Promise<void> {
    await mkdir(this.dir, { recursive: true })
  }

  async exists(pathname = this.dir): Promise<boolean> {
    try {
      await access(pathname)
      return true
    } catch {
      return false
    }
  }

  resolvePath(input: string): string {
    let value = input.trim()
    if (!value || value === "/" || value === "/memories" || value === "memories") {
      return this.dir
    }
    value = value.replace(/^\/?memories\//, "/")
    if (value.startsWith("/")) value = value.slice(1)
    if (!value) return this.dir
    if (value.includes("\0") || value.includes("\\")) {
      throw new Error("memory paths cannot contain null bytes or backslashes")
    }
    const segments = value.split("/")
    if (segments.some((segment) => segment === ".." || segment === "." || segment === "")) {
      throw new Error("memory paths must stay inside the memory directory")
    }
    const resolved = path.resolve(this.dir, value)
    if (!isInside(this.dir, resolved) || resolved === this.dir) {
      throw new Error("memory paths must stay inside the memory directory")
    }
    return resolved
  }

  relativePath(absolute: string): string {
    return path.relative(this.dir, absolute).replaceAll("\\", "/")
  }

  async readIndex(): Promise<IndexSnapshot> {
    let raw = ""
    try {
      raw = await readFile(this.indexPath, "utf8")
    } catch {
      return { content: "", lineCount: 0, byteCount: 0, truncated: false }
    }

    const trimmed = raw.trim()
    if (!trimmed) return { content: "", lineCount: 0, byteCount: 0, truncated: false }

    const allLines = trimmed.split(/\r?\n/)
    const lineCount = allLines.length
    const byteCount = Buffer.byteLength(trimmed, "utf8")
    let content = allLines.slice(0, INDEX_MAX_LINES).join("\n")
    const lineTruncated = lineCount > INDEX_MAX_LINES
    let byteTruncated = false

    if (Buffer.byteLength(content, "utf8") > INDEX_MAX_BYTES) {
      byteTruncated = true
      const slice = Buffer.from(content, "utf8").subarray(0, INDEX_MAX_BYTES).toString("utf8")
      const newline = slice.lastIndexOf("\n")
      content = newline > 0 ? slice.slice(0, newline) : slice
    }

    const truncated = lineTruncated || byteTruncated
    if (!truncated) return { content, lineCount, byteCount, truncated }

    const detail = lineTruncated
      ? `${lineCount} lines (limit: ${INDEX_MAX_LINES})`
      : `${formatBytes(byteCount)} (limit: ${formatBytes(INDEX_MAX_BYTES)})`
    return {
      content,
      lineCount,
      byteCount,
      truncated,
      warning: `MEMORY.md is ${detail}. Only part of it was loaded. Keep index entries to one line under ~200 chars; move detail into topic files.`,
    }
  }

  async read(pathname: string, range?: readonly [number, number]): Promise<string> {
    const absolute = this.resolvePath(pathname)
    const info = await stat(absolute)
    if (info.isDirectory()) return this.listText(absolute)
    const text = await readFile(absolute, "utf8")
    if (!range) return text
    const [start, end] = range
    const lines = text.split(/\r?\n/)
    const from = Math.max(1, start)
    const to = Math.min(lines.length, end)
    if (from > to) throw new Error(`invalid view range ${start}-${end}`)
    return lines.slice(from - 1, to).join("\n")
  }

  async list(): Promise<MemoryEntry[]> {
    const entries: MemoryEntry[] = []
    const visit = async (dir: string) => {
      let directory
      try {
        directory = await readdir(dir, { withFileTypes: true })
      } catch {
        return
      }
      directory.sort((a, b) => a.name.localeCompare(b.name))
      for (const entry of directory) {
        if (entry.name.startsWith(".") || entry.name === "_archive") continue
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          await visit(full)
          continue
        }
        if (!entry.isFile() || !entry.name.endsWith(".md") || entry.name === "MEMORY.md") continue
        const info = await stat(full)
        const text = await readFile(full, "utf8")
        const meta = memoryMeta(text, path.basename(entry.name, ".md"))
        entries.push({
          path: full,
          relativePath: this.relativePath(full),
          name: meta.name,
          description: meta.description,
          ...(meta.type ? { type: meta.type } : {}),
          pinned: meta.pinned,
          ...(meta.modified ? { modified: meta.modified } : {}),
          size: info.size,
          mtime: info.mtimeMs,
        })
      }
    }
    await visit(this.dir)
    return entries.sort((a, b) => a.relativePath.localeCompare(b.relativePath))
  }

  async listText(absolute = this.dir): Promise<string> {
    const entries = await this.list()
    if (entries.length === 0) return `No memories in ${this.dir}`
    return entries
      .map(
        (entry) =>
          `- ${entry.relativePath}${entry.type ? ` (${entry.type})` : ""} — ${entry.description || entry.name}`,
      )
      .join("\n")
  }

  async create(input: {
    path: string
    fileText: string
    name?: string
    description?: string
    type?: MemoryType
    pinned?: boolean
    overwrite?: boolean
  }): Promise<WriteResult> {
    await this.ensureDir()
    const absolute = this.resolvePath(input.path)
    if (absolute === this.indexPath) {
      const { warnings } = await this.setIndex(input.fileText)
      return { path: absolute, relativePath: "MEMORY.md", warnings }
    }
    this.assertWritable(absolute)
    if (!input.overwrite && (await this.exists(absolute))) {
      throw new Error(`${this.relativePath(absolute)} already exists; use str_replace or rename`)
    }
    const relative = this.relativePath(absolute)
    const body = ensureMemoryContent({
      fileText: input.fileText,
      name: input.name ?? path.basename(relative, ".md"),
      description: input.description,
      type: input.type,
      pinned: input.pinned,
      sessionID: this.sessionID,
      now: this.now(),
      fallbackName: path.basename(relative, ".md"),
    })
    await this.atomicWrite(absolute, body)
    const warnings = this.fileWarnings(body)
    await this.touchIndex(relative, body)
    warnings.push(...(await this.indexWarnings()))
    return { path: absolute, relativePath: relative, warnings }
  }

  async save(input: {
    path: string
    fileText: string
    name?: string
    description?: string
    type?: MemoryType
    pinned?: boolean
  }): Promise<WriteResult> {
    return this.create({ ...input, overwrite: true })
  }

  async setPinned(pathname: string, pinned: boolean): Promise<WriteResult> {
    const absolute = this.resolvePath(pathname)
    this.assertWritable(absolute)
    const content = await readFile(absolute, "utf8")
    if (!parseFrontmatter(content).hasFrontmatter) {
      throw new Error(`${this.relativePath(absolute)} has no frontmatter to update`)
    }
    const stamped = ensureMemoryContent({
      fileText: content,
      pinned,
      sessionID: this.sessionID,
      fallbackName: path.basename(absolute, ".md"),
      now: this.now(),
    })
    await this.atomicWrite(absolute, stamped)
    const relative = this.relativePath(absolute)
    await this.touchIndex(relative, stamped)
    const warnings = this.fileWarnings(stamped)
    warnings.push(...(await this.indexWarnings()))
    return { path: absolute, relativePath: relative, warnings }
  }

  async strReplace(input: {
    path: string
    oldStr: string
    newStr: string
  }): Promise<WriteResult & { replacements: number }> {
    const absolute = this.resolvePath(input.path)
    this.assertWritable(absolute)
    const original = await readFile(absolute, "utf8")
    const isIndex = absolute === this.indexPath
    const parsed = parseFrontmatter(original)
    if (!isIndex && !parsed.hasFrontmatter) {
      throw new Error(`${this.relativePath(absolute)} has no frontmatter to update`)
    }
    const occurrences = countOccurrences(original, input.oldStr)
    if (occurrences === 0) throw new Error("old_str was not found in the memory file")
    const replaced = original.split(input.oldStr).join(input.newStr)
    const stamped = isIndex ? replaced : stampModified(replaced, this.now())
    await this.atomicWrite(absolute, stamped)
    const relative = this.relativePath(absolute)
    if (!isIndex) await this.touchIndex(relative, stamped)
    const warnings = isIndex ? [] : this.fileWarnings(stamped)
    warnings.push(...(await this.indexWarnings()))
    return {
      path: absolute,
      relativePath: relative,
      warnings,
      replacements: occurrences,
    }
  }

  async insert(input: {
    path: string
    line: number
    text: string
  }): Promise<WriteResult> {
    const absolute = this.resolvePath(input.path)
    this.assertWritable(absolute)
    const original = await readFile(absolute, "utf8")
    const isIndex = absolute === this.indexPath
    if (!isIndex && !parseFrontmatter(original).hasFrontmatter) {
      throw new Error(`${this.relativePath(absolute)} has no frontmatter to update`)
    }
    const lines = original.split(/\r?\n/)
    if (!Number.isInteger(input.line) || input.line < 1 || input.line > lines.length + 1) {
      throw new Error(`insert_line must be between 1 and ${lines.length + 1}`)
    }
    lines.splice(input.line - 1, 0, input.text)
    const stamped = isIndex ? lines.join("\n") : stampModified(lines.join("\n"), this.now())
    await this.atomicWrite(absolute, stamped)
    const relative = this.relativePath(absolute)
    if (!isIndex) await this.touchIndex(relative, stamped)
    const warnings = isIndex ? [] : this.fileWarnings(stamped)
    warnings.push(...(await this.indexWarnings()))
    return { path: absolute, relativePath: relative, warnings }
  }

  async delete(pathname: string): Promise<{ relativePath: string }> {
    const absolute = this.resolvePath(pathname)
    if (absolute === this.indexPath) {
      await unlink(absolute).catch(() => undefined)
      return { relativePath: "MEMORY.md" }
    }
    this.assertWritable(absolute)
    const relative = this.relativePath(absolute)
    await unlink(absolute)
    await this.removeIndex(relative)
    return { relativePath: relative }
  }

  async rename(input: { oldPath: string; newPath: string }): Promise<WriteResult> {
    const from = this.resolvePath(input.oldPath)
    const to = this.resolvePath(input.newPath)
    this.assertWritable(to)
    if (await this.exists(to)) throw new Error(`${this.relativePath(to)} already exists`)
    const text = await readFile(from, "utf8")
    const stamped = stampModified(text, this.now())
    await this.atomicWrite(to, stamped)
    await unlink(from)
    const oldRelative = this.relativePath(from)
    const newRelative = this.relativePath(to)
    await this.removeIndex(oldRelative)
    await this.touchIndex(newRelative, stamped)
    return {
      path: to,
      relativePath: newRelative,
      warnings: this.fileWarnings(stamped),
    }
  }

  async search(query: string): Promise<string> {
    const needle = query.trim().toLowerCase()
    if (!needle) return "No query provided"
    const results: string[] = []
    for (const entry of await this.list()) {
      const text = await readFile(entry.path, "utf8")
      const haystack = text.toLowerCase()
      const at = haystack.indexOf(needle)
      if (at < 0) continue
      const snippet = text
        .slice(Math.max(0, at - 120), Math.min(text.length, at + needle.length + 180))
        .replace(/\s+/g, " ")
        .trim()
      results.push(`- ${entry.relativePath} — …${snippet}…`)
    }
    return results.length > 0 ? results.join("\n") : `No memories match "${query}"`
  }

  async setIndex(text: string): Promise<{ warnings: string[] }> {
    await this.ensureDir()
    await this.atomicWrite(this.indexPath, text.endsWith("\n") ? text : `${text}\n`)
    return { warnings: await this.indexWarnings() }
  }

  async pinned(limit = PINNED_LIMIT): Promise<Array<{ path: string; content: string }>> {
    const out: Array<{ path: string; content: string }> = []
    for (const entry of await this.list()) {
      if (!entry.pinned) continue
      out.push({ path: entry.relativePath, content: await readFile(entry.path, "utf8") })
      if (out.length >= limit) break
    }
    return out
  }

  async stats(): Promise<{ files: number; bytes: number; index: IndexSnapshot }> {
    const entries = await this.list()
    return {
      files: entries.length,
      bytes: entries.reduce((sum, entry) => sum + entry.size, 0),
      index: await this.readIndex(),
    }
  }

  private assertWritable(absolute: string): void {
    if (absolute === this.dir || absolute === this.indexPath) return
    if (!absolute.endsWith(".md")) throw new Error("memory files must end in .md")
    if (!isInside(this.dir, absolute)) throw new Error("memory path escapes the memory directory")
  }

  private async touchIndex(relative: string, content: string): Promise<void> {
    if (relative === "MEMORY.md") return
    const meta = memoryMeta(content, path.basename(relative, ".md"))
    const title = titleFromSlug(meta.name)
    const description = meta.description || firstBodyLine(parseFrontmatter(content).body)
    const line = indexLine(relative, title, description)
    const current = await this.readIndex()
    const next = upsertIndexLine(current.content, relative, line)
    await this.atomicWrite(this.indexPath, next)
  }

  private async removeIndex(relative: string): Promise<void> {
    const current = await this.readIndex()
    if (!current.content) return
    await this.atomicWrite(this.indexPath, removeIndexLine(current.content, relative))
  }

  private fileWarnings(content: string): string[] {
    const bytes = Buffer.byteLength(content, "utf8")
    if (bytes <= MEMORY_MAX_BYTES) return []
    return [
      `This memory is ${formatBytes(bytes)}; Claude recall shows the first ${formatBytes(MEMORY_MAX_BYTES)}. Keep one topic per file and split or summarize it.`,
    ]
  }

  private async indexWarnings(): Promise<string[]> {
    const index = await this.readIndex()
    return index.warning ? [index.warning] : []
  }

  private async atomicWrite(absolute: string, content: string): Promise<void> {
    await mkdir(path.dirname(absolute), { recursive: true })
    const temporary = `${absolute}.${process.pid}.${Date.now()}.tmp`
    await writeFile(temporary, content, "utf8")
    await rename(temporary, absolute)
  }
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0
  let count = 0
  let index = 0
  while ((index = haystack.indexOf(needle, index)) >= 0) {
    count++
    index += needle.length
  }
  return count
}

function firstBodyLine(body: string): string {
  return (
    body
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line && !line.startsWith("#")) ?? ""
  )
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
