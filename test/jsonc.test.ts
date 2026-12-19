import { describe, expect, it } from "vitest"
import { parseJsonc } from "../src/jsonc"

describe("parseJsonc", () => {
  it("reads comments and trailing commas", () => {
    const parsed = parseJsonc(`{
      // a line comment
      "autoMemoryEnabled": true,
      "autoMemoryDirectory": "~/memory", /* block */
    }`)
    expect(parsed).toEqual({
      autoMemoryEnabled: true,
      autoMemoryDirectory: "~/memory",
    })
  })

  it("does not strip comment-like text inside strings", () => {
    const parsed = parseJsonc(`{"url":"https://example.com/a//b","x":"/* keep */"}`)
    expect(parsed).toEqual({ url: "https://example.com/a//b", x: "/* keep */" })
  })
})
