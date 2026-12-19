import { describe, expect, it } from "vitest"
import { expandBraces, matchesGlob } from "../src/glob"

describe("glob", () => {
  it("expands braces", () => {
    expect(expandBraces("src/*.{ts,tsx}")).toEqual(["src/*.ts", "src/*.tsx"])
  })

  it("matches Claude path rules", () => {
    expect(matchesGlob("src/api/users.ts", "src/**/*.ts")).toBe(true)
    expect(matchesGlob("src/api/users.ts", "**/*.ts")).toBe(true)
    expect(matchesGlob("src/api/users.ts", "*.ts")).toBe(true)
    expect(matchesGlob("src/api/users.ts", "/*.ts")).toBe(false)
    expect(matchesGlob("src/api/users.ts", "src/**/*.{tsx,js}")).toBe(false)
    expect(matchesGlob("src/api/users.tsx", "src/**/*.{tsx,js}")).toBe(true)
    expect(matchesGlob("docs/readme.md", "src/**/*.ts")).toBe(false)
  })
})
