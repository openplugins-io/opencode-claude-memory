import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import { configHome, type StorageMode } from "./paths"

export interface MasterSettings {
  enabled: boolean
  storage: StorageMode
  path: string
  exists: boolean
  degraded?: string
}

export function masterSettingsPath(
  home = homedir(),
  env: NodeJS.ProcessEnv = process.env,
): string {
  return path.join(configHome(env, home), "opencode", "claude-memory.json")
}

export async function readMasterSettings(input: {
  home?: string
  env?: NodeJS.ProcessEnv
} = {}): Promise<MasterSettings> {
  const home = input.home ?? homedir()
  const env = input.env ?? process.env
  const pathname = masterSettingsPath(home, env)

  let raw: string
  try {
    raw = await readFile(pathname, "utf8")
  } catch {
    return { enabled: true, storage: "claude", path: pathname, exists: false }
  }

  try {
    const parsed = JSON.parse(raw) as { enabled?: unknown; storage?: unknown }
    if (typeof parsed.enabled !== "boolean") {
      return {
        enabled: false,
        storage: "claude",
        path: pathname,
        exists: true,
        degraded: "claude-memory.json has no boolean enabled field; memory is stopped.",
      }
    }
    if (
      parsed.storage !== undefined &&
      parsed.storage !== "claude" &&
      parsed.storage !== "own"
    ) {
      return {
        enabled: false,
        storage: "claude",
        path: pathname,
        exists: true,
        degraded: "claude-memory.json has an invalid storage field; memory is stopped.",
      }
    }
    return {
      enabled: parsed.enabled,
      storage: parsed.storage === "own" ? "own" : "claude",
      path: pathname,
      exists: true,
    }
  } catch {
    return {
      enabled: false,
      storage: "claude",
      path: pathname,
      exists: true,
      degraded: "claude-memory.json is not valid JSON; memory is stopped.",
    }
  }
}

async function writeMasterFile(
  enabled: boolean,
  storage: StorageMode,
  input: { home?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<string> {
  const home = input.home ?? homedir()
  const env = input.env ?? process.env
  const pathname = masterSettingsPath(home, env)
  await mkdir(path.dirname(pathname), { recursive: true })
  const temporary = `${pathname}.${process.pid}.${Date.now()}.tmp`
  await writeFile(
    temporary,
    `${JSON.stringify({ version: 1, enabled, storage }, null, 2)}\n`,
    "utf8",
  )
  await rename(temporary, pathname)
  return pathname
}

export async function writeMasterSettings(
  enabled: boolean,
  input: { home?: string; env?: NodeJS.ProcessEnv; storage?: StorageMode } = {},
): Promise<string> {
  const storage =
    input.storage === "own" || input.storage === "claude"
      ? input.storage
      : (await readMasterSettings(input)).storage
  return writeMasterFile(enabled, storage, input)
}

export async function writeMasterStorage(
  storage: StorageMode,
  input: { home?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<string> {
  if (storage !== "claude" && storage !== "own") {
    throw new Error(`Unknown memory storage mode: ${String(storage)}`)
  }
  const existing = await readMasterSettings(input)
  return writeMasterFile(existing.enabled, storage, input)
}
