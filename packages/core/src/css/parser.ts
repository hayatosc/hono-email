type CssDeclaration = {
  property: string
  value: string
  valueStart: number
  valueEnd: number
}

export type CssNode =
  | { type: 'Rule'; selector: string; children: CssNode[] }
  | { type: 'Atrule'; name: string; params: string; children: CssNode[] }
  | { type: 'Declaration'; property: string; value: string; important: boolean }

type Statement =
  | { type: 'open'; prelude: string }
  | { type: 'close' }
  | { type: 'declaration'; declaration: CssDeclaration; important: boolean; end: number }

const CSS_SPACE = /[\t\n\f\r ]/

export const cssPropertyKey = (property: string): string =>
  property.startsWith('--') ? property : property.replace(/[A-Z]/g, (c) => c.toLowerCase())

export const trimCss = (text: string): string => {
  let start = 0
  let end = text.length
  while (start < end && CSS_SPACE.test(text.charAt(start))) start++
  while (end > start && CSS_SPACE.test(text.charAt(end - 1))) {
    let previous = end - 2
    while (previous >= start && text[previous] === '\\') previous--
    if ((end - 2 - previous) % 2 === 1 && /[ \t]/.test(text.charAt(end - 1))) break
    end--
  }
  return text.slice(start, end)
}

const skipTrivia = (css: string, start: number): number => {
  let index = start
  while (index < css.length) {
    if (css.startsWith('/*', index)) {
      const end = css.indexOf('*/', index + 2)
      if (end < 0) return css.length
      index = end + 2
    } else if (CSS_SPACE.test(css[index] ?? '')) {
      index += 1
    } else {
      break
    }
  }
  return index
}

const stringEnd = (css: string, start: number): number => {
  for (let index = start + 1; index < css.length; index += 1) {
    const char = css[index]
    if (char === css[start]) return index + 1
    if (char === '\n' || char === '\r' || char === '\f') return index
    if (char === '\\') {
      index = css.startsWith('\r\n', index + 1) ? index + 2 : readCssEscape(css, index).end - 1
    }
  }
  return css.length
}

// Unquoted URLs are a single CSS token: brackets and comment openers can be URL data.
type UrlToken = { start: number; valueEnd: number; end: number }

const readUrl = (css: string, contentStart: number): UrlToken => {
  let index = contentStart
  while (/[\t\n\f\r ]/.test(css[index] ?? '')) index++
  const first = css[index]
  let start = index
  let valueEnd: number | undefined
  if (first === '"' || first === "'") {
    start++
    const end = stringEnd(css, index)
    valueEnd = css[end - 1] === first ? end - 1 : end
    index = skipTrivia(css, end)
  }
  while (index < css.length && css[index] !== ')') {
    index += css[index] === '\\' ? 2 : 1
  }
  return { start, valueEnd: valueEnd ?? index, end: Math.min(index + 1, css.length) }
}

const HEX_ESCAPE = /\\([a-f\d]{1,6})(?:\r\n|[\t\n\f\r ])?/iy

export const readCssEscape = (css: string, index: number): { text: string; end: number } => {
  HEX_ESCAPE.lastIndex = index
  const hex = HEX_ESCAPE.exec(css)?.[1]
  if (!hex) return { text: css.charAt(index + 1), end: index + 2 }
  const point = Number.parseInt(hex, 16)
  const invalid = !point || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)
  return { text: String.fromCodePoint(invalid ? 0xfffd : point), end: HEX_ESCAPE.lastIndex }
}

const customPropertyKey = (raw: string): string => {
  if (!raw.includes('\\')) return raw
  let key = ''
  for (let index = 0; index < raw.length; index++) {
    if (raw[index] !== '\\') {
      key += raw[index]
      continue
    }
    const { text, end } = readCssEscape(raw, index)
    if (!text) return raw
    key += /^[-\w\u0080-\uFFFF]/.test(text)
      ? text
      : `\\${text.charCodeAt(0).toString(16).padStart(6, '0')}`
    index = end - 1
  }
  return key.startsWith('--') ? key : raw
}

const keywordEnd = (css: string, index: number, keyword: string): number | undefined => {
  for (const letter of keyword) {
    if (css[index] === '\\') {
      HEX_ESCAPE.lastIndex = index
      const hex = HEX_ESCAPE.exec(css)?.[1]
      if (hex) {
        const point = Number.parseInt(hex, 16)
        if (point > 127 || String.fromCharCode(point).toLowerCase() !== letter) return
        index = HEX_ESCAPE.lastIndex
        continue
      }
      index++
    }
    if (css[index]?.toLowerCase() !== letter) return
    index++
  }
  return index
}

const urlToken = (css: string, index: number): UrlToken | undefined => {
  const first = css[index]
  if (first !== 'u' && first !== 'U' && first !== '\\') return
  if (/[\w\u0080-\uFFFF-]/.test(css[index - 1] ?? '')) return
  const end = keywordEnd(css, index, 'url')
  if (end !== undefined && css[end] === '(') return readUrl(css, end + 1)
}

const urlTokenEnd = (css: string, index: number) => urlToken(css, index)?.end

const literalEnd = (css: string, index: number): number | undefined => {
  const char = css[index]
  if (char === '"' || char === "'") return stringEnd(css, index)
  if (css.startsWith('/*', index)) return skipTrivia(css, index)
  return urlTokenEnd(css, index)
}

type VariableReference = { start: number; end: number; name: string; fallback: string | undefined }

export const mayReferenceVariable = (css: string): boolean =>
  css.includes('(') && (/var\(/i.test(css) || css.includes('\\'))

export function* cssVariables(css: string): Generator<VariableReference> {
  let depth = 0
  let argumentStart = 0
  let start = 0
  let comma = -1
  for (let index = 0; index < css.length; index++) {
    const end = literalEnd(css, index)
    if (end !== undefined) index = end - 1
    else if (!depth && /[-\w\u0080-\uFFFF\\]/.test(css.charAt(index))) {
      const open = keywordEnd(css, index, 'var')
      if (open === undefined || css[open] !== '(') {
        while (index < css.length && /[-\w\u0080-\uFFFF\\]/.test(css.charAt(index))) {
          index = css[index] === '\\' ? readCssEscape(css, index).end : index + 1
        }
        index--
        continue
      }
      start = index
      index = open
      argumentStart = open + 1
      depth = 1
      comma = -1
    } else if (css[index] === '\\') index = readCssEscape(css, index).end - 1
    else if (!depth) continue
    else if (css[index] === '(') depth++
    else if (css[index] === ',' && depth === 1 && comma < 0) comma = index
    else if (css[index] === ')' && --depth === 0) {
      const argument = css.slice(argumentStart, comma < 0 ? index : comma)
      const first = skipTrivia(argument, 0)
      let end = first
      while (end < argument.length) {
        if (argument[end] === '\\') end = readCssEscape(argument, end).end
        else if (/[-\w\u0080-\uFFFF]/.test(argument.charAt(end))) end++
        else break
      }
      if (skipTrivia(argument, end) !== argument.length) continue
      const name = customPropertyKey(argument.slice(first, end))
      if (!name.startsWith('--')) continue
      const fallback = comma < 0 ? undefined : trimCss(css.slice(comma + 1, index))
      yield { start, end: index + 1, name, fallback }
    }
  }
}

export const transformCssSyntax = (css: string, transform: (syntax: string) => string): string => {
  let result = ''
  let start = 0
  for (let index = 0; index < css.length; index++) {
    let end = literalEnd(css, index)
    if (end === undefined && css[index] === '\\') {
      end = readCssEscape(css, index).end
      while (end < css.length && /[-\w\u0080-\uFFFF\\]/.test(css.charAt(end))) {
        end = css[end] === '\\' ? readCssEscape(css, end).end : end + 1
      }
      while (index > start && /[-\w\u0080-\uFFFF]/.test(css.charAt(index - 1))) index--
    }
    if (end === undefined) continue
    result += transform(css.slice(start, index)) + css.slice(index, end)
    start = end
    index = end - 1
  }
  return result + transform(css.slice(start))
}

export function* cssUrls(css: string): Generator<string> {
  for (let index = 0; index < css.length; index++) {
    const token = urlToken(css, index)
    if (token) {
      yield css.slice(token.start, token.valueEnd)
      index = token.end - 1
    } else if (css[index] === '\\') index++
    else if (css[index] === '"' || css[index] === "'") index = stringEnd(css, index) - 1
    else if (css.startsWith('/*', index)) index = skipTrivia(css, index) - 1
  }
}

export function* shortColorOffsets(css: string): Generator<number> {
  for (let index = 0; index < css.length; index++) {
    const char = css[index]
    const end = urlTokenEnd(css, index)
    if (end !== undefined) index = end - 1
    else if (char === '\\') index++
    else if (char === '"' || char === "'") index = stringEnd(css, index) - 1
    else if (css.startsWith('/*', index)) index = skipTrivia(css, index) - 1
    else if (
      char === '#' &&
      /^[a-f\d]{3}$/i.test(css.slice(index + 1, index + 4)) &&
      !/[\w\\\u0080-\uFFFF-]/.test(css[index + 4] ?? '')
    ) {
      yield index
      index += 3
    }
  }
}

const COMMENT = /\/\*[\s\S]*?\*\//g
const isProperty = (property: string): boolean => {
  if (!property) return false
  for (let index = 0; index < property.length; index++) {
    const char = property.charAt(index)
    if (/[-\w\u0080-\uFFFF]/.test(char)) continue
    if (char !== '\\') return false
    HEX_ESCAPE.lastIndex = index
    if (HEX_ESCAPE.test(property)) {
      index = HEX_ESCAPE.lastIndex - 1
    } else {
      index++
      if (index === property.length || /[\r\n\f]/.test(property.charAt(index))) return false
    }
  }
  return true
}

type ScanCssOptions = {
  declarationList?: boolean
  validateSplitProperties?: boolean
}

function* scanCss(css: string, options: ScanCssOptions = {}): Generator<Statement> {
  let depth = options.declarationList ? 1 : 0
  let index = skipTrivia(css, 0)
  while (index < css.length) {
    const start = index
    let colon = -1
    let bang = -1
    const closers: string[] = []
    for (; index < css.length; index += 1) {
      const char = css[index]
      const url = urlTokenEnd(css, index)
      if (url !== undefined) {
        index = url - 1
      } else if (char === '\\') {
        if (index + 1 < css.length) index += 1
      } else if (char === '"' || char === "'") {
        index = stringEnd(css, index) - 1
      } else if (css.startsWith('/*', index)) {
        index = skipTrivia(css, index) - 1
      } else if (char === '(' || char === '[') {
        closers.push(char === '(' ? ')' : ']')
      } else if (
        char === '{' &&
        (closers.length > 0 || (colon >= 0 && css.startsWith('--', start)))
      ) {
        closers.push('}')
      } else if (closers.length > 0) {
        if (char === closers.at(-1)) closers.pop()
      } else if (char === '{' || char === '}' || char === ';') {
        break
      } else if (char === ':' && colon < 0) {
        colon = index
      } else if (char === '!') {
        bang = index
      }
    }

    const delimiter = css[index]
    if (delimiter === '{') {
      yield { type: 'open', prelude: css.slice(start, index) }
      depth += 1
    } else {
      if (depth > 0 && colon > start && css[start] !== '@') {
        const separator = options.validateSplitProperties ? '' : ' '
        const property = trimCss(css.slice(start, colon).replace(COMMENT, separator))
        const priorityEnd =
          bang > colon ? keywordEnd(css, skipTrivia(css, bang + 1), 'important') : undefined
        const important = priorityEnd !== undefined && skipTrivia(css, priorityEnd) === index
        const valueEnd = important ? bang : index
        const valueStart = property.startsWith('--') ? colon + 1 : skipTrivia(css, colon + 1)
        if (isProperty(property) && valueStart <= valueEnd) {
          const value = css.slice(valueStart, valueEnd)
          yield {
            type: 'declaration',
            end: index,
            declaration: { property, value, valueStart, valueEnd },
            important,
          }
        }
      }
      if (delimiter === '}' && depth > 0 && !(options.declarationList && depth === 1)) {
        yield { type: 'close' }
        depth -= 1
      }
    }
    index = skipTrivia(css, index + 1)
  }
}

export const isImportantValue = (value: string): boolean => {
  if (!value.includes('!')) return false
  const [first] = scanCss(`--value:${value}`, { declarationList: true })
  return first?.type === 'declaration' && first.important
}

export function* inlineDeclarations(css: string): Generator<[string, string]> {
  const important = new Set<string>()
  let nested = 0
  for (const statement of scanCss(css, { declarationList: true })) {
    if (statement.type === 'open') nested++
    else if (statement.type === 'close') nested--
    else if (nested === 0) {
      const { valueStart } = statement.declaration
      const property = customPropertyKey(statement.declaration.property)
      const value = trimCss(css.slice(valueStart, statement.end))
      const key = cssPropertyKey(property)
      if (!value || (!statement.important && important.has(key))) continue
      if (statement.important) important.add(key)
      yield [property, value]
    }
  }
}

export const collectCssDeclarations = (css: string, options?: ScanCssOptions): CssDeclaration[] => {
  const declarations: CssDeclaration[] = []
  for (const statement of scanCss(css, options)) {
    if (statement.type === 'declaration') declarations.push(statement.declaration)
  }
  return declarations
}

type CssPart = 'selector' | 'params' | 'value'

const needsSpace = (kind: CssPart, previous: string, next: string): boolean => {
  if (!previous || !next || /[(,]$/.test(previous) || next === ')' || next === ',') return false
  if (kind === 'params') return !previous.endsWith(':') && next !== ':'
  if (kind === 'value') {
    if (/[/*]$/.test(previous) || next === '/' || next === '*') return false
    if (next === '#' && /^[+-]?(?:\d*\.)?\d+$/.test(previous)) return false
    if (/^url\(/i.test(previous) && previous.endsWith(')')) return false
  }
  return true
}

const serializeString = (quoted: string): string => {
  if (quoted.length < 2 || !quoted.startsWith("'") || !quoted.endsWith("'")) return quoted
  const content = quoted.slice(1, -1).replace(/\\.|"/g, (part) => {
    if (part === '"') return '\\"'
    return part === "\\'" ? "'" : part
  })
  return `"${content}"`
}

// Inlining uses compact CSS, while validation and color replacement need the original source ranges.
const compactCss = (css: string, kind: CssPart): string => {
  let result = ''
  let start = 0
  for (let index = 0; index < css.length; index += 1) {
    const char = css[index] ?? ''
    if (CSS_SPACE.test(char) || css.startsWith('/*', index)) {
      const next = skipTrivia(css, index)
      const separator =
        kind !== 'selector' || CSS_SPACE.test(css.slice(index, next).replace(COMMENT, ''))
      if (separator && needsSpace(kind, css.slice(start, index), css[next] ?? '')) result += ' '
      start = next
      index = next - 1
      continue
    }
    const end = urlTokenEnd(css, index)
    if (end !== undefined) {
      result += css.slice(index, end).replace(/^url\(\s*(["'])([^"'()\s\\]+)\1\s*\)$/i, 'url($2)')
      index = end - 1
    } else if (char === '"' || char === "'") {
      const end = stringEnd(css, index)
      result += serializeString(css.slice(index, end))
      index = end - 1
    } else if (char === '\\') {
      const { end } = readCssEscape(css, index)
      result += css.slice(index, end)
      index = end - 1
    } else {
      result += char
    }
  }
  return result
}

export const parseCss = (css: string): CssNode[] => {
  const root: CssNode[] = []
  const parents: CssNode[][] = []
  let nodes = root
  for (const statement of scanCss(css)) {
    if (statement.type === 'close') {
      nodes = parents.pop() ?? root
    } else if (statement.type === 'open') {
      const { prelude } = statement
      const children: CssNode[] = []
      const atRule = /^@([\w-]+)/.exec(prelude)
      if (atRule) {
        nodes.push({
          type: 'Atrule',
          name: (atRule[1] ?? '').toLowerCase(),
          params: customPropertyKey(compactCss(prelude.slice(atRule[0].length), 'params')),
          children,
        })
      } else {
        nodes.push({ type: 'Rule', selector: compactCss(prelude, 'selector'), children })
      }
      parents.push(nodes)
      nodes = children
    } else {
      const { value } = statement.declaration
      const property = customPropertyKey(statement.declaration.property)
      nodes.push({
        type: 'Declaration',
        property,
        value: property.startsWith('--') ? value : compactCss(value, 'value'),
        important: statement.important,
      })
    }
  }
  return root
}
