"use strict"

const state = require("./state")
const rpc = require("./rpc")
const copy = require("./copy")
const pageView = require("./view")

/**
 * Settings → Memory controller for the window half.
 *
 * @param {WindowContext} ctx
 * @param {{
 *   Server: ServerService,
 *   Servers: ServersService,
 *   Sessions: SessionsService,
 *   System: SystemService,
 *   Process: ProcessService,
 *   App: AppService,
 *   Toast: ToastService,
 *   Dialog: DialogService,
 * }} services
 * @param {{ get: () => any }} lastSession
 */
function createSettingsPage(ctx, services, lastSession) {
  const { Server, Servers, Sessions, System, Process, App, Toast, Dialog } = services
  const changed = ctx.CreateSignal()
  let generation = 0
  let started = false
  let initialLoading = false
  let pendingReload = false
  let disposed = false
  let opSeq = 0

  /** @type {{ status?: any, error?: string, busy?: string, choices: Array<{root: string, label: string}>, selectedRoot?: string }} */
  const model = {
    status: undefined,
    error: undefined,
    busy: undefined,
    choices: [],
    selectedRoot: undefined,
  }

  function bump() {
    generation += 1
    changed.Fire()
  }

  function version() {
    return `${changed.Version()}:${generation}`
  }

  function routedSession() {
    return Sessions.Routed() || lastSession.get() || null
  }

  function currentServerKey() {
    return state.serverKey(routedSession(), Servers.Current())
  }

  async function fetchProjects() {
    try {
      const response = await Server.RequestAsync("GET", "/api/project", null, {
        server: currentServerKey(),
      })
      return state.projectsFromResponse(response)
    } catch {
      // Projects are optional; without them the page falls back to the server's
      // default scope and shows the read-only project row.
      return []
    }
  }

  async function reloadStatus() {
    if (disposed) return
    const seq = ++opSeq
    model.busy = "load"
    model.error = undefined
    bump()
    try {
      const status = await rpc.callRpc(Server, "status", state.scopeForRoot(model.selectedRoot))
      if (seq !== opSeq || disposed) return
      model.status = status
      bump()
    } catch (cause) {
      if (seq !== opSeq || disposed) return
      model.error = state.messageOf(cause)
      bump()
    } finally {
      if (seq === opSeq && !disposed) {
        model.busy = undefined
        bump()
      }
    }
  }

  async function refresh() {
    if (disposed) return
    started = true
    initialLoading = true
    const seq = ++opSeq
    model.busy = "load"
    model.error = undefined
    bump()
    try {
      const projects = await fetchProjects()
      if (seq !== opSeq || disposed) return
      const choices = state.projectChoices(projects)
      const root = state.selectProjectRoot(
        choices,
        projects,
        routedSession(),
        model.selectedRoot
      )
      model.choices = choices
      model.selectedRoot = root
      bump()
      const status = await rpc.callRpc(Server, "status", state.scopeForRoot(root))
      if (seq !== opSeq || disposed) return
      model.status = status
      bump()
    } catch (cause) {
      if (seq !== opSeq || disposed) return
      model.error = state.messageOf(cause)
      bump()
    } finally {
      if (seq === opSeq) {
        initialLoading = false
        if (!disposed) {
          model.busy = undefined
          bump()
          if (pendingReload) {
            pendingReload = false
            void reloadStatus()
          }
        }
      }
    }
  }

  async function runAction(key, action) {
    if (disposed) return
    const seq = ++opSeq
    model.busy = key
    model.error = undefined
    bump()
    try {
      const status = await action()
      if (seq !== opSeq || disposed) return
      model.status = status
      bump()
    } catch (cause) {
      if (seq !== opSeq || disposed) return
      model.error = state.messageOf(cause)
      bump()
    } finally {
      if (seq === opSeq && !disposed) {
        model.busy = undefined
        bump()
      }
    }
  }

  function onChangedEvent() {
    if (!started || disposed) return
    if (initialLoading) {
      pendingReload = true
      return
    }
    void reloadStatus()
  }

  function startFromRender() {
    if (started) return
    started = true
    task.delay(0, () => {
      if (!disposed) void refresh()
    })
  }

  const actions = {
    refresh() {
      void refresh()
    },
    selectProject(root) {
      if (typeof root !== "string" || !root || root === model.selectedRoot) return
      if (!model.choices.some((choice) => choice.root === root)) return
      model.selectedRoot = root
      bump()
      void reloadStatus()
    },
    setEnabled(enabled) {
      void runAction("master", () =>
        rpc.callRpc(Server, "setEnabled", {
          ...state.scopeForRoot(model.selectedRoot),
          enabled: Boolean(enabled),
        })
      )
    },
    setAutoMemory(enabled) {
      void runAction("auto", () =>
        rpc.callRpc(Server, "setAutoMemory", {
          ...state.scopeForRoot(model.selectedRoot),
          enabled: Boolean(enabled),
        })
      )
    },
    setStorage(storage) {
      if (storage !== "claude" && storage !== "own") return
      const current =
        model.status && model.status.storageMode === "own" ? "own" : "claude"
      if (storage === current) return
      void runAction("storage", () =>
        rpc.callRpc(Server, "setStorage", {
          ...state.scopeForRoot(model.selectedRoot),
          storage,
        })
      )
    },
    pin(file) {
      if (!file || typeof file.path !== "string") return
      void runAction(`pin:${file.path}`, () =>
        rpc.callRpc(Server, "pin", {
          ...state.scopeForRoot(model.selectedRoot),
          path: file.path,
          pinned: !file.pinned,
        })
      )
    },
    async remove(file) {
      if (!file || typeof file.path !== "string") return
      let confirmed = false
      try {
        confirmed = await Dialog.ConfirmAsync({
          title: copy.memoriesDeleteTitle,
          body: `${copy.memoriesDeleteConfirm}\n\n${file.path}`,
          confirmLabel: copy.memoriesDelete,
          cancelLabel: copy.cancel,
          destructive: true,
        })
      } catch (cause) {
        if (disposed) return
        model.error = state.messageOf(cause)
        bump()
        return
      }
      if (!confirmed || disposed) return
      await runAction(`delete:${file.path}`, () =>
        rpc.callRpc(Server, "delete", {
          ...state.scopeForRoot(model.selectedRoot),
          path: file.path,
        })
      )
    },
    openFolder() {
      const status = model.status
      if (!status || typeof status.memoryDir !== "string" || !status.memoryDir) return
      try {
        System.Reveal(status.memoryDir)
      } catch (cause) {
        Toast.Error(copy.openFolderFailedTitle, state.messageOf(cause))
      }
    },
    async openIndex() {
      const status = model.status
      if (!status || typeof status.indexPath !== "string" || !status.indexPath) return
      const result = await rpc.runIndexOpener(Process, App.Platform, status.indexPath)
      if (!result.ok && !disposed) Toast.Error(copy.openIndexFailedTitle, result.message)
    },
  }

  Server.OnEvent("rpc.claude-memory.changed").Connect(() => {
    onChangedEvent()
  })

  ctx.Disposing.Connect(() => {
    disposed = true
    opSeq += 1
    initialLoading = false
    pendingReload = false
    model.busy = undefined
  })

  return {
    version,
    startFromRender,
    actions,
    render(hostView) {
      startFromRender()
      return hostView.Memo("memory-settings-page", version(), () => pageView.render(model, actions))
    },
    renderActions(hostView) {
      return hostView.Memo("memory-settings-actions", version(), () =>
        pageView.refreshAction(model, actions)
      )
    },
  }
}

module.exports = { createSettingsPage }
