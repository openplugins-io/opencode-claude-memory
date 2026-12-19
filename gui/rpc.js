"use strict"

const state = require("./state")

const RPC_ID = "claude-memory"

function rpcErrorMessage(response) {
  const json =
    response && typeof response.json === "object" && response.json !== null
      ? response.json
      : undefined
  const candidates = [
    json && typeof json.message === "string" ? json.message : undefined,
    json &&
    json.error &&
    typeof json.error === "object" &&
    typeof json.error.message === "string"
      ? json.error.message
      : undefined,
    response && typeof response.text === "string" ? response.text : undefined,
    response && typeof response.error === "string" ? response.error : undefined,
  ]
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim() !== "") return candidate
  }
  return "RPC failed"
}

function unwrapRpcResponse(response) {
  if (!response || response.ok !== true) {
    throw new Error(rpcErrorMessage(response))
  }
  const json = response.json
  if (json && typeof json === "object") {
    return json.output ?? (json.data && typeof json.data === "object" ? json.data.output : undefined)
  }
  return json
}

async function callRpc(Server, method, input) {
  const response = await Server.RpcAsync(RPC_ID, method, input)
  return unwrapRpcResponse(response)
}

function openIndexSpec(platform, path) {
  if (typeof path !== "string" || path === "") return null
  if (platform === "macos") {
    return { program: "open", args: [path], timeout: 5 }
  }
  if (platform === "windows") {
    return { program: "cmd", args: ["/c", "start", "", path], timeout: 5 }
  }
  if (platform === "linux") {
    return { program: "xdg-open", args: [path], timeout: 5 }
  }
  return null
}

function processFailureMessage(output) {
  if (!output || typeof output !== "object") return "The opener did not run."
  if (typeof output.error === "string" && output.error.trim() !== "") {
    return output.error.trim()
  }
  if (output.timedOut) return "Opening the file timed out."
  const stderr = typeof output.stderr === "string" ? output.stderr.trim() : ""
  if (stderr) return stderr
  const stdout = typeof output.stdout === "string" ? output.stdout.trim() : ""
  if (stdout) return stdout
  if (typeof output.code === "number" && output.code !== 0) {
    return `The opener exited with code ${output.code}.`
  }
  return "The opener failed."
}

async function runIndexOpener(Process, platform, path) {
  const spec = openIndexSpec(platform, path)
  if (!spec) {
    return { ok: false, message: "Opening files is not available on this platform." }
  }
  let output
  try {
    output = await Process.RunAsync(spec)
  } catch (cause) {
    return { ok: false, message: state.messageOf(cause) }
  }
  if (output && output.ok) return { ok: true }
  return { ok: false, message: processFailureMessage(output) }
}

module.exports = {
  RPC_ID,
  rpcErrorMessage,
  unwrapRpcResponse,
  callRpc,
  openIndexSpec,
  processFailureMessage,
  runIndexOpener,
}
