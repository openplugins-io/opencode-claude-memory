"use strict"

// Settings replaces the session screen, so `Sessions.Routed()` is null while the
// Memory page is open. Keep a plain snapshot of the last routed session so the
// page can still default to the project the user was working in.
function snapshotSession(session) {
  if (!session || typeof session !== "object") return null
  const id = session.id != null ? String(session.id) : ""
  const directory = typeof session.directory === "string" ? session.directory : ""
  const serverId =
    session.serverId != null && session.serverId !== "" ? String(session.serverId) : null
  const projectId =
    session.projectId != null && session.projectId !== "" ? String(session.projectId) : null
  if (!id && !directory && serverId === null && projectId === null) return null
  return { id, directory, serverId, projectId }
}

function createLastSession() {
  let current = null
  return {
    get() {
      return current
    },
    set(session) {
      const next = snapshotSession(session)
      if (next) current = next
      return current
    },
    record(session) {
      return this.set(session)
    },
    clear() {
      current = null
    },
  }
}

module.exports = { createLastSession, snapshotSession }
