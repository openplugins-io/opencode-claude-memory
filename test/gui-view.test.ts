import Module, { createRequire } from "node:module"
import { describe, expect, it, vi } from "vitest"

function makeUi() {
  return new Proxy(
    {},
    {
      get(_target, type) {
        return (...args: any[]) => {
          if (type === "text") {
            return { type: "text", content: args[0], props: args[1] || {}, children: [] }
          }
          let props = {}
          let children = []
          for (const arg of args) {
            if (Array.isArray(arg)) children = arg.filter(Boolean)
            else if (arg && typeof arg === "object") {
              if (typeof arg.type === "string") children.push(arg)
              else props = arg
            }
          }
          return { type: String(type), props, children }
        }
      },
    },
  )
}

const activeUi = makeUi()
const originalLoad = (Module as any)._load
;(Module as any)._load = function (request: string, ...rest: any[]) {
  if (request === "@opencode/ui") return activeUi
  return originalLoad.call(this, request, ...rest)
}
const require = createRequire(import.meta.url)
const view = require("../gui/view.js") as any

function findNodes(node: any, predicate: (node: any) => boolean, out: any[] = []): any[] {
  if (!node || typeof node !== "object") return out
  if (predicate(node)) out.push(node)
  for (const child of node.children || []) findNodes(child, predicate, out)
  return out
}

const actions = {
  refresh: vi.fn(),
  setEnabled: vi.fn(),
  setAutoMemory: vi.fn(),
  setStorage: vi.fn(),
  selectProject: vi.fn(),
  openFolder: vi.fn(),
  openIndex: vi.fn(),
  pin: vi.fn(),
  remove: vi.fn(),
}

function makeModel() {
  return {
    status: {
      enabled: true,
      storageMode: "claude" as "claude" | "own",
      autoMemoryEnabled: false,
      projectRoot: "/workspace/app",
      memoryDir: "/home/user/.claude/projects/workspace-app/memory",
      indexLines: 200,
      indexBytes: 25 * 1024,
      indexTruncated: true,
      memoryCount: 2,
      files: [
        {
          path: "testing.md",
          name: "testing-policy",
          description: "Use the real database",
          type: "feedback",
          pinned: true,
          size: 2048,
        },
        {
          path: "notes.md",
          name: "notes",
          description: "",
          type: null,
          pinned: false,
          size: 320,
        },
      ],
    },
    error: undefined,
    busy: undefined,
    choices: [],
    selectedRoot: undefined,
  }
}

describe("Memory settings view badges", () => {
  it("renders pinned and type badges for memory files and a truncated index badge", () => {
    const node = view.render(makeModel(), actions)
    const badges = findNodes(node, (n) => n.type === "badge")
    const byKey = new Map(badges.map((badge) => [badge.props.key, badge.props]))

    expect(byKey.get("memory-index-truncated-badge")).toMatchObject({
      text: "Truncated",
      variant: "warning",
    })
    expect(byKey.get("memory-pinned-badge-testing.md")).toMatchObject({
      text: "Pinned",
      variant: "accent",
    })
    expect(byKey.get("memory-type-badge-testing.md")).toMatchObject({
      text: "feedback",
      variant: "subtle",
      mono: true,
    })
    // The unpinned, untyped file gets no metadata badges.
    expect(byKey.has("memory-pinned-badge-notes.md")).toBe(false)
    expect(byKey.has("memory-type-badge-notes.md")).toBe(false)
  })

  it("omits the truncation badge when the index was loaded in full", () => {
    const model = makeModel()
    model.status.indexTruncated = false
    const node = view.render(model, actions)
    expect(
      findNodes(node, (n) => n.type === "badge" && n.props.key === "memory-index-truncated-badge"),
    ).toHaveLength(0)
  })

  it("uses the plain memory name as the row title", () => {
    const node = view.render(makeModel(), actions)
    const rows = findNodes(node, (n) => n.type === "settingsRow")
    const fileRow = rows.find((row) => row.props.key === "memory-file-row-0")
    expect(fileRow?.props.title).toBe("testing-policy")
  })

  it("renders the memory source selector and reports changes", () => {
    const model = makeModel()
    model.status.storageMode = "claude"
    const node = view.render(model, actions)
    const select = findNodes(
      node,
      (n) => n.type === "select" && n.props.key === "memory-storage-select",
    )[0]
    expect(select?.props.value).toBe("claude")
    expect(select?.props.options).toEqual([
      { value: "claude", label: "Claude Code (shared)" },
      { value: "own", label: "OpenCode (separate)" },
    ])
    expect(select?.props.disabled).toBe(false)

    const badge = findNodes(
      node,
      (n) => n.type === "badge" && n.props.key === "memory-storage-badge",
    )[0]
    expect(badge?.props).toMatchObject({ text: "Shared", variant: "subtle" })

    const rows = findNodes(node, (n) => n.type === "settingsRow")
    const storageRow = rows.find((row) => row.props.key === "memory-storage-row")
    expect(storageRow?.props.id).toBe("memory-storage")
    expect(storageRow?.props.description).toContain("Shares Claude Code's ~/.claude")
    const autoRow = rows.find((row) => row.props.key === "auto-memory-row")
    expect(autoRow?.props.description).toContain("shared with Claude Code")

    actions.setStorage.mockClear()
    select?.props.onChange({ value: "own" })
    expect(actions.setStorage).toHaveBeenCalledWith("own")
    select?.props.onChange({ value: "claude" })
    expect(actions.setStorage).toHaveBeenCalledTimes(1)
  })

  it("describes OpenCode's separate storage when own mode is active", () => {
    const model = makeModel()
    model.status.storageMode = "own"
    model.status.memoryDir = "/home/user/.config/opencode/claude-memory/projects/workspace-app/memory"
    const node = view.render(model, actions)
    const select = findNodes(
      node,
      (n) => n.type === "select" && n.props.key === "memory-storage-select",
    )[0]
    expect(select?.props.value).toBe("own")
    const badge = findNodes(
      node,
      (n) => n.type === "badge" && n.props.key === "memory-storage-badge",
    )[0]
    expect(badge?.props).toMatchObject({ text: "Separate", variant: "accent" })
    const rows = findNodes(node, (n) => n.type === "settingsRow")
    const storageRow = rows.find((row) => row.props.key === "memory-storage-row")
    expect(storageRow?.props.description).toContain("Claude Code's ~/.claude memory is left untouched")
    const autoRow = rows.find((row) => row.props.key === "auto-memory-row")
    expect(autoRow?.props.description).toContain("Claude Code is not affected")

    actions.setStorage.mockClear()
    select?.props.onChange({ value: "own" })
    expect(actions.setStorage).not.toHaveBeenCalled()
  })
})
