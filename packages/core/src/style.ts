import type { JSX } from 'hono/jsx'

import { cssPropertyKey, inlineDeclarations, isImportantValue } from './css/parser'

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
    : property.replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase())

/**
 * Reads a JSX `style` prop as an object keyed like hono/jsx style objects.
 *
 * A string such as `"margin:0;color:red"` is parsed into camelCase keys, so components that
 * read `margin` or `padding` from the prop see it the same way as an object.
 */
export const styleObjectFromUnknown = (style: unknown): StyleRecord | undefined => {
  if (typeof style === 'string') {
    const normalized = new Map<string, string>()
    for (const [property, value] of inlineDeclarations(style)) {
      const key = toCamelCase(cssPropertyKey(property))
      normalized.delete(key)
      normalized.set(key, value)
    }
    return Object.fromEntries(normalized)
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

export const parseStyleAttribute = (style = ''): Record<string, string> => {
  const ordered = new Map<string, [string, string]>()
  for (const entry of inlineDeclarations(style)) {
    const key = cssPropertyKey(entry[0])
    ordered.delete(key)
    ordered.set(key, entry)
  }
  return Object.fromEntries(ordered.values())
}

export { isImportantValue }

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
  const merged = new Map<string, [string, string]>()
  for (const entries of [
    Object.entries(lowPrecedenceStyle),
    inlineDeclarations(highPrecedenceStyle ?? ''),
  ]) {
    for (const entry of entries) {
      const key = cssPropertyKey(entry[0])
      const low = merged.get(key)
      if (low && isImportantValue(low[1]) && !isImportantValue(entry[1])) continue
      merged.delete(key)
      merged.set(key, entry)
    }
  }

  return serializeStyleAttribute(Object.fromEntries(merged.values()))
}
