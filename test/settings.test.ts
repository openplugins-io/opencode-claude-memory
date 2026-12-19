import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { loadSettings, writeUserAutoMemoryEnabled } from "../src/settings"

let root: string
let home: string
let project: string
let env: NodeJS.ProcessEnv

async function write(pathname: string, content: string) {
  await mkdir(path.dirname(pathname), { recursive: true })
  await writeFile(pathname, content, "utf8")
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "claude-memory-settings-"))
  home = path.join(root, "home")
  project = path.join(root, "project")
  env = { CLAUDE_CONFIG_DIR: path.join(home, ".claude") }
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe("settings", () => {
  it("defaults auto memory on", async () => {
    const settings = await loadSettings({ directory: project, projectRoot: project, home, env })
    expect(settings.enabled).toBe(true)
    expect(settings.enabledSource).toBe("default")
  })

  it("honors project/local settings and autoMemoryDirectory precedence", async () => {
    await write(
      path.join(home, ".claude", "settings.json"),
      JSON.stringify({ autoMemoryDirectory: "~/user-memory", autoMemoryEnabled: true }),
    )
    await write(
      path.join(project, ".claude", "settings.json"),
      JSON.stringify({ autoMemoryDirectory: "~/project-memory" }),
    )
    await write(
      path.join(project, ".claude", "settings.local.json"),
      JSON.stringify({ autoMemoryEnabled: false, autoMemoryDirectory: "~/local-memory" }),
    )

    const settings = await loadSettings({ directory: project, projectRoot: project, home, env })
    expect(settings.enabled).toBe(false)
    expect(settings.enabledSource).toBe("local")
    expect(settings.directory).toBe(path.join(home, "local-memory"))
    expect(settings.directorySource).toBe("local")
  })

  it("lets the environment disable auto memory", async () => {
    await write(
      path.join(home, ".claude", "settings.json"),
      JSON.stringify({ autoMemoryEnabled: true }),
    )
    const settings = await loadSettings({
      directory: project,
      projectRoot: project,
      home,
      env: { ...env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" },
    })
    expect(settings.enabled).toBe(false)
    expect(settings.disabledByEnv).toBe(true)
  })

  it("writes the toggle without dropping other settings", async () => {
    const settingsPath = path.join(home, ".claude", "settings.json")
    await write(settingsPath, JSON.stringify({ permissions: { defaultMode: "auto" } }))
    const written = await writeUserAutoMemoryEnabled({ enabled: false, home, env })
    expect(written).toBe(settingsPath)
    const parsed = JSON.parse(await readFile(settingsPath, "utf8"))
    expect(parsed.autoMemoryEnabled).toBe(false)
    expect(parsed.permissions.defaultMode).toBe("auto")
  })

  it("keeps own storage isolated from Claude's settings and environment", async () => {
    const claudeDir = path.join(home, ".claude")
    const ownDir = path.join(home, ".config", "opencode", "claude-memory")
    await write(
      path.join(claudeDir, "settings.json"),
      JSON.stringify({ autoMemoryEnabled: false, autoMemoryDirectory: "~/claude-memory" }),
    )
    await write(
      path.join(project, ".claude", "settings.local.json"),
      JSON.stringify({ autoMemoryEnabled: false, autoMemoryDirectory: "~/project-claude-memory" }),
    )

    const defaults = await loadSettings({
      directory: project,
      projectRoot: project,
      home,
      env: { ...env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" },
      storage: "own",
    })
    expect(defaults.enabled).toBe(true)
    expect(defaults.enabledSource).toBe("default")
    expect(defaults.disabledByEnv).toBe(false)
    expect(defaults.directory).toBeUndefined()
    expect(defaults.configDir).toBe(ownDir)
    expect(defaults.files.map((file) => file.path)).toEqual([path.join(ownDir, "settings.json")])

    await write(
      path.join(ownDir, "settings.json"),
      JSON.stringify({ autoMemoryEnabled: false, autoMemoryDirectory: "~/own-memory" }),
    )
    const own = await loadSettings({
      directory: project,
      projectRoot: project,
      home,
      env,
      storage: "own",
    })
    expect(own.enabled).toBe(false)
    expect(own.enabledSource).toBe("user")
    expect(own.directory).toBe(path.join(home, "own-memory"))
    expect(own.directorySource).toBe("user")
    expect(own.configDir).toBe(ownDir)
  })

  it("writes the auto-memory toggle to OpenCode's own settings in own storage mode", async () => {
    const claudePath = path.join(home, ".claude", "settings.json")
    await write(claudePath, JSON.stringify({ autoMemoryEnabled: true, keep: "claude" }))
    const ownPath = path.join(home, ".config", "opencode", "claude-memory", "settings.json")
    await write(ownPath, JSON.stringify({ permissions: { defaultMode: "auto" } }))

    const written = await writeUserAutoMemoryEnabled({
      enabled: false,
      home,
      env,
      storage: "own",
    })
    expect(written).toBe(ownPath)
    expect(JSON.parse(await readFile(ownPath, "utf8"))).toEqual({
      permissions: { defaultMode: "auto" },
      autoMemoryEnabled: false,
    })
    expect(JSON.parse(await readFile(claudePath, "utf8"))).toEqual({
      autoMemoryEnabled: true,
      keep: "claude",
    })
  })
})
