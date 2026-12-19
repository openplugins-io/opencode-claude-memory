"use strict"

module.exports = Object.freeze({
  pageTitle: "Memory",
  pageDescription:
    "Claude-compatible memory: stop or start it, choose shared or separate storage, control auto memory, and manage this project's memories.",
  commandSettings: "Open Memory settings",
  systemTitle: "Memory system",
  systemEnabled: "Memory system",
  systemEnabledDescription:
    "When stopped, no memory context is injected and the memory tool and commands are unavailable. Memory files stay on disk.",
  storageTitle: "Memory source",
  storageDescription:
    "Choose whether OpenCode shares Claude Code's ~/.claude memory or keeps its own separate memory.",
  storageClaudeDescription:
    "Shares Claude Code's ~/.claude instructions, rules, settings, and auto memory.",
  storageOwnDescription:
    "Uses OpenCode's own memory folder. Claude Code's ~/.claude memory is left untouched.",
  storageOptionClaude: "Claude Code (shared)",
  storageOptionOwn: "OpenCode (separate)",
  storageBadgeShared: "Shared",
  storageBadgeOwn: "Separate",
  autoTitle: "Auto memory",
  autoDescription:
    "Save and recall model-written memories. This setting is shared with Claude Code.",
  autoDescriptionOwn:
    "Save and recall model-written memories in OpenCode's own memory store. Claude Code is not affected.",
  projectTitle: "Project",
  projectRoot: "Project",
  projectRootDescription:
    "Manage the memories saved for this project. Switching projects keeps every memory on disk.",
  projectDirectory: "Memory directory",
  projectOpen: "Open folder",
  indexTitle: "MEMORY.md",
  indexOpen: "Open index",
  indexEmpty: "No index entries yet.",
  memoriesTitle: "Memories",
  memoriesEmpty: "No memories in this project yet.",
  memoriesEmptyDescription:
    "Ask the model to remember something, use /remember, or start a message with #.",
  memoriesPin: "Pin",
  memoriesUnpin: "Unpin",
  memoriesDelete: "Delete",
  memoriesDeleteTitle: "Delete memory",
  memoriesDeleteConfirm: "Delete this memory file? This cannot be undone.",
  refresh: "Refresh",
  loading: "Loading memory status…",
  stoppedBanner:
    "Memory is stopped. OpenCode is not injecting memory context, and the memory tool and commands are off.",
  errorTitle: "Memory error",
  cancel: "Cancel",
  openFolderFailedTitle: "Could not open memory folder",
  openIndexFailedTitle: "Could not open MEMORY.md",
})
