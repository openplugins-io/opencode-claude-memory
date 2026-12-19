import { describe, expect, it } from "vitest"
import path from "node:path"
import {
  claudeConfigDir,
  defaultAutoMemoryDir,
  encodeProjectKey,
  isInside,
  memoryConfigDir,
  ownMemoryRoot,
} from "../src/paths"

describe("paths", () => {
  it("encodes project paths like Claude Code", () => {
    expect(encodeProjectKey("/Users/danishhakim/Documents/Default Project")).toBe(
      "-Users-danishhakim-Documents-Default-Project",
    )
    expect(encodeProjectKey("/Users/me/repo")).toBe("-Users-me-repo")
    expect(encodeProjectKey("/Users/me/a_b-c")).toBe("-Users-me-a_b-c")
  })

  it("uses CLAUDE_CONFIG_DIR and the project key for auto memory", () => {
    const dir = defaultAutoMemoryDir({
      projectRoot: "/Users/me/My Project",
      home: "/Users/me",
      env: { CLAUDE_CONFIG_DIR: "/tmp/claude-config" },
    })
    expect(dir).toBe(path.join("/tmp/claude-config", "projects", "-Users-me-My-Project", "memory"))
  })

  it("keeps OpenCode's own memory under the OpenCode config folder", () => {
    expect(ownMemoryRoot({}, "/Users/me")).toBe(
      path.join("/Users/me", ".config", "opencode", "claude-memory"),
    )
    expect(ownMemoryRoot({ XDG_CONFIG_HOME: "/tmp/xdg" }, "/Users/me")).toBe(
      path.join("/tmp/xdg", "opencode", "claude-memory"),
    )
  })

  it("selects Claude's or OpenCode's config root for the storage mode", () => {
    const home = "/Users/me"
    const env = { XDG_CONFIG_HOME: "/tmp/xdg", CLAUDE_CONFIG_DIR: "/tmp/claude" }
    expect(memoryConfigDir("claude", env, home)).toBe(claudeConfigDir(env, home))
    expect(memoryConfigDir("own", env, home)).toBe(
      path.join("/tmp/xdg", "opencode", "claude-memory"),
    )
    expect(
      defaultAutoMemoryDir({
        projectRoot: "/Users/me/App",
        home,
        env,
        storage: "own",
      }),
    ).toBe(
      path.join("/tmp/xdg", "opencode", "claude-memory", "projects", "-Users-me-App", "memory"),
    )
  })

  it("detects containment", () => {
    expect(isInside("/a/b", "/a/b/c/d")).toBe(true)
    expect(isInside("/a/b", "/a/b")).toBe(true)
    expect(isInside("/a/b", "/a/bc")).toBe(false)
    expect(isInside("/a/b", "/a/c")).toBe(false)
  })
})
