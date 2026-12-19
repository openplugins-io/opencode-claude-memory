"use strict"

const plugin = require("@opencode/plugin")
const copy = require("./copy")
const { createLastSession } = require("./last-session")
const { createSettingsPage } = require("./settings-page")

module.exports = plugin.defineWindow((ctx) => {
  const Sessions = ctx.GetService("Sessions")
  const Server = ctx.GetService("Server")
  const Servers = ctx.GetService("Servers")
  const System = ctx.GetService("System")
  const Process = ctx.GetService("Process")
  const App = ctx.GetService("App")
  const Toast = ctx.GetService("Toast")
  const Dialog = ctx.GetService("Dialog")
  const Layout = ctx.GetService("Layout")

  const lastSession = createLastSession()
  // Remember the session routed when the plugin loads, then every routed session.
  // `RoutedChanged` also fires with undefined when Settings replaces the session
  // screen; `createLastSession().set` ignores that so the page keeps defaulting
  // to the project the user was working in.
  lastSession.set(Sessions.Routed())
  Sessions.RoutedChanged.Connect((session) => {
    if (session) lastSession.set(session)
  })

  const page = createSettingsPage(
    ctx,
    { Server, Servers, Sessions, System, Process, App, Toast, Dialog },
    lastSession
  )

  ctx.AddSettingsPage({
    id: "memory",
    title: copy.pageTitle,
    description: copy.pageDescription,
    icon: "status",
    entries: [
      {
        id: "memory-system",
        title: copy.systemEnabled,
        description: copy.systemEnabledDescription,
        keywords: "master stop start",
      },
      {
        id: "memory-storage",
        title: copy.storageTitle,
        description: copy.storageDescription,
        keywords: "split separate share claude independent own storage source",
      },
      {
        id: "auto-memory",
        title: copy.autoTitle,
        description: copy.autoDescription,
        keywords: "claude code shared",
      },
      {
        id: "memory-project",
        title: copy.projectRoot,
        description: copy.projectRootDescription,
        keywords: "folder directory workspace",
      },
      {
        id: "memory-index",
        title: copy.indexTitle,
        keywords: "index open memory.md",
      },
      {
        id: "memory-files",
        title: copy.memoriesTitle,
        keywords: "pin unpin delete forget",
      },
    ],
    render: (view) => page.render(view),
    renderActions: (view) => page.renderActions(view),
  })

  ctx.AddCommand({
    id: "settings",
    title: copy.commandSettings,
    keywords: "claude memory settings stop start forget",
    run: () => {
      Layout.OpenSettings("memory")
    },
  })
})
