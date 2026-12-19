import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import path from "node:path"
import { memoryConfigDir, expandHome, type StorageMode } from "./paths"
import { parseJsonc } from "./jsonc"

export type SettingsScope = "managed" | "local" | "project" | "user"

export interface ClaudeSettings {
  autoMemoryEnabled?: boolean
  autoMemoryDirectory?: string
  [key: string]: unknown
}

export interface SettingsFile {
  scope: SettingsScope
  path: string
  settings: ClaudeSettings
  exists: boolean
}

export interface ResolvedSettings {
  enabled: boolean
  disabledByEnv: boolean
  directory?: string
  directorySource?: SettingsScope
  enabledSource?: SettingsScope | "env" | "default"
  files: SettingsFile[]
  configDir: string
}

export function managedSettingsPath(platform: NodeJS.Platform = process.platform): string {
  if (platform === "darwin") {
    return "/Library/Application Support/ClaudeCode/managed-settings.json"
  }
  if (platform === "win32") {
    const programFiles = process.env.ProgramFiles ?? "C:\\Program Files"
    return path.join(programFiles, "ClaudeCode", "managed-settings.json")
  }
  return "/etc/claude-code/managed-settings.json"
}

export function managedClaudeMdPath(platform: NodeJS.Platform = process.platform): string {
  if (platform === "darwin") {
    return "/Library/Application Support/ClaudeCode/CLAUDE.md"
  }
  if (platform === "win32") {
    const programFiles = process.env.ProgramFiles ?? "C:\\Program Files"
    return path.join(programFiles, "ClaudeCode", "CLAUDE.md")
  }
  return "/etc/claude-code/CLAUDE.md"
}

async function readSettingsFile(pathname: string, scope: SettingsScope): Promise<SettingsFile> {
  try {
    const raw = await readFile(pathname, "utf8")
    const parsed = parseJsonc(raw)
    const settings =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as ClaudeSettings)
        : {}
    return { scope, path: pathname, settings, exists: true }
  } catch {
    return { scope, path: pathname, settings: {}, exists: false }
  }
}

export async function loadSettings(input: {
  directory: string
  projectRoot: string
  home?: string
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  storage?: StorageMode
}): Promise<ResolvedSettings> {
  const home = input.home ?? process.env.HOME ?? ""
  const env = input.env ?? process.env
  const platform = input.platform ?? process.platform
  const storage = input.storage ?? "claude"
  const configDir = memoryConfigDir(storage, env, home)

  if (storage === "own") {
    const user = await readSettingsFile(path.join(configDir, "settings.json"), "user")
    let enabled = true
    let enabledSource: ResolvedSettings["enabledSource"] = "default"
    if (typeof user.settings.autoMemoryEnabled === "boolean") {
      enabled = user.settings.autoMemoryEnabled
      enabledSource = "user"
    }
    let directory: string | undefined
    let directorySource: SettingsScope | undefined
    const value = user.settings.autoMemoryDirectory
    if (typeof value === "string" && value.trim()) {
      const expanded = expandHome(value.trim(), home)
      if (path.isAbsolute(expanded)) {
        directory = path.normalize(expanded)
        directorySource = "user"
      }
    }
    return {
      enabled,
      disabledByEnv: false,
      ...(directory ? { directory, directorySource } : {}),
      enabledSource,
      files: [user],
      configDir,
    }
  }

  const files = await Promise.all([
    readSettingsFile(managedSettingsPath(platform), "managed"),
    readSettingsFile(path.join(input.projectRoot, ".claude", "settings.local.json"), "local"),
    readSettingsFile(path.join(input.projectRoot, ".claude", "settings.json"), "project"),
    readSettingsFile(path.join(configDir, "settings.json"), "user"),
  ])

  const byScope = new Map(files.map((file) => [file.scope, file]))

  const disabledByEnv = isTruthy(env.CLAUDE_CODE_DISABLE_AUTO_MEMORY)
  let enabled = !disabledByEnv
  let enabledSource: ResolvedSettings["enabledSource"] = disabledByEnv ? "env" : "default"
  for (const scope of ["managed", "local", "project", "user"] as const) {
    const value = byScope.get(scope)?.settings.autoMemoryEnabled
    if (typeof value === "boolean") {
      enabled = value && !disabledByEnv
      enabledSource = scope
      break
    }
  }

  let directory: string | undefined
  let directorySource: SettingsScope | undefined
  for (const scope of ["managed", "local", "project", "user"] as const) {
    const value = byScope.get(scope)?.settings.autoMemoryDirectory
    if (typeof value === "string" && value.trim()) {
      const expanded = expandHome(value.trim(), home)
      if (path.isAbsolute(expanded)) {
        directory = path.normalize(expanded)
        directorySource = scope
      }
      break
    }
  }

  return {
    enabled,
    disabledByEnv,
    ...(directory ? { directory, directorySource } : {}),
    ...(enabledSource ? { enabledSource } : {}),
    files,
    configDir,
  }
}

export async function writeUserAutoMemoryEnabled(input: {
  enabled: boolean
  home?: string
  env?: NodeJS.ProcessEnv
  storage?: StorageMode
}): Promise<string> {
  const home = input.home ?? process.env.HOME ?? ""
  const env = input.env ?? process.env
  const pathname = path.join(memoryConfigDir(input.storage, env, home), "settings.json")

  let settings: ClaudeSettings = {}
  try {
    const raw = await readFile(pathname, "utf8")
    const parsed = parseJsonc(raw)
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      settings = parsed as ClaudeSettings
    }
  } catch {
    settings = {}
  }

  settings.autoMemoryEnabled = input.enabled
  await mkdir(path.dirname(pathname), { recursive: true })
  const temporary = `${pathname}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temporary, `${JSON.stringify(settings, null, 2)}\n`, "utf8")
  await rename(temporary, pathname)
  return pathname
}

function isTruthy(value: unknown): boolean {
  if (value === undefined || value === null) return false
  if (typeof value !== "string") return Boolean(value)
  return /^(1|true|yes|on)$/i.test(value.trim())
}
