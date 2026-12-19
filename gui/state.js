"use strict"

const TRANSIENT_PREFIXES = Object.freeze([
  "/private/var/folders/",
  "/var/folders/",
  "/private/tmp/",
  "/tmp/",
])

function isTransientProject(root) {
  if (typeof root !== "string") return false
  return root === "/" || TRANSIENT_PREFIXES.some((prefix) => root.startsWith(prefix))
}

function baseName(root) {
  if (typeof root !== "string") return ""
  const parts = root.split(/[\\/]+/).filter(Boolean)
  return parts.length > 0 ? parts[parts.length - 1] : root
}

function projectLabel(root, name) {
  const trimmed = typeof name === "string" ? name.trim() : ""
  if (trimmed) return trimmed
  return baseName(root) || root
}

function projectChoices(projects) {
  const entries = new Map()
  for (const project of Array.isArray(projects) ? projects : []) {
    if (!project || typeof project !== "object") continue
    const root = typeof project.canonical === "string" ? project.canonical : ""
    if (!root || isTransientProject(root)) continue
    const trimmed = typeof project.name === "string" ? project.name.trim() : ""
    const choice = {
      root,
      label: projectLabel(root, trimmed),
      named: Boolean(trimmed),
    }
    const existing = entries.get(root)
    if (!existing || (choice.named && !existing.named)) entries.set(root, choice)
  }
  return Array.from(entries.values())
    .map(({ root, label }) => ({ root, label }))
    .sort((left, right) =>
      left.label < right.label ? -1 : left.label > right.label ? 1 : 0,
    )
}

function projectsFromResponse(response) {
  if (!response || response.ok !== true) return []
  const payload = response.json
  if (Array.isArray(payload)) return payload
  if (payload && typeof payload === "object") {
    if (Array.isArray(payload.data)) return payload.data
    if (Array.isArray(payload.items)) return payload.items
  }
  return []
}

function matchDirectoryChoice(choices, directory) {
  if (typeof directory !== "string" || directory === "") return undefined
  const matches = choices.filter((choice) => {
    const root = choice.root
    if (directory === root) return true
    const trimmed = root.length > 1 && root.endsWith("/") ? root.slice(0, -1) : root
    const trimmedWin =
      trimmed.length > 2 && trimmed.endsWith("\\") ? trimmed.slice(0, -1) : trimmed
    return (
      directory.startsWith(`${trimmed}/`) ||
      directory.startsWith(`${trimmed}\\`) ||
      directory.startsWith(`${trimmedWin}\\`)
    )
  })
  matches.sort((left, right) => right.root.length - left.root.length)
  return matches[0]
}

function defaultProjectRoot(choices, projects, session) {
  if (!Array.isArray(choices) || choices.length === 0) return undefined
  const roots = new Set(choices.map((choice) => choice.root))
  if (session && typeof session === "object") {
    const projectId =
      session.projectId != null && session.projectId !== "" ? String(session.projectId) : ""
    if (projectId) {
      for (const project of Array.isArray(projects) ? projects : []) {
        if (!project || typeof project !== "object") continue
        if (String(project.id ?? "") !== projectId) continue
        const root = typeof project.canonical === "string" ? project.canonical : ""
        if (roots.has(root)) return root
      }
    }
    const directory = typeof session.directory === "string" ? session.directory : ""
    if (directory) {
      const match = matchDirectoryChoice(choices, directory)
      if (match) return match.root
    }
  }
  return choices[0].root
}

function selectProjectRoot(choices, projects, session, currentRoot) {
  if (!Array.isArray(choices) || choices.length === 0) return undefined
  if (
    typeof currentRoot === "string" &&
    choices.some((choice) => choice.root === currentRoot)
  ) {
    return currentRoot
  }
  return defaultProjectRoot(choices, projects, session) ?? choices[0].root
}

function scopeForRoot(root) {
  return typeof root === "string" && root ? { directory: root, projectRoot: root } : {}
}

function serverKey(routed, current) {
  return routed?.serverId ?? current ?? "local"
}

function formatBytes(bytes) {
  const value = typeof bytes === "number" && Number.isFinite(bytes) ? bytes : 0
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(value < 10 * 1024 ? 1 : 0)} KB`
  }
  return `${(value / (1024 * 1024)).toFixed(1)} MB`
}

function indexSummary(status) {
  if (!status || status.indexLines === 0) return "No index entries yet."
  return `${status.indexLines} lines · ${formatBytes(status.indexBytes)}${
    status.indexTruncated ? " · truncated on load" : ""
  }`
}

function memoryTitle(file) {
  return String(file.name)
}

/**
 * Structured memory metadata for `ui.badge` rendering: the pinned state and
 * memory type, in a stable order.
 * @param {any} file
 * @returns {Array<{ key: string, text: string, variant: "accent" | "subtle", mono?: boolean }>}
 */
function memoryBadges(file) {
  /** @type {Array<{ key: string, text: string, variant: "accent" | "subtle", mono?: boolean }>} */
  const badges = []
  if (!file || typeof file !== "object") return badges
  if (file.pinned) {
    badges.push({ key: "pinned", text: "Pinned", variant: "accent" })
  }
  if (file.type) {
    badges.push({ key: "type", text: String(file.type), variant: "subtle", mono: true })
  }
  return badges
}

function memoryDescription(file) {
  return `${file.description || file.path} · ${file.path} · ${formatBytes(file.size)}`
}

function messageOf(cause) {
  if (cause instanceof Error) return cause.message
  if (cause && typeof cause === "object" && "message" in cause) {
    const message = cause.message
    if (typeof message === "string") return message
  }
  return String(cause)
}

module.exports = {
  TRANSIENT_PREFIXES,
  isTransientProject,
  baseName,
  projectLabel,
  projectChoices,
  projectsFromResponse,
  matchDirectoryChoice,
  defaultProjectRoot,
  selectProjectRoot,
  scopeForRoot,
  serverKey,
  formatBytes,
  indexSummary,
  memoryTitle,
  memoryBadges,
  memoryDescription,
  messageOf,
}
