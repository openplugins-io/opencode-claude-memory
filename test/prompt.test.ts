import { describe, expect, it } from "vitest"
import {
  buildAutoMemoryPrompt,
  buildInstructionsPrompt,
  buildMemoryContext,
} from "../src/prompt"
import type { IndexSnapshot } from "../src/auto-memory"
import type { InstructionFile, RuleFile } from "../src/instructions"

const emptyIndex: IndexSnapshot = {
  content: "",
  lineCount: 0,
  byteCount: 0,
  truncated: false,
}

describe("prompt", () => {
  it("builds a Claude-style auto-memory prompt", () => {
    const prompt = buildAutoMemoryPrompt({
      dir: "/home/me/.claude/projects/-p/memory",
      index: {
        content: "- [Testing](testing.md) — real database",
        lineCount: 1,
        byteCount: 40,
        truncated: false,
      },
      pinned: [{ path: "pinned.md", content: "Pinned rule" }],
    })
    expect(prompt).toContain("# auto memory")
    expect(prompt).toContain("persistent, file-based memory system")
    expect(prompt).toContain("## Types of memory")
    expect(prompt).toContain("<name>feedback</name>")
    expect(prompt).toContain("## How to save memories")
    expect(prompt).toContain("## MEMORY.md")
    expect(prompt).toContain("- [Testing](testing.md)")
    expect(prompt).toContain("# Pinned memories (apply to every conversation)")
    expect(prompt).toContain("Pinned rule")
  })

  it("uses Claude instruction labels and de-duplicates native content", () => {
    const files: InstructionFile[] = [
      {
        path: "/p/CLAUDE.md",
        scope: "project",
        label: "project instructions, checked into the codebase",
        content: "# Project\nUse pnpm.",
      },
      {
        path: "/home/.claude/CLAUDE.md",
        scope: "user",
        label: "user's private global instructions for all projects",
        content: "# User\nBe concise.",
      },
    ]
    const rules: RuleFile[] = [
      {
        path: "/p/.claude/rules/style.md",
        scope: "rule",
        label: "project rule",
        content: "# Style\nTwo spaces.",
        paths: [],
        base: "/p",
      },
    ]

    const prompt = buildInstructionsPrompt(files, rules, "native says: # Project\nUse pnpm.")
    expect(prompt).toBeDefined()
    expect(prompt).toContain("Codebase and user instructions are shown below")
    expect(prompt).not.toContain("Use pnpm.")
    expect(prompt).toContain("Be concise.")
    expect(prompt).toContain("Two spaces.")
    expect(prompt).toContain("user's private global instructions for all projects")

    const duplicate = buildInstructionsPrompt(
      files,
      [],
      "# Project\nUse pnpm.\n# User\nBe concise.",
    )
    expect(duplicate).toBeUndefined()
  })

  it("combines instructions and auto memory", () => {
    const block = buildMemoryContext({
      files: [
        {
          path: "/p/CLAUDE.md",
          scope: "project",
          label: "project instructions, checked into the codebase",
          content: "# Project",
        },
      ],
      rules: [],
      alreadyPresent: "",
      autoMemory: {
        dir: "/m",
        index: emptyIndex,
        pinned: [],
      },
    })
    expect(block).toContain("Contents of /p/CLAUDE.md")
    expect(block).toContain("# auto memory")
    expect(block).toContain("Your MEMORY.md is currently empty")
  })

  it("includes the index truncation warning", () => {
    const prompt = buildAutoMemoryPrompt({
      dir: "/m",
      index: {
        content: "- [One](one.md) — one",
        lineCount: 250,
        byteCount: 30_000,
        truncated: true,
        warning: "MEMORY.md is 250 lines (limit: 200).",
      },
      pinned: [],
    })
    expect(prompt).toContain("WARNING: MEMORY.md is 250 lines")
  })
})
