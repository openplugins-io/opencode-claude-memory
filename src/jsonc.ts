/**
 * Minimal JSONC reader for Claude Code settings files. Claude writes plain
 * JSON, but settings files in the wild often contain comments and trailing
 * commas. Strings are preserved exactly.
 */
export function parseJsonc(text: string): unknown {
  return JSON.parse(stripJsonComments(text))
}

export function stripJsonComments(text: string): string {
  let output = ""
  let inString = false
  let escaped = false
  let lineComment = false
  let blockComment = false

  for (let index = 0; index < text.length; index++) {
    const char = text[index]!
    const next = text[index + 1]

    if (lineComment) {
      if (char === "\n" || char === "\r") {
        lineComment = false
        output += char
      }
      continue
    }

    if (blockComment) {
      if (char === "*" && next === "/") {
        blockComment = false
        index++
      } else if (char === "\n" || char === "\r") {
        output += char
      }
      continue
    }

    if (inString) {
      output += char
      if (escaped) {
        escaped = false
      } else if (char === "\\") {
        escaped = true
      } else if (char === '"') {
        inString = false
      }
      continue
    }

    if (char === '"') {
      inString = true
      output += char
      continue
    }

    if (char === "/" && next === "/") {
      lineComment = true
      index++
      continue
    }
    if (char === "/" && next === "*") {
      blockComment = true
      index++
      continue
    }

    output += char
  }

  return stripTrailingCommas(output)
}

function stripTrailingCommas(text: string): string {
  let output = ""
  let inString = false
  let escaped = false

  for (let index = 0; index < text.length; index++) {
    const char = text[index]!
    if (inString) {
      output += char
      if (escaped) escaped = false
      else if (char === "\\") escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') {
      inString = true
      output += char
      continue
    }
    if (char === ",") {
      let next = index + 1
      while (next < text.length && /\s/.test(text[next]!)) next++
      if (text[next] === "}" || text[next] === "]") continue
    }
    output += char
  }
  return output
}
