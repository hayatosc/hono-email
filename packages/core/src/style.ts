import type { JSX } from 'hono/jsx'

export type StyleValue = string | number
export type StyleRecord = Record<string, StyleValue>

const kebabCasePattern = /[A-Z]/g

// Same key and number handling as hono/jsx `style` props, so a style object means the same
// in `markdownCustomStyles` as on an element: `padding: 8` is `8px`, `lineHeight: 1.5` and
// `fontWeight: 700` stay unitless, and keys that start with `-` are kept as written.
const toKebabCase = (value: string): string =>
  value.startsWith('-')
    ? value
    : value.replace(kebabCasePattern, (match) => `-${match.toLowerCase()}`)

const UNITLESS_PROPERTY_PATTERN =
  /^(?:a|border-im|column(?:-c|s)|flex(?:$|-[^b])|grid-(?!.*gap)(?:ar|[^a])|font-w|li|or|sca|st|ta|wido|z)|ty$/

const formatStyleNumber = (property: string, value: number): string =>
  UNITLESS_PROPERTY_PATTERN.test(property) ? `${value}` : `${value}px`

const toCamelCase = (property: string): string =>
  property.startsWith('-')
    ? property
    : property.toLowerCase().replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase())

/**
 * Reads a JSX `style` prop as an object keyed like hono/jsx style objects.
 *
 * A string such as `"margin:0;color:red"` is parsed into camelCase keys, so components that
 * read `margin` or `padding` from the prop see it the same way as an object.
 */
export const styleObjectFromUnknown = (style: unknown): StyleRecord | undefined => {
  if (typeof style === 'string') {
    const normalized: StyleRecord = {}
    for (const [property, value] of Object.entries(parseStyleAttribute(style))) {
      normalized[toCamelCase(property)] = value
    }
    return normalized
  }

  if (typeof style === 'object' && style !== null && !Array.isArray(style)) {
    const normalized: StyleRecord = {}

    for (const [key, value] of Object.entries(style)) {
      if (value === undefined || value === null) {
        continue
      }

      if (typeof value !== 'string' && typeof value !== 'number') {
        return undefined
      }

      normalized[key] = value
    }

    return normalized
  }

  return undefined
}

export const normalizeStyleObject = (
  style?: JSX.CSSProperties | StyleRecord,
): Record<string, string> => {
  if (!style) {
    return {}
  }

  const normalized: Record<string, string> = {}

  for (const [key, value] of Object.entries(style)) {
    if (value === undefined || value === null) {
      continue
    }

    if (typeof value !== 'string' && typeof value !== 'number') {
      continue
    }

    const property = toKebabCase(key)
    normalized[property] = typeof value === 'number' ? formatStyleNumber(property, value) : value
  }

  return normalized
}

// Values such as url('data:image/png;base64,…') or "a;b" contain semicolons, so only a
// semicolon outside quotes, parentheses and escapes ends a declaration.
const splitDeclarations = (style: string): string[] => {
  const declarations: string[] = []
  let quote: string | undefined
  let depth = 0
  let start = 0
  for (let index = 0; index < style.length; index += 1) {
    const char = style[index]
    if (char === '\\') {
      index += 1
    } else if (quote !== undefined) {
      if (char === quote) quote = undefined
    } else if (char === '"' || char === "'") {
      quote = char
    } else if (char === '(') {
      depth += 1
    } else if (char === ')') {
      depth = Math.max(0, depth - 1)
    } else if (char === ';' && depth === 0) {
      declarations.push(style.slice(start, index))
      start = index + 1
    }
  }
  declarations.push(style.slice(start))
  return declarations
}

export const parseStyleAttribute = (style?: string): Record<string, string> => {
  if (!style) {
    return {}
  }

  return splitDeclarations(style)
    .map((declaration) => declaration.trim())
    .filter(Boolean)
    .reduce<Record<string, string>>((accumulator, declaration) => {
      const separatorIndex = declaration.indexOf(':')
      if (separatorIndex === -1) {
        return accumulator
      }

      const property = declaration.slice(0, separatorIndex).trim()
      const value = declaration.slice(separatorIndex + 1).trim()
      if (property !== '' && value !== '') {
        accumulator[property] = value
      }
      return accumulator
    }, {})
}

const IMPORTANT_VALUE_PATTERN = /!\s*important\s*$/i

export const isImportantValue = (value: string): boolean => IMPORTANT_VALUE_PATTERN.test(value)

export const serializeStyleAttribute = (style: Record<string, string>): string =>
  Object.entries(style)
    .map(([property, value]) => `${property}:${value}`)
    .join(';')

/**
 * Merges style declarations, giving precedence to the first argument.
 *
 * Declarations in `highPrecedenceStyle` override matching properties in
 * `lowPrecedenceStyle` and are serialized last, so they win in the resulting
 * `style` attribute, unless only the `lowPrecedenceStyle` value is `!important`.
 *
 * @param highPrecedenceStyle - Declarations that win over `lowPrecedenceStyle`.
 * @param lowPrecedenceStyle - Declarations used only for properties that
 * `highPrecedenceStyle` does not set.
 * @returns The merged `style` attribute value.
 */
export const mergeStyleAttributes = (
  highPrecedenceStyle: string | undefined,
  lowPrecedenceStyle: Record<string, string>,
): string => {
  const merged = { ...lowPrecedenceStyle }
  for (const [property, value] of Object.entries(parseStyleAttribute(highPrecedenceStyle))) {
    // The cascade lets an important declaration win over a normal one regardless of origin.
    const low = merged[property]
    if (low !== undefined && isImportantValue(low) && !isImportantValue(value)) continue
    delete merged[property]
    merged[property] = value
  }

  return serializeStyleAttribute(merged)
}
