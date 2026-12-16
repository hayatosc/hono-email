import { existsSync, readFileSync } from 'node:fs'

// Docs restate public object types in ```ts blocks. This compares each restated
// `type Name = { … }` (or `Base & { … }`) with the exported source type of the same name,
// comparing the keys of the object literal.

const listed = Bun.spawnSync([
  'git',
  'ls-files',
  '-z',
  '--cached',
  '--others',
  '--exclude-standard',
])
if (!listed.success) throw new Error(listed.stderr.toString())
const files = listed.stdout
  .toString()
  .split('\0')
  .filter((file) => file !== '' && existsSync(file))

const gapsPath = 'tools/lint/doc-type-gaps.txt'
/** Known gaps, one `TypeName.key` per line, each waiting on a recorded decision. */
const gaps = new Set(
  existsSync(gapsPath)
    ? readFileSync(gapsPath, 'utf8')
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '' && !line.startsWith('#'))
    : [],
)

/** @param {string} source */
const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

/** @param {string} text @param {number} from */
const braceBody = (text, from) => {
  const open = text.indexOf('{', from)
  let depth = 0
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === '{') depth += 1
    else if (text[index] === '}') {
      depth -= 1
      if (depth === 0) return text.slice(open + 1, index)
    }
  }
  return ''
}

/**
 * Top-level property names of an object type body.
 * @param {string} body
 * @returns {Set<string>}
 */
const topLevelKeys = (body) => {
  /** @type {Set<string>} */
  const keys = new Set()
  let depth = 0
  let line = ''
  const take = () => {
    const match = /^\s*(?:readonly\s+)?([A-Za-z_$][\w$]*)\??\s*[:(]/.exec(line)
    if (match?.[1] !== undefined) keys.add(match[1])
    line = ''
  }
  for (const char of body) {
    if (char === '{' || char === '(' || char === '[') depth += 1
    else if (char === '}' || char === ')' || char === ']') depth -= 1
    if (depth === 0 && char === '\n') take()
    else if (depth === 0) line += char
  }
  take()
  return keys
}

/**
 * @param {string} text
 * @param {RegExp} pattern
 * @returns {[string, Set<string>][]}
 */
const objectTypes = (text, pattern) => {
  /** @type {[string, Set<string>][]} */
  const found = []
  for (const match of text.matchAll(pattern)) {
    const name = match[1]
    if (name === undefined) continue
    found.push([name, topLevelKeys(braceBody(text, match.index))])
  }
  return found
}

/** @type {Map<string, Set<string>[]>} */
const sourceTypes = new Map()
for (const path of files.filter(
  (file) => /^packages\/[^/]+\/src\/.+\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file),
)) {
  const source = stripComments(readFileSync(path, 'utf8'))
  for (const [name, keys] of objectTypes(
    source,
    /^export\s+type\s+(\w+)(?:<[^=]*>)?\s*=\s*(?:\w+(?:<[^>]*>)?\s*&\s*)*\{/gm,
  )) {
    sourceTypes.set(name, [...(sourceTypes.get(name) ?? []), keys])
  }
}

const problems = []
const usedGaps = new Set()
for (const path of files.filter((file) => /^docs\/.+\.mdx?$/.test(file))) {
  const doc = readFileSync(path, 'utf8')
  for (const block of doc.matchAll(/```tsx?\n([\s\S]*?)```/g)) {
    const code = stripComments(block[1] ?? '')
    for (const [name, docKeys] of objectTypes(
      code,
      /^(?:export\s+)?type\s+(\w+)(?:<[^=]*>)?\s*=\s*(?:\w+(?:<[^>]*>)?\s*&\s*)*\{/gm,
    )) {
      const candidates = sourceTypes.get(name)
      // Example-only types (such as a template's props) have no source counterpart.
      if (candidates === undefined) continue
      const diffs = candidates.map((sourceKeys) => {
        const missing = [...sourceKeys].filter((key) => !docKeys.has(key))
        const extra = [...docKeys].filter((key) => !sourceKeys.has(key))
        return { missing, extra }
      })
      // Two source types may share a name (an internal one and the public one); match either.
      const best = diffs.reduce((a, b) =>
        a.missing.length + a.extra.length <= b.missing.length + b.extra.length ? a : b,
      )
      for (const key of best.missing) {
        const id = `${name}.${key}`
        if (gaps.has(id)) {
          usedGaps.add(id)
          continue
        }
        problems.push(`${path}: type ${name} is missing "${key}", which the source type has.`)
      }
      for (const key of best.extra) {
        problems.push(`${path}: type ${name} lists "${key}", which the source type does not have.`)
      }
    }
  }
}
for (const id of gaps) {
  if (!usedGaps.has(id)) problems.push(`${gapsPath}: ${id} is no longer a gap; remove it.`)
}

if (problems.length > 0) {
  console.error(problems.join('\n'))
  process.exit(1)
}
