"use strict"

const ui = require("@opencode/ui")
const state = require("./state")
const copy = require("./copy")

const MUTED = Object.freeze({
  size: 12,
  lineHeight: 18,
  tracking: -0.04,
  color: "text-muted",
  wrap: true,
})

const BODY = Object.freeze({
  size: 13,
  lineHeight: 20,
  tracking: -0.04,
  color: "text-base",
  wrap: true,
})

const WARNING = Object.freeze({
  size: 13,
  lineHeight: 20,
  tracking: -0.04,
  color: "status-warning",
  wrap: true,
})

const DANGER = Object.freeze({
  size: 13,
  lineHeight: 20,
  tracking: -0.04,
  color: "status-danger-strong",
  wrap: true,
})

const BANNER = Object.freeze({
  w: "full",
  px: 16,
  py: 12,
  radius: 8,
  border: "border-weak",
  borderWidth: 0.5,
  gap: 4,
})

function banner(key, tone, text) {
  const fill = tone === "danger" ? "status-danger-bg" : "status-warning-bg"
  const style = tone === "danger" ? DANGER : WARNING
  return ui.col({ ...BANNER, key, fill }, [
    ui.text(text, { ...style, key: `${key}-text`, role: "alert" }),
  ])
}

function refreshAction(model, actions) {
  const busy = model.busy !== undefined
  return ui.button({
    key: "memory-refresh",
    text: copy.refresh,
    variant: "neutral",
    size: "small",
    loading: model.busy === "load",
    disabled: busy,
    onPress: () => actions.refresh(),
  })
}

function loadingRow() {
  return ui.row(
    { key: "memory-loading", w: "full", gap: 8, align: "center", px: 4, py: 8 },
    [
      ui.loader({ key: "memory-loader", size: 16 }),
      ui.text(copy.loading, { ...MUTED, key: "memory-loading-text" }),
    ]
  )
}

function systemSection(model, actions) {
  const status = model.status
  const busy = model.busy !== undefined
  const storage = status.storageMode === "own" ? "own" : "claude"
  const own = storage === "own"
  return ui.settingsList(
    { key: "memory-system-list", title: copy.systemTitle },
    [
      ui.settingsRow(
        {
          key: "memory-storage-row",
          id: "memory-storage",
          title: copy.storageTitle,
          description: own ? copy.storageOwnDescription : copy.storageClaudeDescription,
        },
        ui.row({ key: "memory-storage-controls", gap: 8, align: "center" }, [
          ui.badge({
            key: "memory-storage-badge",
            text: own ? copy.storageBadgeOwn : copy.storageBadgeShared,
            variant: own ? "accent" : "subtle",
          }),
          ui.select({
            key: "memory-storage-select",
            label: copy.storageTitle,
            value: storage,
            options: [
              { value: "claude", label: copy.storageOptionClaude },
              { value: "own", label: copy.storageOptionOwn },
            ],
            disabled: busy,
            onChange: (event) => {
              if (
                typeof event.value === "string" &&
                (event.value === "claude" || event.value === "own") &&
                event.value !== storage
              ) {
                actions.setStorage(event.value)
              }
            },
          }),
        ])
      ),
      ui.settingsRow(
        {
          key: "memory-system-row",
          id: "memory-system",
          title: copy.systemEnabled,
          description: copy.systemEnabledDescription,
        },
        ui.switch({
          key: "memory-system-switch",
          label: copy.systemEnabled,
          checked: Boolean(status.enabled),
          disabled: busy,
          onChange: (event) => {
            if (typeof event.checked === "boolean") actions.setEnabled(event.checked)
          },
        })
      ),
      ui.settingsRow(
        {
          key: "auto-memory-row",
          id: "auto-memory",
          title: copy.autoTitle,
          description: own ? copy.autoDescriptionOwn : copy.autoDescription,
        },
        ui.switch({
          key: "auto-memory-switch",
          label: copy.autoTitle,
          checked: Boolean(status.autoMemoryEnabled),
          disabled: busy,
          onChange: (event) => {
            if (typeof event.checked === "boolean") actions.setAutoMemory(event.checked)
          },
        })
      ),
    ]
  )
}

function projectSection(model, actions) {
  const status = model.status
  const busy = model.busy !== undefined
  const choices = Array.isArray(model.choices) ? model.choices : []
  const rows = []

  if (choices.length > 0) {
    const selected =
      typeof model.selectedRoot === "string" && model.selectedRoot
        ? model.selectedRoot
        : choices[0].root
    rows.push(
      ui.settingsRow(
        {
          key: "memory-project-row",
          id: "memory-project",
          title: copy.projectRoot,
          description: `${copy.projectRootDescription} ${status.projectRoot || selected}`.trim(),
        },
        ui.select({
          key: "memory-project-select",
          label: copy.projectRoot,
          value: selected,
          options: choices.map((choice) => ({ value: choice.root, label: choice.label })),
          disabled: busy,
          onChange: (event) => {
            if (typeof event.value === "string" && event.value !== selected) {
              actions.selectProject(event.value)
            }
          },
        })
      )
    )
  } else {
    rows.push(
      ui.settingsRow({
        key: "memory-project-row",
        id: "memory-project",
        title: copy.projectRoot,
        description: status.projectRoot,
      })
    )
  }

  rows.push(
    ui.settingsRow(
      {
        key: "memory-directory-row",
        id: "memory-directory",
        title: copy.projectDirectory,
        description: status.memoryDir,
      },
      ui.button({
        key: "memory-open-folder",
        text: copy.projectOpen,
        variant: "neutral",
        size: "small",
        disabled: busy,
        onPress: () => actions.openFolder(),
      })
    )
  )

  const indexControl = ui.row(
    { key: "memory-index-controls", gap: 6, align: "center" },
    [
      ...(status.indexTruncated
        ? [
            ui.badge({
              key: "memory-index-truncated-badge",
              text: "Truncated",
              variant: "warning",
            }),
          ]
        : []),
      ui.button({
        key: "memory-open-index",
        text: copy.indexOpen,
        variant: "neutral",
        size: "small",
        disabled: busy,
        onPress: () => actions.openIndex(),
      }),
    ]
  )

  rows.push(
    ui.settingsRow(
      {
        key: "memory-index-row",
        id: "memory-index",
        title: copy.indexTitle,
        description: state.indexSummary(status),
      },
      indexControl
    )
  )

  return ui.settingsList({ key: "memory-project-list", title: copy.projectTitle }, rows)
}

function fileBadges(file) {
  return state.memoryBadges(file).map((badge) =>
    ui.badge({
      key: `memory-${badge.key}-badge-${file.path}`,
      text: badge.text,
      variant: badge.variant,
      ...(badge.mono ? { mono: true } : {}),
    })
  )
}

function fileActions(file, busy, actions) {
  return ui.row(
    { key: `memory-file-actions-${file.path}`, gap: 6, align: "center", wrap: true },
    [
      ...fileBadges(file),
      ui.button({
        key: `memory-pin-${file.path}`,
        text: file.pinned ? copy.memoriesUnpin : copy.memoriesPin,
        variant: "ghost",
        size: "small",
        disabled: busy,
        onPress: () => actions.pin(file),
      }),
      ui.button({
        key: `memory-delete-${file.path}`,
        text: copy.memoriesDelete,
        variant: "danger",
        size: "small",
        disabled: busy,
        onPress: () => actions.remove(file),
      }),
    ]
  )
}

function memoriesSection(model, actions) {
  const status = model.status
  const busy = model.busy !== undefined
  const files = Array.isArray(status.files) ? status.files : []
  const count = typeof status.memoryCount === "number" ? status.memoryCount : files.length
  const rows = []
  if (files.length === 0) {
    rows.push(
      ui.settingsRow({
        key: "memory-files-empty",
        id: "memory-files",
        title: copy.memoriesEmpty,
        description: copy.memoriesEmptyDescription,
      })
    )
  } else {
    files.forEach((file, index) => {
      rows.push(
        ui.settingsRow(
          {
            key: `memory-file-row-${index}`,
            id: index === 0 ? "memory-files" : `memory-file-${index}`,
            title: state.memoryTitle(file),
            description: state.memoryDescription(file),
          },
          fileActions(file, busy, actions)
        )
      )
    })
  }
  return ui.settingsList(
    { key: "memory-files-list", title: `${copy.memoriesTitle} (${count})` },
    rows
  )
}

function render(model, actions) {
  const children = []

  if (model.error) {
    children.push(banner("memory-error", "danger", `${copy.errorTitle}: ${model.error}`))
  }

  const status = model.status
  if (!status) {
    children.push(loadingRow())
    return ui.col({ key: "memory-settings", w: "full", gap: 16 }, children)
  }

  if (!status.enabled) {
    children.push(banner("memory-stopped", "warning", copy.stoppedBanner))
  }
  if (status.masterDegraded) {
    children.push(banner("memory-degraded", "warning", String(status.masterDegraded)))
  }

  children.push(systemSection(model, actions))
  children.push(projectSection(model, actions))
  children.push(memoriesSection(model, actions))

  if (status.error) {
    children.push(banner("memory-status-error", "danger", String(status.error)))
  }

  return ui.col({ key: "memory-settings", w: "full", gap: 16 }, children)
}

module.exports = {
  render,
  banner,
  refreshAction,
  loadingRow,
  systemSection,
  projectSection,
  memoriesSection,
}
