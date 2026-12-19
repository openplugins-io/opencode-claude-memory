import { Rpc } from "@opencode/plugin/rpc"

export interface MemoryFileInfo {
  path: string
  name: string
  description: string
  type: string | null
  pinned: boolean
  modified: string | null
  size: number
}

export type MemoryStorageMode = "claude" | "own"

export interface MemoryStatus {
  directory: string
  projectRoot: string
  memoryDir: string
  indexPath: string
  storageMode: MemoryStorageMode
  enabled: boolean
  autoMemoryEnabled: boolean
  autoMemorySource: string | null
  masterSettingsPath: string
  settingsPath: string
  claudeSettingsPath: string
  memoryCount: number
  indexLines: number
  indexBytes: number
  indexTruncated: boolean
  files: MemoryFileInfo[]
  error: string | null
  masterDegraded: string | null
}

export interface MemoryScope {
  directory?: string
  projectRoot?: string
}

const nullableString = {
  anyOf: [{ type: "string" }, { type: "null" }],
} as const

const fileSchema = {
  type: "object",
  properties: {
    path: { type: "string" },
    name: { type: "string" },
    description: { type: "string" },
    type: nullableString,
    pinned: { type: "boolean" },
    modified: nullableString,
    size: { type: "number" },
  },
  required: ["path", "name", "description", "type", "pinned", "modified", "size"],
  additionalProperties: false,
} as const

const statusSchema = {
  type: "object",
  properties: {
    directory: { type: "string" },
    projectRoot: { type: "string" },
    memoryDir: { type: "string" },
    indexPath: { type: "string" },
    storageMode: { type: "string", enum: ["claude", "own"] },
    enabled: { type: "boolean" },
    autoMemoryEnabled: { type: "boolean" },
    autoMemorySource: nullableString,
    masterSettingsPath: { type: "string" },
    settingsPath: { type: "string" },
    claudeSettingsPath: { type: "string" },
    memoryCount: { type: "number" },
    indexLines: { type: "number" },
    indexBytes: { type: "number" },
    indexTruncated: { type: "boolean" },
    files: { type: "array", items: fileSchema },
    error: nullableString,
    masterDegraded: nullableString,
  },
  required: [
    "directory",
    "projectRoot",
    "memoryDir",
    "indexPath",
    "storageMode",
    "enabled",
    "autoMemoryEnabled",
    "autoMemorySource",
    "masterSettingsPath",
    "settingsPath",
    "claudeSettingsPath",
    "memoryCount",
    "indexLines",
    "indexBytes",
    "indexTruncated",
    "files",
    "error",
    "masterDegraded",
  ],
  additionalProperties: false,
} as const

const scopeProperties = {
  directory: { type: "string" },
  projectRoot: { type: "string" },
} as const

const errors = {
  write_failed: {
    type: "object",
    properties: { message: { type: "string" } },
    required: ["message"],
    additionalProperties: false,
  },
  file_error: {
    type: "object",
    properties: { message: { type: "string" } },
    required: ["message"],
    additionalProperties: false,
  },
} as const

export const MemoryRpc = Rpc.define({
  id: "claude-memory",
  methods: {
    status: {
      input: {
        type: "object",
        properties: scopeProperties,
        additionalProperties: false,
      },
      output: statusSchema,
      errors,
    },
    setEnabled: {
      input: {
        type: "object",
        properties: { ...scopeProperties, enabled: { type: "boolean" } },
        required: ["enabled"],
        additionalProperties: false,
      },
      output: statusSchema,
      errors,
    },
    setAutoMemory: {
      input: {
        type: "object",
        properties: { ...scopeProperties, enabled: { type: "boolean" } },
        required: ["enabled"],
        additionalProperties: false,
      },
      output: statusSchema,
      errors,
    },
    setStorage: {
      input: {
        type: "object",
        properties: {
          ...scopeProperties,
          storage: { type: "string", enum: ["claude", "own"] },
        },
        required: ["storage"],
        additionalProperties: false,
      },
      output: statusSchema,
      errors,
    },
    delete: {
      input: {
        type: "object",
        properties: { ...scopeProperties, path: { type: "string" } },
        required: ["path"],
        additionalProperties: false,
      },
      output: statusSchema,
      errors,
    },
    pin: {
      input: {
        type: "object",
        properties: {
          ...scopeProperties,
          path: { type: "string" },
          pinned: { type: "boolean" },
        },
        required: ["path", "pinned"],
        additionalProperties: false,
      },
      output: statusSchema,
      errors,
    },
  },
  events: {
    changed: {
      schema: { type: "object", additionalProperties: false },
    },
  },
})
