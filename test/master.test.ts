import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  masterSettingsPath,
  readMasterSettings,
  writeMasterSettings,
  writeMasterStorage,
} from "../src/master"

let root: string
let home: string
let env: NodeJS.ProcessEnv

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "claude-memory-master-"))
  home = path.join(root, "home")
  env = {}
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe("master memory switch", () => {
  it("defaults on and shares Claude's memory when no settings file exists", async () => {
    const settings = await readMasterSettings({ home, env })
    expect(settings.enabled).toBe(true)
    expect(settings.storage).toBe("claude")
    expect(settings.exists).toBe(false)
    expect(settings.path).toBe(path.join(home, ".config", "opencode", "claude-memory.json"))
  })

  it("writes and reads the stopped state atomically", async () => {
    await writeMasterSettings(false, { home, env })
    const settings = await readMasterSettings({ home, env })
    expect(settings.enabled).toBe(false)
    expect(settings.exists).toBe(true)
    expect(settings.degraded).toBeUndefined()
  })

  it("honors XDG_CONFIG_HOME", async () => {
    const xdg = { ...env, XDG_CONFIG_HOME: path.join(root, "xdg") }
    expect(masterSettingsPath(home, xdg)).toBe(
      path.join(root, "xdg", "opencode", "claude-memory.json"),
    )
  })

  it("fails closed on invalid JSON", async () => {
    const pathname = masterSettingsPath(home, env)
    await writeFile(pathname, "{nope", "utf8").catch(async () => {
      const { mkdir } = await import("node:fs/promises")
      await mkdir(path.dirname(pathname), { recursive: true })
      await writeFile(pathname, "{nope", "utf8")
    })
    const settings = await readMasterSettings({ home, env })
    expect(settings.enabled).toBe(false)
    expect(settings.storage).toBe("claude")
    expect(settings.degraded).toContain("not valid JSON")
  })

  it("stores the memory source and preserves it across the master switch", async () => {
    await writeMasterSettings(false, { home, env })
    await writeMasterStorage("own", { home, env })
    let settings = await readMasterSettings({ home, env })
    expect(settings.enabled).toBe(false)
    expect(settings.storage).toBe("own")
    expect(settings.degraded).toBeUndefined()

    await writeMasterSettings(true, { home, env })
    settings = await readMasterSettings({ home, env })
    expect(settings.enabled).toBe(true)
    expect(settings.storage).toBe("own")

    const raw = JSON.parse(await (await import("node:fs/promises")).readFile(settings.path, "utf8"))
    expect(raw).toEqual({ version: 1, enabled: true, storage: "own" })
  })

  it("keeps an explicit storage mode when writing the master switch", async () => {
    await writeMasterSettings(true, { home, env, storage: "own" })
    const settings = await readMasterSettings({ home, env })
    expect(settings.enabled).toBe(true)
    expect(settings.storage).toBe("own")
  })

  it("reads own storage from an existing file and fails closed on an invalid mode", async () => {
    const pathname = masterSettingsPath(home, env)
    const { mkdir } = await import("node:fs/promises")
    await mkdir(path.dirname(pathname), { recursive: true })
    await writeFile(pathname, JSON.stringify({ version: 1, enabled: true, storage: "own" }), "utf8")
    expect(await readMasterSettings({ home, env })).toMatchObject({
      enabled: true,
      storage: "own",
    })

    await writeFile(
      pathname,
      JSON.stringify({ version: 1, enabled: true, storage: "bogus" }),
      "utf8",
    )
    const invalid = await readMasterSettings({ home, env })
    expect(invalid.enabled).toBe(false)
    expect(invalid.storage).toBe("claude")
    expect(invalid.degraded).toContain("invalid storage")
  })
})
