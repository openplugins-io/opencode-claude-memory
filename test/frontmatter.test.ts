import { describe, expect, it } from "vitest"
import {
  ensureMemoryContent,
  indexLine,
  memoryMeta,
  parseFrontmatter,
  stampModified,
  upsertIndexLine,
} from "../src/frontmatter"

describe("frontmatter", () => {
  it("parses Claude memory frontmatter", () => {
    const parsed = parseFrontmatter(`---
name: user-role
description: "A user fact"
metadata:
  type: user
  node_type: memory
---

Body`)
    expect(parsed.hasFrontmatter).toBe(true)
    expect(parsed.body).toBe("Body")
    expect(parsed.attributes.name).toBe("user-role")
    expect((parsed.attributes.metadata as Record<string, unknown>).type).toBe("user")
  })

  it("adds Claude provenance to a new memory", () => {
    const content = ensureMemoryContent({
      fileText: "Prefers pnpm over npm.",
      name: "Package Manager",
      description: "Use pnpm",
      type: "feedback",
      sessionID: "ses_123",
      now: new Date("2026-12-05T00:00:00.000Z"),
    })
    expect(content).toContain("name: package-manager")
    expect(content).toContain("description: Use pnpm")
    expect(content).toContain("type: feedback")
    expect(content).toContain("node_type: memory")
    expect(content).toContain("originSessionId: ses_123")
    expect(content).toContain("modified: 2026-12-05T00:00:00.000Z")
    expect(content.endsWith("Prefers pnpm over npm.")).toBe(true)
  })

  it("adds provenance to an existing memory that predates it", () => {
    const existing = `---
name: old-memory
description: Written elsewhere
metadata:
  type: project
---

Body`
    const stamped = ensureMemoryContent({
      fileText: existing,
      sessionID: "ses_new",
      fallbackName: "old-memory",
      now: new Date("2026-12-05T01:02:03.000Z"),
    })
    expect(stamped).toContain("type: project")
    expect(stamped).toContain("node_type: memory")
    expect(stamped).toContain("originSessionId: ses_new")
    expect(stamped).toContain("modified: 2026-12-05T01:02:03.000Z")
    expect(stamped).toContain("Body")
  })

  it("only updates the modified line and preserves the rest", () => {
    const original = `---
name: style
description: Keep it
metadata:
  type: feedback
  custom: yes
---

Line one
Line two`
    const updated = stampModified(original, new Date("2027-01-01T00:00:00.000Z"))
    expect(updated).toContain("custom: yes")
    expect(updated).toContain("modified: 2027-01-01T00:00:00.000Z")
    expect(updated).toContain("Line one\nLine two")
    expect(updated.match(/modified:/g)).toHaveLength(1)
  })

  it("reads memory metadata", () => {
    const meta = memoryMeta(`---
name: testing
description: Real database tests
metadata:
  type: feedback
  pinned: true
---

Body`)
    expect(meta).toMatchObject({
      name: "testing",
      description: "Real database tests",
      type: "feedback",
      pinned: true,
    })
  })

  it("builds and upserts index lines without duplicates", () => {
    const line = indexLine("testing.md", "Testing", "Use a real database")
    expect(line).toBe("- [Testing](testing.md) — Use a real database")
    const first = upsertIndexLine("", "testing.md", line)
    const second = upsertIndexLine(first, "testing.md", line)
    expect(second.match(/\(testing\.md\)/g)).toHaveLength(1)
  })
})
