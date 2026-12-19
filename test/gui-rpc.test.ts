import { createRequire } from "node:module"
import { describe, expect, it } from "vitest"

const require = createRequire(import.meta.url)
const rpc = require("../gui/rpc.js")

describe("gui RPC response helpers", () => {
  it("unwraps output and nested data.output", () => {
    expect(rpc.unwrapRpcResponse({ ok: true, status: 200, text: "", json: { output: { a: 1 } } })).toEqual({
      a: 1,
    })
    expect(
      rpc.unwrapRpcResponse({ ok: true, status: 200, text: "", json: { data: { output: { b: 2 } } } })
    ).toEqual({ b: 2 })
    expect(
      rpc.unwrapRpcResponse({
        ok: true,
        status: 200,
        text: "",
        json: { output: null, data: { output: { c: 3 } } },
      })
    ).toEqual({ c: 3 })
  })

  it("throws an Error with the server message when not ok", () => {
    expect(() =>
      rpc.unwrapRpcResponse({
        ok: false,
        status: 400,
        text: "raw text",
        json: { message: "top message", error: { message: "nested message" } },
      })
    ).toThrow("top message")
    expect(() =>
      rpc.unwrapRpcResponse({
        ok: false,
        status: 400,
        text: "raw text",
        json: { error: { message: "nested message" } },
      })
    ).toThrow("nested message")
    expect(() =>
      rpc.unwrapRpcResponse({ ok: false, status: 500, text: "server exploded" })
    ).toThrow("server exploded")
    expect(() =>
      rpc.unwrapRpcResponse({ ok: false, status: 0, text: "", error: "offline" })
    ).toThrow("offline")
    expect(() => rpc.unwrapRpcResponse({ ok: false, status: 0, text: "" })).toThrow("RPC failed")
    expect(() => rpc.unwrapRpcResponse(null)).toThrow("RPC failed")
  })

  it("calls Server.RpcAsync for the claude-memory RPC", async () => {
    const calls: unknown[][] = []
    const Server = {
      async RpcAsync(...args: unknown[]) {
        calls.push(args)
        return { ok: true, status: 200, text: "", json: { output: { enabled: true } } }
      },
    }
    const input = { directory: "/Users/me/App", projectRoot: "/Users/me/App", enabled: true }
    const result = await rpc.callRpc(Server, "setEnabled", input)
    expect(result).toEqual({ enabled: true })
    expect(calls).toEqual([["claude-memory", "setEnabled", input]])
  })
})

describe("gui open index helper", () => {
  it("builds platform-specific opener specs", () => {
    expect(rpc.openIndexSpec("macos", "/x/MEMORY.md")).toEqual({
      program: "open",
      args: ["/x/MEMORY.md"],
      timeout: 5,
    })
    expect(rpc.openIndexSpec("windows", "C:\\x\\MEMORY.md")).toEqual({
      program: "cmd",
      args: ["/c", "start", "", "C:\\x\\MEMORY.md"],
      timeout: 5,
    })
    expect(rpc.openIndexSpec("linux", "/x/MEMORY.md")).toEqual({
      program: "xdg-open",
      args: ["/x/MEMORY.md"],
      timeout: 5,
    })
    expect(rpc.openIndexSpec("web", "/x/MEMORY.md")).toBeNull()
    expect(rpc.openIndexSpec("macos", "")).toBeNull()
  })

  it("runs the opener process and reports failures", async () => {
    const specs: unknown[] = []
    const okProcess = {
      async RunAsync(spec: unknown) {
        specs.push(spec)
        return { ok: true, code: 0, stdout: "", stderr: "", timedOut: false }
      },
    }
    expect(await rpc.runIndexOpener(okProcess, "macos", "/x/MEMORY.md")).toEqual({ ok: true })
    expect(specs).toEqual([{ program: "open", args: ["/x/MEMORY.md"], timeout: 5 }])

    const failed = await rpc.runIndexOpener(
      { async RunAsync() { return { ok: false, error: "spawn open ENOENT", stdout: "", stderr: "", timedOut: false } } },
      "linux",
      "/x/MEMORY.md"
    )
    expect(failed).toEqual({ ok: false, message: "spawn open ENOENT" })

    const threw = await rpc.runIndexOpener(
      { async RunAsync() { throw new Error("denied") } },
      "macos",
      "/x/MEMORY.md"
    )
    expect(threw).toEqual({ ok: false, message: "denied" })

    let called = false
    const web = await rpc.runIndexOpener(
      { async RunAsync() { called = true; return { ok: true } } },
      "web",
      "/x/MEMORY.md"
    )
    expect(web.ok).toBe(false)
    expect(called).toBe(false)
  })

  it("describes failed process output", () => {
    expect(rpc.processFailureMessage({ ok: false, timedOut: true, stdout: "", stderr: "" })).toBe(
      "Opening the file timed out."
    )
    expect(
      rpc.processFailureMessage({ ok: false, timedOut: false, stdout: "", stderr: "no handler" })
    ).toBe("no handler")
    expect(
      rpc.processFailureMessage({ ok: false, timedOut: false, stdout: "usage", stderr: "" })
    ).toBe("usage")
    expect(
      rpc.processFailureMessage({ ok: false, code: 2, timedOut: false, stdout: "", stderr: "" })
    ).toBe("The opener exited with code 2.")
    expect(rpc.processFailureMessage(null)).toBe("The opener did not run.")
  })
})
