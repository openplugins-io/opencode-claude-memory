import { createRequire } from "node:module"
import { describe, expect, it } from "vitest"

const require = createRequire(import.meta.url)
const { createLastSession, snapshotSession } = require("../gui/last-session.js")

describe("gui last routed session", () => {
  it("snapshots only the fields the project default needs", () => {
    const snapshot = snapshotSession({
      id: "ses_1",
      directory: "/Users/me/App",
      serverId: "local",
      projectId: "prj_1",
      title: "ignored",
      busy: true,
    })
    expect(snapshot).toEqual({
      id: "ses_1",
      directory: "/Users/me/App",
      serverId: "local",
      projectId: "prj_1",
    })
    expect(snapshotSession(null)).toBeNull()
    expect(snapshotSession({})).toBeNull()
    expect(snapshotSession({ id: "ses_2", serverId: "" })).toEqual({
      id: "ses_2",
      directory: "",
      serverId: null,
      projectId: null,
    })
  })

  it("keeps the last session when Settings routes to no session", () => {
    const tracker = createLastSession()
    expect(tracker.get()).toBeNull()

    tracker.set({ id: "ses_1", directory: "/Users/me/App", serverId: "local", projectId: "prj_1" })
    tracker.record(undefined)
    tracker.set(undefined)
    expect(tracker.get()).toEqual({
      id: "ses_1",
      directory: "/Users/me/App",
      serverId: "local",
      projectId: "prj_1",
    })

    tracker.record({ id: "ses_2", directory: "/Users/me/Other", serverId: "remote" })
    expect(tracker.get()).toEqual({
      id: "ses_2",
      directory: "/Users/me/Other",
      serverId: "remote",
      projectId: null,
    })

    tracker.clear()
    expect(tracker.get()).toBeNull()
  })
})
