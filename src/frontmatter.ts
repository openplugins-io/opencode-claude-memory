import { parse as parseYaml, stringify as stringifyYaml } from "yaml"

export type MemoryType = "user" | "feedback" | "project" | "reference"

export interface ParsedFrontmatter {
  attributes: Record<string, unknown>
  body: string
  hasFrontmatter: boolean
}

export interface MemoryMeta {
  name: string
  description: string
  type?: MemoryType
  pinned: boolean
  modified?: string
}

const MEMORY_TYPES: ReadonlySet<string> = new Set(["user", "feedback", "project", "reference"])

export function parseFrontmatter(text: string): ParsedFrontmatter {
  if (!text.startsWith("---")) {
    return { attributes: {}, body: text, hasFrontmatter: false }
  }

  const firstLineEnd = text.indexOf("\n")
  if (firstLineEnd < 0) {
    return { attributes: {}, body: text, hasFrontmatter: false }
  }
  const firstLine = text.slice(0, firstLineEnd).trim()
  if (firstLine !== "---") {
    return { attributes: {}, body: text, hasFrontmatter: false }
  }

  const close = text.indexOf("\n---", firstLineEnd)
  if (close < 0) {
    return { attributes: {}, body: text, hasFrontmatter: false }
  }

  const yamlText = text.slice(firstLineEnd + 1, close)
  let attributes: Record<string, unknown> = {}
  try {
    const parsed = parseYaml(yamlText)
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      attributes = parsed as Record<string, unknown>
    }
  } catch {
    return { attributes: {}, body: text, hasFrontmatter: false }
  }

  let body = text.slice(close + 4)
  body = body.replace(/^\r?\n+/, "")
  return { attributes, body, hasFrontmatter: true }
}

export function stringifyFrontmatter(
  attributes: Record<string, unknown>,
  body: string,
): string {
  const yamlText = stringifyYaml(attributes, { indent: 2, lineWidth: 0 }).trimEnd()
  return `---\n${yamlText}\n---\n\n${body.replace(/^\r?\n+/, "")}`
}

export function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
  return slug || "memory"
}

export function titleFromSlug(value: string): string {
  return value
    .split("-")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
}

export function memoryMeta(text: string, fallbackName = "memory"): MemoryMeta {
  const parsed = parseFrontmatter(text)
  const metadata = asRecord(parsed.attributes.metadata)
  const rawType = metadata.type ?? parsed.attributes.type
  const type =
    typeof rawType === "string" && MEMORY_TYPES.has(rawType) ? (rawType as MemoryType) : undefined
  return {
    name:
      typeof parsed.attributes.name === "string" && parsed.attributes.name.trim()
        ? parsed.attributes.name.trim()
        : fallbackName,
    description:
      typeof parsed.attributes.description === "string"
        ? parsed.attributes.description.trim()
        : "",
    ...(type ? { type } : {}),
    pinned: metadata.pinned === true,
    ...(typeof metadata.modified === "string" ? { modified: metadata.modified } : {}),
  }
}

export interface EnsureMemoryInput {
  fileText: string
  name?: string
  description?: string
  type?: MemoryType
  pinned?: boolean
  sessionID?: string
  now?: Date
  fallbackName?: string
}

/**
 * Normalize a memory document to Claude Code's frontmatter shape and stamp
 * provenance. Existing YAML is preserved, including unknown fields.
 */
export function ensureMemoryContent(input: EnsureMemoryInput): string {
  const now = (input.now ?? new Date()).toISOString()
  const parsed = parseFrontmatter(input.fileText)
  const fallbackName = input.fallbackName ?? "memory"

  const attributes: Record<string, unknown> = { ...parsed.attributes }
  const metadata: Record<string, unknown> = { ...asRecord(attributes.metadata) }

  const name =
    input.name?.trim() ||
    (typeof attributes.name === "string" && attributes.name.trim()) ||
    fallbackName
  attributes.name = slugify(name)

  if (input.description !== undefined) {
    const description = input.description.trim().replace(/\s+/g, " ")
    if (description) attributes.description = description
  } else if (typeof attributes.description !== "string") {
    attributes.description = titleFromSlug(slugify(name))
  }

  if (input.type) metadata.type = input.type
  if (input.pinned !== undefined) metadata.pinned = input.pinned
  metadata.node_type = "memory"
  if (!metadata.originSessionId && input.sessionID) {
    metadata.originSessionId = input.sessionID
  }
  metadata.modified = now

  attributes.metadata = metadata
  return stringifyFrontmatter(attributes, parsed.body)
}

/** Update only `metadata.modified` for an existing memory document. */
export function stampModified(text: string, now = new Date()): string {
  const parsed = parseFrontmatter(text)
  if (!parsed.hasFrontmatter) return text

  const firstLineEnd = text.indexOf("\n")
  const close = text.indexOf("\n---", firstLineEnd)
  if (close < 0) return text

  const head = text.slice(0, close).split("\n")
  const tail = text.slice(close)
  const iso = now.toISOString()
  const metadataIndex = head.findIndex((line) => /^metadata\s*:\s*(?:#.*)?$/.test(line))

  if (metadataIndex >= 0) {
    let end = head.length
    for (let index = metadataIndex + 1; index < head.length; index++) {
      const line = head[index]!
      if (line.trim() && !/^\s/.test(line)) {
        end = index
        break
      }
    }
    let modifiedIndex = -1
    for (let index = metadataIndex + 1; index < end; index++) {
      if (/^\s*modified\s*:/.test(head[index]!)) {
        modifiedIndex = index
        break
      }
    }
    if (modifiedIndex >= 0) {
      const indent = head[modifiedIndex]!.match(/^\s*/)?.[0] ?? "  "
      head[modifiedIndex] = `${indent}modified: ${iso}`
    } else {
      head.splice(metadataIndex + 1, 0, `  modified: ${iso}`)
    }
    return `${head.join("\n")}${tail}`
  }

  // No block metadata: add one at the end of the frontmatter.
  head.push("metadata:", `  modified: ${iso}`)
  return `${head.join("\n")}${tail}`
}

export function indexLine(path: string, title: string, description: string): string {
  const cleanTitle = title.replace(/[\[\]\r\n]/g, " ").trim() || titleFromSlug(path)
  let hook = description.replace(/\s+/g, " ").trim()
  const prefix = `- [${cleanTitle}](${path}) — `
  const budget = Math.max(20, 150 - prefix.length)
  if (hook.length > budget) hook = `${hook.slice(0, budget - 1).trimEnd()}…`
  return `${prefix}${hook}`.trimEnd()
}

export function upsertIndexLine(index: string, path: string, line: string): string {
  const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const matcher = new RegExp(`^.*\\]\\(${escaped}\\).*$`, "m")
  const without = index.replace(matcher, "").replace(/\n{3,}/g, "\n\n").trimEnd()
  return without ? `${without}\n${line}\n` : `${line}\n`
}

export function removeIndexLine(index: string, path: string): string {
  const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const matcher = new RegExp(`^.*\\]\\(${escaped}\\).*\\n?`, "m")
  return index.replace(matcher, "").replace(/\n{3,}/g, "\n\n")
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? { ...(value as Record<string, unknown>) }
    : {}
}
