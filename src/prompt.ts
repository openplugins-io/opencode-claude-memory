import type { IndexSnapshot } from "./auto-memory"
import type { InstructionFile, RuleFile } from "./instructions"

export const MEMORY_TYPES = ["user", "feedback", "project", "reference"] as const

const PREAMBLE =
  "Codebase and user instructions are shown below. Be sure to adhere to these instructions. IMPORTANT: These instructions OVERRIDE any default behavior and you MUST follow them exactly as written."

const TYPES_GUIDE = `## Types of memory

There are several discrete types of memory that you can store in your memory system:

<types>
<type>
    <name>user</name>
    <description>Contain information about the user's role, goals, responsibilities, and knowledge. Great user memories help you tailor your future behavior to the user's preferences and perspective. Your goal in reading and writing these memories is to build up an understanding of who the user is and how you can be most helpful to them specifically. For example, you should collaborate with a senior software engineer differently than a student who is coding for the very first time. Keep in mind, that the aim here is to be helpful to the user. Avoid writing memories about the user that could be viewed as a negative judgement or that are not relevant to the work you're trying to accomplish together.</description>
    <when_to_save>When you learn any details about the user's role, preferences, responsibilities, or knowledge</when_to_save>
    <how_to_use>When your work should be informed by the user's profile or perspective. For example, if the user is asking you to explain a part of the code, you should answer that question in a way that is tailored to the specific details that they will find most valuable or that helps them build their mental model in relation to domain knowledge they already have.</how_to_use>
    <examples>
    user: I'm a data scientist investigating what logging we have in place
    assistant: [saves private user memory: user is a data scientist, currently focused on observability/logging]

    user: I've been writing Go for ten years but this is my first time touching the React side of this repo
    assistant: [saves private user memory: deep Go expertise, new to React and this project's frontend — frame frontend explanations in terms of backend analogues]
    </examples>
</type>
<type>
    <name>feedback</name>
    <description>Guidance the user has given you about how to approach work — both what to avoid and what to keep doing. These are a very important type of memory to read and write as they allow you to remain coherent and responsive to the way you should approach work in the project. Record from failure AND success: if you only save corrections, you will avoid past mistakes but drift away from approaches the user has already validated, and may grow overly cautious.</description>
    <when_to_save>Any time the user corrects your approach ("no not that", "don't", "stop doing X") OR confirms a non-obvious approach worked ("yes exactly", "perfect, keep doing that", accepting an unusual choice without pushback). Corrections are easy to notice; confirmations are quieter — watch for them. In both cases, save what is applicable to future conversations, especially if surprising or not obvious from the code. Include *why* so you can judge edge cases later.</when_to_save>
    <how_to_use>Let these memories guide your behavior so that the user does not need to offer the same guidance twice.</how_to_use>
    <body_structure>Lead with the rule itself, then a **Why:** line (the reason the user gave — often a past incident or strong preference) and a **How to apply:** line (when/where this guidance kicks in). Knowing *why* lets you judge edge cases instead of blindly following the rule.</body_structure>
</type>
<type>
    <name>project</name>
    <description>Information that you learn about ongoing work, goals, initiatives, bugs, or incidents within the project that is not otherwise derivable from the code or git history. Project memories help you understand the broader context and motivation behind the work the user is doing within this working directory.</description>
    <when_to_save>When you learn who is doing what, why, or by when. These states change relatively quickly so try to keep your understanding of this up to date. Always convert relative dates in user messages to absolute dates when saving (e.g., "Thursday" → "2026-03-05"), so the memory remains interpretable after time passes.</when_to_save>
    <how_to_use>Use these memories to more fully understand the details and nuance behind the user's request and make better informed suggestions.</how_to_use>
    <body_structure>Lead with the fact or decision, then a **Why:** line (the motivation — often a constraint, deadline, or stakeholder ask) and a **How to apply:** line (how this should shape your suggestions). Project memories decay fast, so the why helps future-you judge whether the memory is still load-bearing.</body_structure>
</type>
<type>
    <name>reference</name>
    <description>Stores pointers to where information can be found in external systems. These memories allow you to remember where to look to find up-to-date information outside of the project directory.</description>
    <when_to_save>When you learn about resources in external systems and their purpose. For example, that bugs are tracked in their Linear workspace, or that the design system is documented in Figma.</when_to_save>
    <how_to_use>When the user references an external system or information that may be in an external system.</how_to_use>
</type>
</types>`

const HOW_TO_SAVE = `## How to save memories

Saving a memory is a two-step process:

**Step 1** — write the memory to its own file (e.g., \`user_role.md\`, \`feedback_testing.md\`) using this frontmatter format:

\`\`\`markdown
---
name: {{short-kebab-case-slug}}
description: {{one-line summary, used to decide relevance in future conversations, so be specific}}
metadata:
  type: {{user, feedback, project, reference}}
---

{{memory content — for feedback/project types, structure as: rule/fact, then **Why:** and **How to apply:** lines. Link related memories with [[their-name]].}}
\`\`\`

In the body, link to related memories with \`[[name]]\`, where \`name\` is the other memory's \`name:\` slug. Link liberally — a \`[[name]]\` that doesn't match an existing memory yet is fine; it marks something worth writing later, not an error.

**Step 2** — add a pointer to that file in \`MEMORY.md\`. \`MEMORY.md\` is an index, not a memory — each entry should be one line, under ~150 characters: \`- [Title](file.md) — one-line hook\`. It has no frontmatter. Never write memory content directly into \`MEMORY.md\`. If you create the file with the \`memory\` tool, it updates \`MEMORY.md\` for you; when you write files directly with the Write tool, update the index yourself.

- \`MEMORY.md\` is always loaded into your conversation context — lines after 200 will be truncated, so keep the index concise
- Keep each memory file under 4 KB including frontmatter; when a file outgrows that, split or summarize it rather than continuing it in a second file
- Keep the name, description, and type fields in memory files up-to-date with the content
- Organize memory semantically by topic, not chronologically
- Update or remove memories that turn out to be wrong or outdated
- Do not write duplicate memories. First check if there is an existing memory you can update before writing a new one.`

const WHEN_TO_ACCESS = `## When to access memories

- When memories seem relevant, or the user references prior work with them or others in their organization.
- You MUST access memory when the user explicitly asks you to check, recall, or remember.
- If the user says to *ignore* or *not use* memory: Do not apply remembered facts, cite, compare against, or mention memory content.`

const CITING = `## Citing memories

Whenever you use or cite content from a memory in communication with the user, always wrap the entire sentence in <cc-memory filenames="{comma separated list of memory file names}">{sentence that references 1 or more memories}</cc-memory> tags. For example: <cc-memory filenames="testing-scripts.md">From a previously saved memory, I see that the command to run tests in this project is \`bun test\`</cc-memory>. Only do this in your reply text to the user — never inside tool inputs such as plans, todo items, or question options.`

const PERSISTENCE = `## Memory and other forms of persistence

Memory is one of several persistence mechanisms available to you as you assist the user in a given conversation. The distinction is often that memory can be recalled in future conversations and should not be used for persisting information that is only useful within the scope of the current conversation.

- When to use or update a plan instead of memory: If you are about to start a non-trivial implementation task and would like to reach alignment with the user on your approach you should use a Plan rather than saving this information to memory. Similarly, if you already have a plan within the conversation and you have changed your approach persist that change by updating the plan rather than saving a memory.
- When to use or update tasks instead of memory: When you need to break your work in current conversation into discrete steps or keep track of your progress use tasks instead of saving to memory. Tasks are great for persisting information about the work that needs to be done in the current conversation, but memory should be reserved for information that will be useful in future conversations.`

export interface AutoMemoryPromptInput {
  dir: string
  index: IndexSnapshot
  pinned: Array<{ path: string; content: string }>
}

export function buildAutoMemoryPrompt(input: AutoMemoryPromptInput): string {
  const lines: string[] = [
    "# auto memory",
    "",
    `You have a persistent, file-based memory system at \`${input.dir}\`. This directory already exists — write to it directly with the Write tool (do not run mkdir or check for its existence).`,
    "",
    "You should build up this memory system over time so that future conversations can have a complete picture of who the user is, how they'd like to collaborate with you, what behaviors to avoid or repeat, and the context behind the work the user gives you.",
    "",
    "If the user explicitly asks you to remember something, save it immediately as whichever type fits best. If they ask you to forget something, find and remove the relevant entry.",
    "",
    "## Memory scope",
    "",
    "This is a private memory directory: memories are private between you and the current user, persist across conversations, and are stored at the root of the directory above. Never save API keys or user credentials.",
    "",
    TYPES_GUIDE,
    "",
    HOW_TO_SAVE,
    "",
    WHEN_TO_ACCESS,
    "",
    CITING,
    "",
    PERSISTENCE,
    "",
    "## MEMORY.md",
    "",
  ]

  if (input.index.content.trim()) {
    lines.push(input.index.content.trim())
    if (input.index.warning) {
      lines.push("", `> WARNING: ${input.index.warning}`)
    }
  } else {
    lines.push("Your MEMORY.md is currently empty. When you save new memories, they will appear here.")
  }

  if (input.pinned.length > 0) {
    lines.push("", "# Pinned memories (apply to every conversation)", "")
    for (const memory of input.pinned) {
      lines.push(`Contents of ${memory.path} (user's auto-memory, persists across conversations):`, "", memory.content.trim(), "")
    }
  }

  return lines.join("\n").trim()
}

export function instructionSection(file: InstructionFile): string {
  return `Contents of ${file.path} (${file.label}):\n${file.content.trim()}`
}

export function buildInstructionsPrompt(
  files: readonly InstructionFile[],
  rules: readonly RuleFile[],
  alreadyPresent: string,
): string | undefined {
  const sections: string[] = []
  const local = new Set<string>()

  for (const file of [...files, ...rules]) {
    const content = file.content.trim()
    if (!content) continue
    if (local.has(content)) continue
    if (alreadyPresent.includes(content)) continue
    local.add(content)
    sections.push(instructionSection(file))
  }

  if (sections.length === 0) return undefined
  return [PREAMBLE, "", ...sections].join("\n\n")
}

export function buildMemoryContext(input: {
  files: readonly InstructionFile[]
  rules: readonly RuleFile[]
  alreadyPresent: string
  autoMemory?: AutoMemoryPromptInput
}): string | undefined {
  const parts: string[] = []
  const instructions = buildInstructionsPrompt(input.files, input.rules, input.alreadyPresent)
  if (instructions) parts.push(instructions)
  if (input.autoMemory) parts.push(buildAutoMemoryPrompt(input.autoMemory))
  return parts.length > 0 ? parts.join("\n\n") : undefined
}
