import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  expandImports,
  findImportTokens,
  loadInstructions,
  loadLazyInstructions,
  stripHtmlComments,
} from "../src/instructions"

let root: string
let home: string
let project: string
let directory: string
let env: NodeJS.ProcessEnv

async function write(pathname: string, content: string) {
  await mkdir(path.dirname(pathname), { recursive: true })
  await writeFile(pathname, content, "utf8")
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "claude-memory-instructions-"))
  home = path.join(root, "home")
  project = path.join(root, "project")
  directory = path.join(project, "sub")
  env = { CLAUDE_CONFIG_DIR: path.join(home, ".claude") }
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe("instructions", () => {
  it("loads managed/user/project/local/import order and parses rules", async () => {
    await write(
      path.join(home, ".claude", "CLAUDE.md"),
      "# User\n- user rule\n",
    )
    await write(
      path.join(project, "CLAUDE.md"),
      `# Project

@imports/extra.md
@Design\\ Docs/api.md

<!-- hidden maintainer note -->
\`\`\`md
@ignored.md
\`\`\`
`,
    )
    await write(path.join(project, "CLAUDE.local.md"), "# Local project\n")
    await write(path.join(directory, "CLAUDE.local.md"), "# Local sub\n")
    await write(
      path.join(project, "imports", "extra.md"),
      "# Extra\n\n@deep.md\n",
    )
    await write(path.join(project, "imports", "deep.md"), "# Deep\n")
    await write(path.join(project, "Design Docs", "api.md"), "# API docs\n")
    await write(path.join(project, "AGENTS.md"), "# Should not load\n")
    await write(
      path.join(project, ".claude", "rules", "style.md"),
      "# Style\n\nUse two spaces.\n",
    )
    await write(
      path.join(project, ".claude", "rules", "testing.md"),
      `---
paths:
  - "src/**/*.ts"
---

# Testing

Use a real database.
`,
    )

    const loaded = await loadInstructions({
      directory,
      projectRoot: project,
      home,
      env,
      platform: "linux",
    })

    const paths = loaded.files.map((file) => file.path)
    expect(paths).toContain(path.join(home, ".claude", "CLAUDE.md"))
    expect(paths).toContain(path.join(project, "CLAUDE.md"))
    expect(paths).toContain(path.join(project, "CLAUDE.local.md"))
    expect(paths).toContain(path.join(directory, "CLAUDE.local.md"))
    expect(paths).toContain(path.join(project, "imports", "extra.md"))
    expect(paths).toContain(path.join(project, "imports", "deep.md"))
    expect(paths).toContain(path.join(project, "Design Docs", "api.md"))
    expect(paths).not.toContain(path.join(project, "AGENTS.md"))
    expect(paths).not.toContain(path.join(project, "ignored.md"))

    const projectFile = loaded.files.find((file) => file.path === path.join(project, "CLAUDE.md"))!
    expect(projectFile.content).not.toContain("hidden maintainer note")
    expect(projectFile.content).toContain("@ignored.md")
    expect(projectFile.label).toBe("project instructions, checked into the codebase")

    const extra = loaded.files.find((file) => file.path === path.join(project, "imports", "extra.md"))!
    expect(extra.scope).toBe("import")
    expect(extra.label).toContain("imported from")

    const style = loaded.rules.find((rule) => rule.path.endsWith("style.md"))!
    expect(style.paths).toEqual([])
    const testing = loaded.rules.find((rule) => rule.path.endsWith("testing.md"))!
    expect(testing.paths).toEqual(["src/**/*.ts"])
    expect(testing.content).toContain("Use a real database")
    expect(testing.content).not.toContain("paths:")
  })

  it("falls back to AGENTS.md only when no CLAUDE file exists", async () => {
    await write(path.join(project, "AGENTS.md"), "# AGENTS\n\nRoot agents.\n")
    await write(path.join(directory, "AGENTS.md"), "# Nested AGENTS\n")

    const loaded = await loadInstructions({
      directory,
      projectRoot: project,
      home,
      env,
      platform: "linux",
    })
    expect(loaded.files.map((file) => file.path)).toEqual([
      path.join(project, "AGENTS.md"),
      path.join(directory, "AGENTS.md"),
    ])
    expect(loaded.files[0]!.scope).toBe("agents")
  })

  it("loads nested local instructions and matching path-scoped rules on access", async () => {
    await write(
      path.join(home, ".claude", "rules", "all-ts.md"),
      `---
paths: "**/*.ts"
---
# User TS rule
`,
    )
    await write(path.join(directory, "CLAUDE.local.md"), "# Sub local\n")
    await write(
      path.join(directory, ".claude", "rules", "sub.md"),
      `---
paths:
  - "**/*.ts"
---
# Sub rule
`,
    )
    await write(
      path.join(project, ".claude", "rules", "testing.md"),
      `---
paths:
  - "src/**/*.ts"
---
# Project testing rule
`,
    )
    await write(path.join(project, "src", "app.ts"), "export {}\n")
    await write(path.join(directory, "deep", "file.ts"), "export {}\n")

    const lazy = await loadLazyInstructions({
      directory,
      projectRoot: project,
      home,
      env,
      accessedFiles: [
        path.join(project, "src", "app.ts"),
        path.join(directory, "deep", "file.ts"),
      ],
    })

    expect(lazy.files.map((file) => file.path)).toContain(
      path.join(directory, "CLAUDE.local.md"),
    )
    expect(lazy.rules.map((rule) => rule.path)).toContain(
      path.join(project, ".claude", "rules", "testing.md"),
    )
    expect(lazy.rules.map((rule) => rule.path)).toContain(
      path.join(directory, ".claude", "rules", "sub.md"),
    )
    expect(lazy.rules.map((rule) => rule.path)).toContain(
      path.join(home, ".claude", "rules", "all-ts.md"),
    )
  })

  it("refuses project imports outside the working tree and trusted config", async () => {
    const outside = path.join(root, "outside.md")
    await write(outside, "# Outside secret\n")
    await write(path.join(home, ".claude", "shared.md"), "# Shared config\n")
    await write(
      path.join(project, "CLAUDE.md"),
      "@../outside.md\n@~/.claude/shared.md\n",
    )

    const loaded = await loadInstructions({
      directory,
      projectRoot: project,
      home,
      env,
      platform: "linux",
    })
    const paths = loaded.files.map((file) => file.path)
    expect(paths).not.toContain(outside)
    expect(paths).toContain(path.join(home, ".claude", "shared.md"))
  })

  it("loads user instructions and rules from OpenCode's own root in own mode", async () => {
    const ownDir = path.join(home, ".config", "opencode", "claude-memory")
    await write(path.join(home, ".claude", "CLAUDE.md"), "# Claude user\n")
    await write(path.join(home, ".claude", "rules", "claude-only.md"), "# Claude rule\n")
    await write(path.join(ownDir, "CLAUDE.md"), "# OpenCode user\n")
    await write(path.join(ownDir, "rules", "own.md"), "# OpenCode rule\n")
    await write(path.join(project, "CLAUDE.md"), "# Project\n")

    const loaded = await loadInstructions({
      directory,
      projectRoot: project,
      home,
      env,
      platform: "linux",
      storage: "own",
    })
    const paths = loaded.files.map((file) => file.path)
    expect(paths).toContain(path.join(ownDir, "CLAUDE.md"))
    expect(paths).toContain(path.join(project, "CLAUDE.md"))
    expect(paths).not.toContain(path.join(home, ".claude", "CLAUDE.md"))
    expect(loaded.rules.map((rule) => rule.path)).toContain(
      path.join(ownDir, "rules", "own.md"),
    )
    expect(loaded.rules.map((rule) => rule.path)).not.toContain(
      path.join(home, ".claude", "rules", "claude-only.md"),
    )
  })

  it("keeps project imports out of Claude's config root in own mode", async () => {
    const ownDir = path.join(home, ".config", "opencode", "claude-memory")
    await write(path.join(home, ".claude", "shared.md"), "# Claude shared\n")
    await write(path.join(ownDir, "shared.md"), "# OpenCode shared\n")
    await write(
      path.join(project, "CLAUDE.md"),
      "@~/.claude/shared.md\n@~/.config/opencode/claude-memory/shared.md\n",
    )

    const own = await loadInstructions({
      directory,
      projectRoot: project,
      home,
      env,
      platform: "linux",
      storage: "own",
    })
    const ownPaths = own.files.map((file) => file.path)
    expect(ownPaths).toContain(path.join(ownDir, "shared.md"))
    expect(ownPaths).not.toContain(path.join(home, ".claude", "shared.md"))

    const claude = await loadInstructions({
      directory,
      projectRoot: project,
      home,
      env,
      platform: "linux",
    })
    expect(claude.files.map((file) => file.path)).toContain(
      path.join(home, ".claude", "shared.md"),
    )
  })

  it("matches lazy rules from OpenCode's own rules folder in own mode", async () => {
    const ownDir = path.join(home, ".config", "opencode", "claude-memory")
    await write(
      path.join(home, ".claude", "rules", "claude.md"),
      `---
paths: "**/*.ts"
---
# Claude TS rule
`,
    )
    await write(
      path.join(ownDir, "rules", "own.md"),
      `---
paths: "**/*.ts"
---
# OpenCode TS rule
`,
    )
    await write(path.join(project, "src", "app.ts"), "export {}\n")

    const lazy = await loadLazyInstructions({
      directory: project,
      projectRoot: project,
      home,
      env,
      accessedFiles: [path.join(project, "src", "app.ts")],
      storage: "own",
    })
    const rulePaths = lazy.rules.map((rule) => rule.path)
    expect(rulePaths).toContain(path.join(ownDir, "rules", "own.md"))
    expect(rulePaths).not.toContain(path.join(home, ".claude", "rules", "claude.md"))
  })

  it("parses imports safely and stops cycles", async () => {
    const file = path.join(root, "a.md")
    await write(file, "@b.md\n`@inline.md`\n```\n@fenced.md\n```\nuser@example.com\n")
    await write(path.join(root, "b.md"), "@a.md\n")
    await write(path.join(root, "inline.md"), "inline")
    await write(path.join(root, "fenced.md"), "fenced")

    expect(findImportTokens(await import("node:fs/promises").then((fs) => fs.readFile(file, "utf8")))).toEqual([
      "b.md",
    ])
    const imports = await expandImports(await import("node:fs/promises").then((fs) => fs.readFile(file, "utf8")), file, {
      home,
    })
    expect(imports.map((item) => path.basename(item.path))).toEqual(["b.md"])
  })

  it("strips comments outside fences only", () => {
    const stripped = stripHtmlComments("a<!-- hidden -->b\n```\n<!-- keep -->\n```\n")
    expect(stripped).toContain("ab")
    expect(stripped).toContain("<!-- keep -->")
  })
})
