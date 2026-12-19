import { execFile } from "node:child_process"
import { mkdir, readFile, stat, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import { Plugin } from "@opencode/plugin"
import { AutoMemoryStore, MEMORY_MAX_BYTES, PINNED_LIMIT } from "./auto-memory"
import {
  ensureMemoryContent,
  parseFrontmatter,
  titleFromSlug,
  type MemoryType,
} from "./frontmatter"
import {
  loadInstructions,
  loadLazyInstructions,
  type InstructionFile,
  type RuleFile,
} from "./instructions"
import { readMasterSettings, writeMasterSettings, writeMasterStorage } from "./master"
import {
  claudeConfigDir,
  defaultAutoMemoryDir,
  expandHome,
  isInside,
  memoryConfigDir,
  type StorageMode,
} from "./paths"
import { buildMemoryContext } from "./prompt"
import { MemoryRpc, type MemoryFileInfo, type MemoryScope, type MemoryStatus } from "./rpc"
import { loadSettings, writeUserAutoMemoryEnabled } from "./settings"

const execFileAsync = promisify(execFile)
const MAX_SESSION_FILES = 200

const memoryToolInput = {
  type: "object",
  properties: {
    command: {
      type: "string",
      enum: ["view", "create", "str_replace", "insert", "delete", "rename", "list", "search"],
      description: "The memory operation to perform.",
    },
    path: {
      type: "string",
      description:
        "Memory path, relative to the auto-memory directory. `/memories/foo.md`, `foo.md`, and `MEMORY.md` are accepted.",
    },
    file_text: {
      type: "string",
      description: "For create: the complete markdown content, optionally with YAML frontmatter.",
    },
    old_str: { type: "string", description: "For str_replace: exact text to replace." },
    new_str: { type: "string", description: "For str_replace: replacement text." },
    insert_line: {
      type: "integer",
      description: "For insert: 1-based line number at which to insert.",
    },
    insert_text: { type: "string", description: "For insert: text to insert." },
    old_path: { type: "string", description: "For rename: existing memory path." },
    new_path: { type: "string", description: "For rename: new memory path." },
    query: { type: "string", description: "For search: text to search for." },
    name: {
      type: "string",
      description: "Optional short kebab-case memory name. Defaults to the file name.",
    },
    description: {
      type: "string",
      description: "Optional one-line summary used in MEMORY.md and recall.",
    },
    type: {
      type: "string",
      enum: ["user", "feedback", "project", "reference"],
      description: "Optional Claude memory type.",
    },
    pinned: {
      type: "boolean",
      description: "Optional. Pin at most four memories that should apply to every conversation.",
    },
    view_range: {
      type: "array",
      items: { type: "integer" },
      minItems: 2,
      maxItems: 2,
      description: "For view: optional [start, end] line range.",
    },
  },
  required: ["command"],
  additionalProperties: false,
} as const

interface LazyState {
  accessed: Set<string>
  files: Map<string, InstructionFile>
  rules: Map<string, RuleFile>
}

interface Runtime {
  directory: string
  projectRoot: string
  home: string
  env: NodeJS.ProcessEnv
  lazy: Map<string, LazyState>
  toolIDs: Set<string>
}

export default Plugin.define({
  id: "claude-memory",
  async setup(ctx) {
    const directory = path.resolve(String(ctx.location.directory))
    const projectRoot = path.resolve(String(ctx.location.project.canonical || ctx.location.directory))
    const home = homedir()
    const env = process.env
    const master = await readMasterSettings({ home, env })
    let masterEnabled = master.enabled
    let storageMode: StorageMode = master.storage
    const runtime: Runtime = {
      directory,
      projectRoot,
      home,
      env,
      lazy: new Map(),
      toolIDs: new Set(),
    }

    const settingsFor = () =>
      loadSettings({
        directory,
        projectRoot,
        home,
        env,
        platform: process.platform,
        storage: storageMode,
      })

    const autoMemoryDirFor = async (): Promise<{
      enabled: boolean
      dir: string
      directorySource?: string
    }> => {
      const settings = await settingsFor()
      const dir =
        settings.directory ??
        defaultAutoMemoryDir({ projectRoot, home, env, storage: storageMode })
      return {
        enabled: settings.enabled,
        dir,
        ...(settings.directorySource ? { directorySource: settings.directorySource } : {}),
      }
    }

    const resolveScope = async (input: MemoryScope = {}) => {
      let targetDirectory = input.directory?.trim()
      if (!targetDirectory) {
        try {
          const sessions = await ctx.session.list({ limit: 50 })
          const recent = [...sessions.data]
            .filter((session) => !session.time.archived && session.location?.directory)
            .sort((a, b) => (b.time.updated ?? 0) - (a.time.updated ?? 0))[0]
          targetDirectory = recent?.location.directory
        } catch {
          targetDirectory = undefined
        }
      }
      const resolvedDirectory = path.resolve(
        String(targetDirectory ?? ctx.location.directory),
      )
      const canonical = String(ctx.location.project.canonical)
      const resolvedProject = path.resolve(
        String(
          input.projectRoot?.trim() ||
            (isInside(canonical, resolvedDirectory) ? canonical : resolvedDirectory),
        ),
      )
      return { directory: resolvedDirectory, projectRoot: resolvedProject }
    }

    const memoryStatus = async (input: MemoryScope = {}): Promise<MemoryStatus> => {
      const scope = await resolveScope(input)
      const currentMaster = await readMasterSettings({ home, env })
      const activeStorage = currentMaster.storage
      const settings = await loadSettings({
        directory: scope.directory,
        projectRoot: scope.projectRoot,
        home,
        env,
        platform: process.platform,
        storage: activeStorage,
      })
      const autoDir =
        settings.directory ??
        defaultAutoMemoryDir({
          projectRoot: scope.projectRoot,
          home,
          env,
          storage: activeStorage,
        })
      let files: MemoryFileInfo[] = []
      let index = { lineCount: 0, byteCount: 0, truncated: false }
      let error: string | null = null

      try {
        const store = new AutoMemoryStore({ dir: autoDir })
        await store.ensureDir()
        files = (await store.list()).map((entry) => ({
          path: entry.relativePath,
          name: entry.name,
          description: entry.description,
          type: entry.type ?? null,
          pinned: entry.pinned,
          modified: entry.modified ?? null,
          size: entry.size,
        }))
        const snapshot = await store.readIndex()
        index = {
          lineCount: snapshot.lineCount,
          byteCount: snapshot.byteCount,
          truncated: snapshot.truncated,
        }
      } catch (cause) {
        error = errorText(cause)
      }

      return {
        directory: scope.directory,
        projectRoot: scope.projectRoot,
        memoryDir: autoDir,
        indexPath: path.join(autoDir, "MEMORY.md"),
        storageMode: activeStorage,
        enabled: currentMaster.enabled,
        autoMemoryEnabled: settings.enabled,
        autoMemorySource: settings.enabledSource ?? null,
        masterSettingsPath: currentMaster.path,
        settingsPath: path.join(settings.configDir, "settings.json"),
        claudeSettingsPath: path.join(claudeConfigDir(env, home), "settings.json"),
        memoryCount: files.length,
        indexLines: index.lineCount,
        indexBytes: index.byteCount,
        indexTruncated: index.truncated,
        files,
        error,
        masterDegraded: currentMaster.degraded ?? null,
      }
    }

    let emitChanged: () => Promise<void> = async () => {}

    const applyMaster = async (enabled: boolean): Promise<void> => {
      await writeMasterSettings(enabled, { home, env, storage: storageMode })
      masterEnabled = enabled
      await Promise.allSettled([ctx.tool.reload(), ctx.command.reload()])
      await emitChanged()
    }

    const applyStorage = async (storage: StorageMode): Promise<void> => {
      await writeMasterStorage(storage, { home, env })
      storageMode = storage
      await emitChanged()
    }

    // Create the auto-memory directory on load, like Claude Code.
    try {
      const auto = await autoMemoryDirFor()
      if (auto.enabled) await mkdir(auto.dir, { recursive: true })
      console.log(
        `[claude-memory] loaded for ${directory}; master ${masterEnabled ? "on" : "off"}; storage ${storageMode}; auto memory ${auto.enabled ? "on" : "off"} at ${auto.dir}`,
      )
    } catch (error) {
      console.warn("[claude-memory] could not prepare the auto-memory directory:", error)
    }

    const lazyFor = (sessionID: string): LazyState => {
      let state = runtime.lazy.get(sessionID)
      if (!state) {
        state = { accessed: new Set(), files: new Map(), rules: new Map() }
        runtime.lazy.set(sessionID, state)
      }
      return state
    }

    // Instruction files discovered on demand: nested CLAUDE.md, CLAUDE.local.md,
    // and path-scoped rules. OpenCode already handles nested CLAUDE.md/AGENTS.md,
    // so the context builder de-duplicates by content.
    const toolHook = await ctx.tool.hook("execute.after", async (event) => {
      if (!masterEnabled) return
      if (event.status !== "completed") return
      if (event.tool === "memory" || event.tool.startsWith("memory_")) return
      if (!["read", "write", "edit", "patch", "list", "glob", "grep"].includes(event.tool)) return

      const candidates = extractPaths(event.input, directory)
      if (candidates.length === 0) return

      // Claude stamps provenance on memories written with the normal file
      // tools. Do the same so both tool paths produce identical files.
      if (event.tool === "write" || event.tool === "edit" || event.tool === "patch") {
        try {
          const auto = await autoMemoryDirFor()
          if (auto.enabled) {
            const store = new AutoMemoryStore({ dir: auto.dir, sessionID: String(event.sessionID) })
            for (const candidate of candidates) {
              if (!isInside(auto.dir, candidate) || !candidate.endsWith(".md")) continue
              if (candidate === store.indexPath) {
                const index = await store.readIndex()
                if (index.warning) appendToolWarning(event, index.warning)
                continue
              }
              const content = await readFile(candidate, "utf8")
              if (!parseFrontmatter(content).hasFrontmatter) continue
              const stamped = ensureMemoryContent({
                fileText: content,
                sessionID: String(event.sessionID),
                fallbackName: path.basename(candidate, ".md"),
                now: new Date(),
              })
              if (stamped !== content) await writeFile(candidate, stamped, "utf8")
              if (Buffer.byteLength(stamped, "utf8") > MEMORY_MAX_BYTES) {
                appendToolWarning(
                  event,
                  `This memory is ${Buffer.byteLength(stamped, "utf8")} bytes; Claude recall shows only the first ${MEMORY_MAX_BYTES} bytes. Split it into one topic per file.`,
                )
              }
            }
          }
        } catch (error) {
          console.warn("[claude-memory] could not stamp a memory written with file tools:", error)
        }
      }

      const state = lazyFor(String(event.sessionID))
      for (const candidate of candidates) {
        if (state.accessed.size >= MAX_SESSION_FILES) break
        state.accessed.add(candidate)
      }

      try {
        const lazy = await loadLazyInstructions({
          directory,
          projectRoot,
          home,
          env,
          accessedFiles: state.accessed,
          storage: storageMode,
        })
        state.files.clear()
        state.rules.clear()
        for (const file of lazy.files) state.files.set(file.path, file)
        for (const rule of lazy.rules) state.rules.set(`${rule.path}\0${rule.paths.join(",")}`, rule)
      } catch (error) {
        console.warn("[claude-memory] could not load nested memory:", error)
      }
    })

    // Inject the memory block into every agent-loop request. Title/generate
    // requests use different hooks and are deliberately left alone.
    const contextHook = await ctx.session.hook("context", async (event) => {
      if (!masterEnabled) return
      try {
        const systemText = event.system
          .map((part) => (part.type === "text" ? part.text : ""))
          .join("\n\n")

        const instructions = await loadInstructions({
          directory,
          projectRoot,
          home,
          env,
          platform: process.platform,
          storage: storageMode,
        })
        const state = runtime.lazy.get(String(event.sessionID))
        const files = mergeByPath(instructions.files, state?.files.values() ?? [])
        const launchRules = instructions.rules.filter((rule) => rule.paths.length === 0)
        const rules = mergeRules(launchRules, state?.rules.values() ?? [])

        const auto = await autoMemoryDirFor()
        let autoMemory
        if (auto.enabled) {
          const store = new AutoMemoryStore({ dir: auto.dir, sessionID: String(event.sessionID) })
          await store.ensureDir()
          const [index, pinned] = await Promise.all([
            store.readIndex(),
            store.pinned(PINNED_LIMIT),
          ])
          autoMemory = { dir: auto.dir, index, pinned }
        }

        const block = buildMemoryContext({
          files,
          rules,
          alreadyPresent: systemText,
          ...(autoMemory ? { autoMemory } : {}),
        })
        if (block) event.system.push({ type: "text", text: block })
      } catch (error) {
        console.warn("[claude-memory] could not assemble memory context:", error)
      }
    })

    // Claude's `#` shortcut: a prompt beginning with "# " is a request to save
    // that note to memory, not a normal task.
    const promptHook = await ctx.session.hook("prompt", (event) => {
      if (!masterEnabled) return
      const text = event.prompt.text ?? ""
      const match = text.match(/^#\s+([\s\S]+)$/)
      if (!match) return
      const note = match[1]!.trim()
      if (!note) return
      event.prompt.text = [
        "Save the following note to persistent auto memory using the memory tool.",
        "Choose the best type (user, feedback, project, or reference), write one focused topic file with frontmatter, add it to MEMORY.md, then reply briefly that it was saved.",
        "",
        note,
      ].join("\n")
    })

    const toolRegistration = await ctx.tool.transform((editor) => {
      if (!masterEnabled) return
      editor.add({
        name: "memory",
        description:
          "Persistent Claude-compatible auto memory for this project. " +
          "Files live in the active memory directory (see /memory status or Settings → Memory). " +
          "Use it to view, create, replace, insert, delete, rename, list, or search memories. " +
          "MEMORY.md is the one-line index loaded every session; keep it concise.",
        input: memoryToolInput,
        options: { codemode: true },
        execute: async (raw, context) => {
          if (!masterEnabled) {
            return {
              content:
                "Memory is stopped. Turn it on in Settings → Memory.",
            }
          }
          const input = raw as Record<string, unknown>
          const command = String(input.command ?? "")
          const sessionID = String(context.sessionID)
          const { enabled, dir } = await autoMemoryDirFor()
          if (!enabled) {
            return {
              content:
                "Auto memory is disabled. The user can enable it with /memory on. " +
                "CLAUDE.md instruction memory is still active.",
            }
          }

          try {
            const store = new AutoMemoryStore({ dir, sessionID })
            await store.ensureDir()
            const pathArg = optionalString(input.path)
            switch (command) {
              case "view": {
                if (!pathArg) return { content: await store.listText() }
                const range = Array.isArray(input.view_range)
                  ? (input.view_range as [number, number])
                  : undefined
                return { content: await store.read(pathArg, range) }
              }
              case "list":
                return { content: await store.listText() }
              case "search": {
                const query = optionalString(input.query)
                if (!query) return { content: "Error: search requires query" }
                return { content: await store.search(query) }
              }
              case "create": {
                const fileText = optionalString(input.file_text)
                if (!pathArg || fileText === undefined) {
                  return { content: "Error: create requires path and file_text" }
                }
                const result = await store.create({
                  path: pathArg,
                  fileText,
                  name: optionalString(input.name),
                  description: optionalString(input.description),
                  type: memoryType(input.type),
                  pinned: typeof input.pinned === "boolean" ? input.pinned : undefined,
                })
                return { content: resultText(`Created ${result.relativePath}`, result.warnings) }
              }
              case "str_replace": {
                const oldStr = optionalString(input.old_str)
                const newStr = optionalString(input.new_str)
                if (!pathArg || oldStr === undefined || newStr === undefined) {
                  return { content: "Error: str_replace requires path, old_str, and new_str" }
                }
                const result = await store.strReplace({
                  path: pathArg,
                  oldStr,
                  newStr,
                })
                return {
                  content: resultText(
                    `Updated ${result.relativePath} (${result.replacements} replacement${result.replacements === 1 ? "" : "s"})`,
                    result.warnings,
                  ),
                }
              }
              case "insert": {
                const line = Number(input.insert_line)
                const text = optionalString(input.insert_text)
                if (!pathArg || !Number.isInteger(line) || text === undefined) {
                  return { content: "Error: insert requires path, insert_line, and insert_text" }
                }
                const result = await store.insert({ path: pathArg, line, text })
                return { content: resultText(`Updated ${result.relativePath}`, result.warnings) }
              }
              case "delete": {
                if (!pathArg) return { content: "Error: delete requires path" }
                const result = await store.delete(pathArg)
                return { content: `Deleted ${result.relativePath}` }
              }
              case "rename": {
                const oldPath = optionalString(input.old_path)
                const newPath = optionalString(input.new_path)
                if (!oldPath || !newPath) {
                  return { content: "Error: rename requires old_path and new_path" }
                }
                const result = await store.rename({ oldPath, newPath })
                return {
                  content: resultText(`Renamed to ${result.relativePath}`, result.warnings),
                }
              }
              default:
                return { content: `Error: unknown memory command "${command}"` }
            }
          } catch (error) {
            return { content: `Error: ${error instanceof Error ? error.message : String(error)}` }
          }
        },
      })
    })

    const existingCommands = new Set(
      (await ctx.command.list()).data.map((command) => command.name),
    )

    const commandRegistration = await ctx.command.transform((editor) => {
      if (!masterEnabled) return
      if (!existingCommands.has("memory")) {
        editor.add({
          name: "memory",
          description:
            "Browse Claude memory files, show auto-memory status, toggle auto memory, or open a memory file.",
          execute: async ({ sessionID, prompt }) => {
            const raw = (prompt.text ?? "").trim()
            const args = raw.replace(/^\/memory\b\s*/i, "").trim()
            const reply = (text: string) =>
              ctx.session.synthetic({ sessionID, text, description: "Claude memory" })
            try {
              const auto = await autoMemoryDirFor()
              const store = new AutoMemoryStore({ dir: auto.dir, sessionID: String(sessionID) })
              const settings = await settingsFor()
              const lower = args.toLowerCase()

              if (lower === "on" || lower === "enable") {
                const settingsPath = await writeUserAutoMemoryEnabled({
                  enabled: true,
                  home,
                  env,
                  storage: storageMode,
                })
                await store.ensureDir()
                await reply(`Auto memory enabled in ${settingsPath}.\nDirectory: ${auto.dir}`)
                return
              }
              if (lower === "off" || lower === "disable") {
                const settingsPath = await writeUserAutoMemoryEnabled({
                  enabled: false,
                  home,
                  env,
                  storage: storageMode,
                })
                await reply(`Auto memory disabled in ${settingsPath}. CLAUDE.md files still load.`)
                return
              }
              if (lower === "toggle") {
                const next = !settings.enabled
                const settingsPath = await writeUserAutoMemoryEnabled({
                  enabled: next,
                  home,
                  env,
                  storage: storageMode,
                })
                if (next) await store.ensureDir()
                await reply(`Auto memory ${next ? "enabled" : "disabled"} in ${settingsPath}.`)
                return
              }
              if (lower === "stop" || lower === "pause") {
                await reply("Claude memory stopped. Turn it back on in Settings → Memory.")
                await applyMaster(false)
                return
              }

              if (lower.startsWith("search ")) {
                const query = args.slice("search ".length).trim()
                await reply(await store.search(query))
                return
              }

              if (lower === "status" || lower === "list" || lower === "") {
                const locations = await memoryLocations({
                  directory,
                  projectRoot,
                  home,
                  env,
                  autoDir: auto.dir,
                  storage: storageMode,
                })
                const discovered = await loadInstructions({
                  directory,
                  projectRoot,
                  home,
                  env,
                  platform: process.platform,
                  storage: storageMode,
                })
                const stats = auto.enabled ? await store.stats() : undefined
                const lines = ["# Claude memory", ""]
                lines.push(
                  `Storage: ${
                    storageMode === "own"
                      ? "OpenCode (separate from Claude Code)"
                      : "Claude Code (shared)"
                  }`,
                )
                lines.push(`Auto memory: ${auto.enabled ? "on" : "off"}`)
                lines.push(`Directory: ${auto.dir}`)
                lines.push(`Settings: ${path.join(settings.configDir, "settings.json")}`)
                if (settings.directorySource) lines.push(`Directory setting: ${settings.directorySource}`)
                if (stats) {
                  lines.push(
                    `Files: ${stats.files}; index: ${stats.index.lineCount} lines / ${stats.index.byteCount} bytes${stats.index.truncated ? " (truncated)" : ""}`,
                  )
                }
                lines.push("", "## Loaded instruction files")
                if (discovered.files.length === 0) {
                  lines.push("(none)")
                } else {
                  for (const file of discovered.files) {
                    lines.push(`- ${file.path} (${file.label})`)
                  }
                }
                const unscopedRules = discovered.rules.filter((rule) => rule.paths.length === 0)
                if (unscopedRules.length > 0) {
                  lines.push("", "## Loaded project rules")
                  for (const rule of unscopedRules) lines.push(`- ${rule.path}`)
                }
                lines.push("", "## Instruction file locations")
                for (const location of locations) {
                  lines.push(`- ${location.exists ? "present" : "missing"} — ${location.label}: ${location.path}`)
                }
                lines.push("", "## Auto-memory files")
                if (!auto.enabled) {
                  lines.push("(auto memory is off)")
                } else {
                  const entries = await store.list()
                  if (entries.length === 0) lines.push("(none yet)")
                  for (const entry of entries) {
                    lines.push(
                      `- ${entry.relativePath}${entry.type ? ` (${entry.type})` : ""}${entry.pinned ? " [pinned]" : ""} — ${entry.description || titleFromSlug(entry.name)}`,
                    )
                  }
                }
                lines.push("", "Use /memory open [user|project|local|auto|path] to edit a file.")
                await reply(lines.join("\n"))
                return
              }

              if (lower === "open" || lower.startsWith("open ")) {
                const target = args.slice(4).trim() || "auto"
                const pathname = await resolveMemoryTarget({
                  target,
                  directory,
                  projectRoot,
                  autoDir: auto.dir,
                  configDir: memoryConfigDir(storageMode, env, home),
                })
                await mkdir(path.dirname(pathname), { recursive: true })
                if (target !== "auto" && pathname.endsWith(".md")) {
                  await ensureFile(pathname)
                }
                const message = await openPath(pathname)
                await reply(`Opened ${pathname}${message ? ` (${message})` : ""}`)
                return
              }

              // A bare path opens that memory; anything else is an error.
              if (args && !args.includes(" ")) {
                const pathname = path.isAbsolute(expandHome(args, home))
                  ? path.normalize(expandHome(args, home))
                  : path.resolve(directory, expandHome(args, home))
                await ensureFile(pathname)
                const message = await openPath(pathname)
                await reply(`Opened ${pathname}${message ? ` (${message})` : ""}`)
                return
              }

              await reply(
                [
                  "Usage: /memory [status|list|on|off|toggle|stop|search <query>|open [user|project|local|auto|path]]",
                  `Auto memory: ${auto.enabled ? "on" : "off"} — ${auto.dir}`,
                ].join("\n"),
              )
            } catch (error) {
              await reply(`Memory error: ${error instanceof Error ? error.message : String(error)}`)
            }
          },
        })
      }

      if (!existingCommands.has("remember")) {
        editor.add({
          name: "remember",
          description: "Save a note to Claude auto memory.",
          execute: async ({ sessionID, prompt, delivery }) => {
            const note = (prompt.text ?? "").replace(/^\/remember\b\s*/i, "").trim()
            if (!note) {
              await ctx.session.synthetic({
                sessionID,
                text: "Usage: /remember <something to remember>",
                description: "Claude memory",
              })
              return
            }
            await ctx.session.prompt({
              sessionID,
              delivery,
              text: [
                "Save the following note to persistent auto memory using the memory tool.",
                "Choose the best type, write one focused topic file with frontmatter, add it to MEMORY.md, then reply briefly.",
                "",
                note,
              ].join("\n"),
            })
          },
        })
      }

      if (!existingCommands.has("claude-init")) {
        editor.add({
          name: "claude-init",
          description: "Analyze this codebase and create or improve CLAUDE.md.",
          execute: async ({ sessionID, prompt, delivery }) => {
            await ctx.session.prompt({
              sessionID,
              delivery,
              text: [
                "Analyze this codebase and create or improve the project's CLAUDE.md.",
                "",
                `Working directory: ${directory}`,
                "",
                "Read the existing CLAUDE.md first if it exists, then explore the repository enough to write a concise, useful memory file (target under 200 lines).",
                "Include: the build/typecheck/test/lint commands actually used, high-level architecture and where key code lives, coding conventions that are not obvious from a single file, required environment setup, and any gotchas a new contributor would hit.",
                "Do not invent commands. Verify them against package files, Makefiles, CI, or docs.",
                "If CLAUDE.md already exists, suggest and apply improvements rather than overwriting its good content.",
                "Write the file to CLAUDE.md in the working directory, then summarize what changed.",
                ...(prompt.text ? ["", `Additional user instructions: ${prompt.text}`] : []),
              ].join("\n"),
            })
          },
        })
      }
    })

    const rpcRegistration = await ctx.rpc.register(MemoryRpc, {
      status: async (input) => memoryStatus(input as MemoryScope),
      setEnabled: async (input, context) => {
        const value = input as MemoryScope & { enabled: boolean }
        try {
          await applyMaster(value.enabled)
          return await memoryStatus(value)
        } catch (error) {
          return context.error("write_failed", errorText(error), { message: errorText(error) })
        }
      },
      setAutoMemory: async (input, context) => {
        const value = input as MemoryScope & { enabled: boolean }
        try {
          await writeUserAutoMemoryEnabled({
            enabled: value.enabled,
            home,
            env,
            storage: storageMode,
          })
          const next = await memoryStatus(value)
          await emitChanged()
          return next
        } catch (error) {
          return context.error("write_failed", errorText(error), { message: errorText(error) })
        }
      },
      setStorage: async (input, context) => {
        const value = input as MemoryScope & { storage: StorageMode }
        try {
          await applyStorage(value.storage)
          return await memoryStatus(value)
        } catch (error) {
          return context.error("write_failed", errorText(error), { message: errorText(error) })
        }
      },
      delete: async (input, context) => {
        const value = input as MemoryScope & { path: string }
        try {
          const scope = await resolveScope(value)
          const settings = await loadSettings({
            directory: scope.directory,
            projectRoot: scope.projectRoot,
            home,
            env,
            platform: process.platform,
            storage: storageMode,
          })
          const autoDir =
            settings.directory ??
            defaultAutoMemoryDir({
              projectRoot: scope.projectRoot,
              home,
              env,
              storage: storageMode,
            })
          const store = new AutoMemoryStore({ dir: autoDir })
          await store.delete(value.path)
          const next = await memoryStatus(value)
          await emitChanged()
          return next
        } catch (error) {
          return context.error("file_error", errorText(error), { message: errorText(error) })
        }
      },
      pin: async (input, context) => {
        const value = input as MemoryScope & { path: string; pinned: boolean }
        try {
          const scope = await resolveScope(value)
          const settings = await loadSettings({
            directory: scope.directory,
            projectRoot: scope.projectRoot,
            home,
            env,
            platform: process.platform,
            storage: storageMode,
          })
          const autoDir =
            settings.directory ??
            defaultAutoMemoryDir({
              projectRoot: scope.projectRoot,
              home,
              env,
              storage: storageMode,
            })
          const store = new AutoMemoryStore({ dir: autoDir })
          await store.setPinned(value.path, value.pinned)
          const next = await memoryStatus(value)
          await emitChanged()
          return next
        } catch (error) {
          return context.error("file_error", errorText(error), { message: errorText(error) })
        }
      },
    })

    emitChanged = async () => {
      await rpcRegistration.events.emit("changed", {})
    }

    return async () => {
      await Promise.allSettled([
        toolHook.dispose(),
        contextHook.dispose(),
        promptHook.dispose(),
        toolRegistration.dispose(),
        commandRegistration.dispose(),
        rpcRegistration.dispose(),
      ])
      runtime.lazy.clear()
    }
  },
})

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined
}

function memoryType(value: unknown): MemoryType | undefined {
  return value === "user" || value === "feedback" || value === "project" || value === "reference"
    ? value
    : undefined
}

function resultText(headline: string, warnings: string[]): string {
  return warnings.length > 0
    ? `${headline}\n\nWarnings:\n${warnings.map((warning) => `- ${warning}`).join("\n")}`
    : headline
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message
    if (typeof message === "string") return message
  }
  return String(error)
}

function appendToolWarning(
  event: { result?: { content?: unknown } },
  warning: string,
): void {
  const result = event.result
  if (!result) return
  const text = `Memory warning: ${warning}`
  if (typeof result.content === "string") {
    result.content = `${result.content}\n\n${text}`
  } else if (Array.isArray(result.content)) {
    result.content = [...result.content, { type: "text", text }]
  } else {
    result.content = [{ type: "text", text }]
  }
}

function extractPaths(input: unknown, directory: string): string[] {
  const found = new Set<string>()

  const visit = (value: unknown, key: string, depth: number) => {
    if (depth > 4 || found.size >= 30) return
    if (typeof value === "string") {
      if (/^(file_?path|filepath|path|directory|dir|file|filename|files|old_?path|new_?path)$/i.test(key)) {
        if (value.trim() && !value.includes("\n") && value.length < 4096) {
          const resolved = path.isAbsolute(value) ? path.normalize(value) : path.resolve(directory, value)
          found.add(resolved)
        }
      }
      return
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item, key, depth + 1)
      return
    }
    if (value && typeof value === "object") {
      for (const [childKey, child] of Object.entries(value)) {
        visit(child, childKey, depth + 1)
      }
    }
  }

  visit(input, "", 0)
  return Array.from(found)
}

function mergeByPath(
  base: readonly InstructionFile[],
  extra: Iterable<InstructionFile>,
): InstructionFile[] {
  const byPath = new Map<string, InstructionFile>()
  for (const file of base) byPath.set(file.path, file)
  for (const file of extra) byPath.set(file.path, file)
  return Array.from(byPath.values())
}

function mergeRules(base: readonly RuleFile[], extra: Iterable<RuleFile>): RuleFile[] {
  const byPath = new Map<string, RuleFile>()
  for (const rule of base) byPath.set(rule.path, rule)
  for (const rule of extra) byPath.set(rule.path, rule)
  return Array.from(byPath.values())
}

async function memoryLocations(input: {
  directory: string
  projectRoot: string
  home: string
  env: NodeJS.ProcessEnv
  autoDir: string
  storage?: StorageMode
}): Promise<Array<{ label: string; path: string; exists: boolean }>> {
  const configDir = memoryConfigDir(input.storage, input.env, input.home)
  const candidates = [
    { label: "user", path: path.join(configDir, "CLAUDE.md") },
    { label: "project", path: path.join(input.directory, "CLAUDE.md") },
    { label: "project", path: path.join(input.directory, ".claude", "CLAUDE.md") },
    { label: "local", path: path.join(input.directory, "CLAUDE.local.md") },
    { label: "user rules", path: path.join(configDir, "rules") },
    { label: "project rules", path: path.join(input.projectRoot, ".claude", "rules") },
    { label: "auto memory", path: input.autoDir },
    { label: "auto memory index", path: path.join(input.autoDir, "MEMORY.md") },
  ]
  return Promise.all(
    candidates.map(async (candidate) => ({
      ...candidate,
      exists: await exists(candidate.path),
    })),
  )
}

async function resolveMemoryTarget(input: {
  target: string
  directory: string
  projectRoot: string
  autoDir: string
  configDir: string
}): Promise<string> {
  switch (input.target.toLowerCase()) {
    case "user":
      return path.join(input.configDir, "CLAUDE.md")
    case "project":
      return path.join(input.directory, "CLAUDE.md")
    case "local":
      return path.join(input.directory, "CLAUDE.local.md")
    case "auto":
    case "auto-memory":
    case "memory":
      return input.autoDir
    default:
      return path.isAbsolute(input.target)
        ? path.normalize(input.target)
        : path.resolve(input.directory, input.target)
  }
}

async function exists(pathname: string): Promise<boolean> {
  try {
    await stat(pathname)
    return true
  } catch {
    return false
  }
}

async function ensureFile(pathname: string): Promise<void> {
  if (await exists(pathname)) return
  if (!pathname.endsWith(".md")) return
  await mkdir(path.dirname(pathname), { recursive: true })
  await (await import("node:fs/promises")).writeFile(pathname, "", "utf8")
}

async function openPath(pathname: string): Promise<string | undefined> {
  const platform = process.platform
  const command = platform === "darwin" ? "open" : platform === "win32" ? "cmd" : "xdg-open"
  const args =
    platform === "darwin"
      ? pathname.endsWith(".md")
        ? ["-t", pathname]
        : [pathname]
      : platform === "win32"
        ? ["/c", "start", "", pathname]
        : [pathname]
  try {
    await execFileAsync(command, args, { timeout: 5000 })
    return undefined
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}
