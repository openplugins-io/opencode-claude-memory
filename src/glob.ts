/** Expand simple brace groups: `src/*.{ts,tsx}` -> two patterns. */
export function expandBraces(pattern: string): string[] {
  const open = pattern.indexOf("{")
  if (open < 0) return [pattern]
  const close = pattern.indexOf("}", open + 1)
  if (close < 0) return [pattern]
  const before = pattern.slice(0, open)
  const after = pattern.slice(close + 1)
  const choices = pattern.slice(open + 1, close).split(",")
  if (choices.length < 2) return [pattern]
  return choices.flatMap((choice) => expandBraces(`${before}${choice}${after}`))
}

export function globToRegExp(pattern: string): RegExp {
  const normalized = pattern.replaceAll("\\", "/")
  const anchored = normalized.includes("/") ? normalized : `**/${normalized}`
  let source = ""
  let index = 0

  while (index < anchored.length) {
    const char = anchored[index]!
    const next = anchored[index + 1]

    if (char === "*" && next === "*") {
      const after = anchored[index + 2]
      if (after === "/") {
        source += "(?:.*/)?"
        index += 3
      } else {
        source += ".*"
        index += 2
      }
      continue
    }

    if (char === "*") {
      source += "[^/]*"
      index++
      continue
    }

    if (char === "?") {
      source += "[^/]"
      index++
      continue
    }

    if (char === "[") {
      const close = anchored.indexOf("]", index + 1)
      if (close > index + 1) {
        source += anchored.slice(index, close + 1)
        index = close + 1
        continue
      }
    }

    source += char.replace(/[.+^${}()|\\]/g, "\\$&")
    index++
  }

  return new RegExp(`^${source}$`)
}

export function matchesGlob(pathname: string, pattern: string): boolean {
  const normalized = pathname.replaceAll("\\", "/").replace(/^\.\//, "")
  return expandBraces(pattern).some((expanded) => globToRegExp(expanded).test(normalized))
}

export function matchesAnyGlob(pathname: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => matchesGlob(pathname, pattern))
}
