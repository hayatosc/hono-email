import { decodeHTMLAttribute } from 'entities'

import { parseAttributePairs, type AttributePair } from '../html-attribute'
import { tokenizeHtml, type HtmlTagToken } from '../html-tokenizer'
import { isImportantValue, mergeStyleAttributes } from '../style'
import { normalizeRule, renderHeadRule, type CssBuildArtifact } from './artifact'
import type { CssNode } from './parser'

// Class names come from user markup, so `toString` or `constructor` must not resolve to
// Object.prototype members of the artifact's lookup tables.
const ownValue = <T>(record: Record<string, T>, key: string): T | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined

export type InlineCssArtifactResult = {
  html: string
  headCss: string
  droppedClasses: string[]
}

export type InlineCssArtifactOptions = {
  onMissingClass?: (className: string) => void
  removeAttribute?: string | undefined
}

const classNames = (attributes: AttributePair[]): string[] =>
  decodeHTMLAttribute(attributes.find(({ name }) => name === 'class')?.value ?? '')
    .split(/[\t\n\f\r ]+/)
    .filter(Boolean)

const readAttributes = (tag: HtmlTagToken): AttributePair[] =>
  parseAttributePairs(tag.raw.slice(tag.nameEnd - tag.start, tag.selfClosing ? -2 : -1))

const rawTextTags = new Set(['xmp', 'iframe', 'noembed', 'noframes'])

/** Collects unique class tokens in document order. */
export const collectCssClassesFromHtml = async (html: string): Promise<string[]> => {
  const classes = new Set<string>()
  for (const tag of tokenizeHtml(html, { rawTextTags })) {
    if (tag.type !== 'tag' || tag.closing) continue
    for (const name of classNames(readAttributes(tag))) classes.add(name)
  }
  return [...classes]
}

const attribute = (name: string, value: string): string => {
  const encoded = value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
  return ` ${name}="${encoded}"`
}

const updateTag = (
  tag: HtmlTagToken,
  attributes: AttributePair[],
  changes: Map<string, string | null>,
): string => {
  if (!changes.size) return tag.raw
  const offset = tag.nameEnd - tag.start
  const end = tag.raw.length - (tag.selfClosing ? 2 : 1)
  let result = ''
  let cursor = 0
  for (const { name, start, end } of attributes) {
    const value = changes.get(name)
    if (value === undefined) continue
    result += tag.raw.slice(cursor, offset + start)
    if (value !== null) result += attribute(name, value)
    changes.set(name, null)
    cursor = offset + end
  }
  const tail = tag.raw.slice(cursor, end)
  const trailingWhitespace = /[\t\n\f\r ]*$/.exec(tail)?.[0] ?? ''
  result += tail.slice(0, tail.length - trailingWhitespace.length)
  for (const [name, value] of changes) {
    if (value !== null) result += attribute(name, value)
  }
  return result + trailingWhitespace + tag.raw.slice(end)
}

type Declaration = { property: string; value: string; sourceOrder: number }

const mergeDeclarations = (attributes: AttributePair[], declarations: Declaration[]): string => {
  // Stable sorting preserves class and declaration order for equal priorities.
  declarations.sort(
    (left, right) =>
      Number(isImportantValue(left.value)) - Number(isImportantValue(right.value)) ||
      left.sourceOrder - right.sourceOrder,
  )
  const merged: Record<string, string> = {}
  for (const { property, value } of declarations) {
    delete merged[property]
    Object.defineProperty(merged, property, {
      value,
      enumerable: true,
      configurable: true,
      writable: true,
    })
  }
  const style = attributes.find(({ name }) => name === 'style')?.value ?? ''
  return mergeStyleAttributes(decodeHTMLAttribute(style), merged)
}

/** Applies inline/head styles, reporting used unsupported classes to the caller. */
export const inlineCssArtifact = async (
  html: string,
  artifact: CssBuildArtifact,
  options: InlineCssArtifactOptions = {},
): Promise<InlineCssArtifactResult> => {
  const knownClasses = new Set(artifact.classes)
  const context = artifact.variableContext
  const rulesByClass = new Map<string, number[]>()
  context?.rules.forEach(({ classToken }, index) => {
    const indices = rulesByClass.get(classToken) ?? []
    indices.push(index)
    rulesByClass.set(classToken, indices)
  })
  const droppedClasses = new Set(artifact.droppedClasses)
  const removeAttribute = options.removeAttribute?.toLowerCase()
  const responsiveCss = new Set<string>()
  const used = new Set<string>()
  const renames = new Map(Object.entries(artifact.renamedClasses))
  if (artifact.headRules && renames.size) {
    const reserved = new Set(await collectCssClassesFromHtml(html))
    for (const [token, renamed] of renames) {
      if (token !== renamed && reserved.has(renamed)) renames.delete(token)
    }
  }
  const usedDroppedClasses = new Set<string>()
  let transformed = ''

  for (const tag of tokenizeHtml(html, { rawTextTags })) {
    if (tag.type !== 'tag' || tag.closing) {
      transformed += tag.raw
      continue
    }
    const attributes = readAttributes(tag)
    const changes = new Map<string, string | null>()
    if (removeAttribute && attributes.some(({ name }) => name === removeAttribute)) {
      changes.set(removeAttribute, null)
    }
    const declarations: Declaration[] = []
    const indices = new Set<number>()
    const outputTokens: string[] = []
    let renamed = false
    for (const token of classNames(attributes)) {
      if (!knownClasses.has(token)) {
        outputTokens.push(token)
        options.onMissingClass?.(token)
        continue
      }
      if (droppedClasses.has(token)) {
        usedDroppedClasses.add(token)
        renamed = true
        continue
      }
      const renamedToken = renames.get(token)
      outputTokens.push(renamedToken ?? token)
      if (renamedToken) renamed = true

      const inlineStyle = ownValue(artifact.inlineStylesByClass, token)
      if (context) {
        for (const index of rulesByClass.get(token) ?? []) indices.add(index)
      } else if (inlineStyle) {
        const order =
          artifact.inlineStyleOrderByClass && ownValue(artifact.inlineStyleOrderByClass, token)
        for (const [property, value] of Object.entries(inlineStyle)) {
          declarations.push({
            property,
            value,
            sourceOrder: order?.[property] ?? Number.MAX_SAFE_INTEGER,
          })
        }
      }
      const mediaRule = ownValue(artifact.headCssByClass, token)
      if (artifact.headRules) used.add(token)
      else if (mediaRule) responsiveCss.add(mediaRule)
    }
    if (context && indices.size) {
      const nodes: CssNode[] = []
      for (const index of [...indices].sort((a, b) => a - b)) {
        for (const node of context.rules[index]?.declarations ?? []) nodes.push(node)
      }
      const normalized = normalizeRule(nodes, context.theme)
      for (const [property, value] of Object.entries(normalized)) {
        declarations.push({ property, value, sourceOrder: 0 })
      }
    }
    if (renamed) changes.set('class', outputTokens.join(' ') || null)
    if (declarations.length) changes.set('style', mergeDeclarations(attributes, declarations))
    transformed += updateTag(tag, attributes, changes)
  }

  return {
    html: transformed,
    headCss: artifact.headRules
      ? artifact.headRules
          .filter((rule) => used.has(rule.classToken))
          .map((rule) => renderHeadRule(rule, renames.get(rule.classToken) ?? rule.classToken))
          .join('')
      : [...responsiveCss].join(''),
    droppedClasses: [...usedDroppedClasses],
  }
}

// A raw `</style` in generated CSS closes the HTML element early even inside a CSS string.
const escapeStyleEndTag = (css: string): string => {
  let escaped = ''
  let cursor = 0
  while (cursor < css.length) {
    const start = css.indexOf('<', cursor)
    if (start < 0) return escaped + css.slice(cursor)
    if (css.slice(start, start + 7).toLowerCase() === '</style') {
      escaped += `${css.slice(cursor, start)}<\\/`
      cursor = start + 2
      continue
    }
    escaped += css.slice(cursor, start + 1)
    cursor = start + 1
  }
  return escaped
}

export const wrapGeneratedHeadCss = (css: string): string =>
  css === '' ? '' : `<style data-hono-email-head="true">${escapeStyleEndTag(css)}</style>`
