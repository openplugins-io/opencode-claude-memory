import { describe, expect, it } from "vitest"
import plugin from "../src/index"

describe("plugin", () => {
  it("defines the claude-memory server plugin", () => {
    expect(plugin.id).toBe("claude-memory")
    expect(typeof plugin.setup).toBe("function")
  })
})
