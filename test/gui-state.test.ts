import { createRequire } from "node:module"
import { describe, expect, it } from "vitest"

const require = createRequire(import.meta.url)
const state = require("../gui/state.js")

describe("gui state project helpers", () => {
  it("filters transient roots, labels, dedupes and sorts project choices", () => {
    const choices = state.projectChoices([
      { id: "1", canonical: "/", name: "root" },
      { id: "2", canonical: "/private/var/folders/xx/T/app", name: "Temp" },
      { id: "3", canonical: "/var/folders/xx/T/app" },
      { id: "4", canonical: "/private/tmp/x" },
      { id: "5", canonical: "/tmp/y" },
      { id: "6", canonical: "/Users/me/zulu", name: "  " },
      { id: "7", canonical: "/Users/me/alpha", name: "Alpha Project" },
      { id: "8", canonical: "/Users/me/alpha", name: "Alpha Renamed" },
      { id: "9", canonical: "/Users/me/beta" },
      { id: "10", canonical: "/Users/me/beta", name: " Beta " },
      null,
    ])

    expect(choices).toEqual([
      { root: "/Users/me/alpha", label: "Alpha Project" },
      { root: "/Users/me/beta", label: "Beta" },
      { root: "/Users/me/zulu", label: "zulu" },
    ])
    expect(state.projectChoices(null)).toEqual([])
  })

  it("labels projects by trimmed name or canonical basename", () => {
    expect(state.projectLabel("/Users/me/App", "  My App  ")).toBe("My App")
    expect(state.projectLabel("/Users/me/App", "   ")).toBe("App")
    expect(state.projectLabel("C:\\Users\\me\\App", undefined)).toBe("App")
    expect(state.projectLabel("/", "")).toBe("/")
    expect(state.isTransientProject("/")).toBe(true)
    expect(state.isTransientProject("/Users/me/App")).toBe(false)
  })

  it("extracts projects from array and wrapped responses", () => {
    const projects = [{ id: "p", canonical: "/Users/me/App" }]
    expect(state.projectsFromResponse({ ok: true, json: projects })).toBe(projects)
    expect(state.projectsFromResponse({ ok: true, json: { data: projects } })).toBe(projects)
    expect(state.projectsFromResponse({ ok: true, json: { items: projects } })).toBe(projects)
    expect(state.projectsFromResponse({ ok: false, json: projects })).toEqual([])
    expect(state.projectsFromResponse({ ok: true, json: { nope: true } })).toEqual([])
    expect(state.projectsFromResponse(null)).toEqual([])
  })
})

describe("gui state selected project", () => {
  const choices = [
    { root: "/Users/me/App", label: "App" },
    { root: "/Users/me/App/packages/web", label: "Web" },
  ]
  const projects = [
    { id: "p1", canonical: "/Users/me/App" },
    { id: "p2", canonical: "/Users/me/App/packages/web" },
  ]

  it("matches the last routed session by project id or directory, else the first choice", () => {
    expect(
      state.defaultProjectRoot(choices, projects, { projectId: "p2", directory: "/elsewhere" })
    ).toBe("/Users/me/App/packages/web")
    expect(
      state.defaultProjectRoot(choices, projects, {
        projectId: "unknown",
        directory: "/Users/me/App/packages/web/src",
      })
    ).toBe("/Users/me/App/packages/web")
    expect(
      state.defaultProjectRoot(choices, projects, {
        directory: "/Users/me/App/docs",
      })
    ).toBe("/Users/me/App")
    expect(state.defaultProjectRoot(choices, projects, { directory: "/elsewhere" })).toBe(
      "/Users/me/App"
    )
    expect(state.defaultProjectRoot(choices, projects, null)).toBe("/Users/me/App")
    expect(state.defaultProjectRoot([], projects, { projectId: "p1" })).toBeUndefined()
  })

  it("keeps a valid selection, otherwise defaults, and clears when choices disappear", () => {
    expect(
      state.selectProjectRoot(choices, projects, { projectId: "p1" }, "/Users/me/App/packages/web")
    ).toBe("/Users/me/App/packages/web")
    expect(
      state.selectProjectRoot(choices, projects, { projectId: "p1" }, "/Users/me/missing")
    ).toBe("/Users/me/App")
    expect(state.selectProjectRoot([], projects, { projectId: "p1" }, "/Users/me/App")).toBeUndefined()
  })

  it("builds the RPC scope and picks the target server key", () => {
    expect(state.scopeForRoot("/Users/me/App")).toEqual({
      directory: "/Users/me/App",
      projectRoot: "/Users/me/App",
    })
    expect(state.scopeForRoot(undefined)).toEqual({})
    expect(state.scopeForRoot("")).toEqual({})
    expect(state.serverKey({ serverId: "remote" }, "local")).toBe("remote")
    expect(state.serverKey(null, "remote")).toBe("remote")
    expect(state.serverKey(undefined, null)).toBe("local")
  })
})

describe("gui state formatting", () => {
  it("formats byte sizes like the old page", () => {
    expect(state.formatBytes(512)).toBe("512 B")
    expect(state.formatBytes(1024)).toBe("1.0 KB")
    expect(state.formatBytes(1536)).toBe("1.5 KB")
    expect(state.formatBytes(10 * 1024)).toBe("10 KB")
    expect(state.formatBytes(1024 * 1024)).toBe("1.0 MB")
  })

  it("summarizes the MEMORY.md index", () => {
    expect(state.indexSummary(null)).toBe("No index entries yet.")
    expect(state.indexSummary({ indexLines: 0, indexBytes: 0, indexTruncated: false })).toBe(
      "No index entries yet."
    )
    expect(state.indexSummary({ indexLines: 3, indexBytes: 1536, indexTruncated: false })).toBe(
      "3 lines · 1.5 KB"
    )
    expect(state.indexSummary({ indexLines: 200, indexBytes: 25 * 1024, indexTruncated: true })).toBe(
      "200 lines · 25 KB · truncated on load"
    )
  })

  it("builds memory row titles and descriptions", () => {
    const file = {
      path: "testing.md",
      name: "testing-policy",
      description: "Use the real database",
      type: "feedback",
      pinned: true,
      size: 2048,
    }
    expect(state.memoryTitle(file)).toBe("testing-policy")
    expect(state.memoryDescription(file)).toBe("Use the real database · testing.md · 2.0 KB")
    expect(state.memoryTitle({ ...file, type: null, pinned: false })).toBe("testing-policy")
    expect(state.memoryDescription({ ...file, description: "" })).toBe(
      "testing.md · testing.md · 2.0 KB"
    )
  })

  it("describes memory badges for pinned state and type", () => {
    const file = { type: "feedback", pinned: true }
    expect(state.memoryBadges(file)).toEqual([
      { key: "pinned", text: "Pinned", variant: "accent" },
      { key: "type", text: "feedback", variant: "subtle", mono: true },
    ])
    expect(state.memoryBadges({ type: null, pinned: false })).toEqual([])
    expect(state.memoryBadges({ type: "project", pinned: false })).toEqual([
      { key: "type", text: "project", variant: "subtle", mono: true },
    ])
    expect(state.memoryBadges(null)).toEqual([])
  })

  it("reads error messages from errors, objects and values", () => {
    expect(state.messageOf(new Error("boom"))).toBe("boom")
    expect(state.messageOf({ message: "object boom" })).toBe("object boom")
    expect(state.messageOf("plain")).toBe("plain")
  })
})
