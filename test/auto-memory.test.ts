import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { AutoMemoryStore, INDEX_MAX_LINES } from "../src/auto-memory"

let root: string
let store: AutoMemoryStore
let now: Date

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "claude-memory-store-"))
  now = new Date("2026-12-05T00:00:00.000Z")
  store = new AutoMemoryStore({
    dir: path.join(root, "memory"),
    sessionID: "ses_test",
    now: () => now,
  })
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe("AutoMemoryStore", () => {
  it("creates a Claude-format memory and index entry", async () => {
    const result = await store.create({
      path: "/memories/user_role.md",
      fileText: "The user is a staff engineer who prefers TypeScript.",
      name: "user-role",
      description: "Staff engineer, prefers TypeScript",
      type: "user",
    })

    const content = await readFile(result.path, "utf8")
    expect(content).toContain("name: user-role")
    expect(content).toContain("description: Staff engineer, prefers TypeScript")
    expect(content).toContain("type: user")
    expect(content).toContain("node_type: memory")
    expect(content).toContain("originSessionId: ses_test")
    expect(content).toContain("modified: 2026-12-05T00:00:00.000Z")

    const index = await store.readIndex()
    expect(index.content).toContain("[User Role](user_role.md) — Staff engineer, prefers TypeScript")
    expect((await store.read("MEMORY.md")).trim()).toBe(index.content.trim())
  })

  it("replaces, inserts, renames, searches, and deletes", async () => {
    await store.create({
      path: "feedback/testing.md",
      fileText: "Use a real database.\nNever mock the database.",
      name: "testing",
      description: "Integration tests hit a real database",
      type: "feedback",
    })

    now = new Date("2026-12-06T00:00:00.000Z")
    const replaced = await store.strReplace({
      path: "feedback/testing.md",
      oldStr: "Never mock the database.",
      newStr: "Never mock the database in integration tests.",
    })
    expect(replaced.replacements).toBe(1)
    expect(await store.read("feedback/testing.md")).toContain(
      "Never mock the database in integration tests.",
    )
    expect(await store.read("feedback/testing.md")).toContain(
      "modified: 2026-12-06T00:00:00.000Z",
    )

    now = new Date("2026-12-07T00:00:00.000Z")
    const original = await store.read("feedback/testing.md")
    const lineCount = original.split("\n").length
    await store.insert({
      path: "feedback/testing.md",
      line: lineCount + 1,
      text: "**Why:** a mocked migration broke production.",
    })
    expect(await store.read("feedback/testing.md")).toContain(
      "**Why:** a mocked migration broke production.",
    )

    await store.rename({ oldPath: "feedback/testing.md", newPath: "feedback/db-tests.md" })
    const index = await store.readIndex()
    expect(index.content).toContain("(feedback/db-tests.md)")
    expect(index.content).not.toContain("(feedback/testing.md)")
    expect(await store.search("migration")).toContain("db-tests.md")

    const entries = await store.list()
    expect(entries).toHaveLength(1)
    expect(entries[0]!.type).toBe("feedback")

    await store.delete("feedback/db-tests.md")
    expect(await store.list()).toHaveLength(0)
    expect((await store.readIndex()).content).not.toContain("db-tests.md")
  })

  it("refuses traversal and non-markdown writes", async () => {
    await expect(
      store.create({ path: "../escape.md", fileText: "nope" }),
    ).rejects.toThrow(/inside the memory directory/)
    await expect(
      store.create({ path: "notes.txt", fileText: "nope" }),
    ).rejects.toThrow(/\.md/)
  })

  it("does not mistake a file named memories.md for the /memories prefix", async () => {
    const result = await store.create({
      path: "memories.md",
      fileText: "A file about memories.",
      description: "Not the root prefix",
    })
    expect(result.relativePath).toBe("memories.md")
    expect(await store.read("/memories/memories.md")).toContain("A file about memories.")
  })

  it("truncates the index at 200 lines and warns", async () => {
    const lines = Array.from({ length: INDEX_MAX_LINES + 5 }, (_, index) => `- [M${index}](m${index}.md) — line ${index}`)
    await store.setIndex(lines.join("\n"))
    const index = await store.readIndex()
    expect(index.lineCount).toBe(INDEX_MAX_LINES + 5)
    expect(index.content.split("\n")).toHaveLength(INDEX_MAX_LINES)
    expect(index.truncated).toBe(true)
    expect(index.warning).toContain("Only part of it was loaded")
  })

  it("warns when a memory exceeds 4 KB", async () => {
    const result = await store.create({
      path: "big.md",
      fileText: "x".repeat(5_000),
      description: "Too big",
      type: "reference",
    })
    expect(result.warnings.join("\n")).toContain("Keep one topic per file")
  })

  it("exposes pinned memories", async () => {
    await store.create({
      path: "pinned.md",
      fileText: "Always run the focused test first.",
      name: "pinned",
      description: "Pinned guidance",
      type: "feedback",
      pinned: true,
    })
    const pinned = await store.pinned()
    expect(pinned).toHaveLength(1)
    expect(pinned[0]!.path).toBe("pinned.md")
    expect(pinned[0]!.content).toContain("Always run the focused test first.")
  })

  it("pins and unpins an existing memory", async () => {
    await store.create({
      path: "toggle.md",
      fileText: "Toggle me.",
      description: "Pin toggle",
    })
    await store.setPinned("toggle.md", true)
    expect((await store.pinned()).map((entry) => entry.path)).toEqual(["toggle.md"])
    await store.setPinned("toggle.md", false)
    expect(await store.pinned()).toHaveLength(0)
  })

  it("supports view ranges", async () => {
    await store.create({
      path: "range.md",
      fileText: "one\ntwo\nthree\nfour",
      description: "Range test",
    })
    const text = await store.read("range.md")
    const lines = text.split("\n")
    const start = lines.indexOf("two") + 1
    expect(await store.read("range.md", [start, start + 1])).toBe("two\nthree")
  })

  it("lets the model edit the index even though it has no frontmatter", async () => {
    await store.create({
      path: "one.md",
      fileText: "One",
      description: "First memory",
    })
    const index = await store.read("MEMORY.md")
    await store.strReplace({
      path: "MEMORY.md",
      oldStr: index.trimEnd(),
      newStr: `${index.trimEnd()}\n- [Manual](manual.md) — manually added`,
    })
    expect(await store.read("MEMORY.md")).toContain("(manual.md)")
  })
})
