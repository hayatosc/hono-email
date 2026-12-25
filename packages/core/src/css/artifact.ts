import { isImportantValue } from '../style'
import {
  escapeSelector,
  normalizeCssValue,
  normalizeDeclarations,
  normalizeInScope,
  normalizeMediaQuery,
} from './normalize'
import {
  cssVariables as references,
  parseCss,
  readCssEscape,
  trimCss,
  type CssNode,
} from './parser'

/** Class-indexed inline and head styles, with CSS source order and selector metadata. */
export type CssBuildArtifact = {
  classes: string[]
  headCssByClass: Record<string, string>
  headRules?: HeadRule[]
  variableContext?: {
    theme: Record<string, string>
    rules: { classToken: string; declarations: CssNode[] }[]
  }
  inlineStylesByClass: Record<string, Record<string, string>>
  inlineStyleOrderByClass?: Record<string, Record<string, number>>
  renamedClasses: Record<string, string>
  droppedClasses: string[]
}

/** Optional classes override discovery; CSS rules are still processed in full. */
export type BuildCssArtifactOptions = {
  css: string
  classes?: string[]
}

const uniqueClasses = (classes: string[]): string[] =>
  Array.from(new Set(classes.map(trimCss).filter((className) => className !== '')))

const CLASS_TOKEN_TERMINATORS = new Set([':', ' ', '>', '+', '~', '[', ',', '.'])
const PSEUDO_SUFFIX_PATTERN = /^(?::[a-zA-Z][a-zA-Z-]*(?:\([^)]*\))?)+$/

const readClassToken = (
  selector: string,
  start: number,
): { token: string; end: number } | undefined => {
  let token = ''
  let index = start + 1
  for (; index < selector.length; index += 1) {
    const character = selector[index]
    if (!character) {
      break
    }

    if (character === '\\') {
      const { text, end } = readCssEscape(selector, index)
      if (!text || /[\r\n\f]/.test(text)) return undefined
      token += text
      index = end - 1
      continue
    }

    if (CLASS_TOKEN_TERMINATORS.has(character)) {
      break
    }

    token += character
  }

  return token === '' ? undefined : { token, end: index }
}

const extractClassTokens = (selector: string): string[] => {
  const tokens: string[] = []
  for (let index = 0; index < selector.length; index += 1) {
    if (selector[index] !== '.' || selector[index - 1] === '\\') {
      continue
    }
    const read = readClassToken(selector, index)
    if (read && !tokens.includes(read.token)) {
      tokens.push(read.token)
      index = read.end - 1
    }
  }
  return tokens
}

type ParsedSelector =
  | { kind: 'simple'; token: string }
  | { kind: 'pseudo'; token: string; pseudo: string }
  | { kind: 'unsupported'; token: string | undefined; tokens: string[] }

const unsupportedSelector = (selector: string): ParsedSelector => {
  const tokens = extractClassTokens(selector)
  return { kind: 'unsupported', token: tokens.at(-1), tokens }
}

const parseSelector = (selector: string): ParsedSelector => {
  const trimmed = trimCss(selector)
  if (!trimmed.startsWith('.')) {
    return unsupportedSelector(trimmed)
  }

  const read = readClassToken(trimmed, 0)
  if (!read) {
    return unsupportedSelector(trimmed)
  }

  const rest = trimmed.slice(read.end)
  if (rest === '') {
    return { kind: 'simple', token: read.token }
  }

  if (PSEUDO_SUFFIX_PATTERN.test(rest)) {
    return { kind: 'pseudo', token: read.token, pseudo: rest }
  }

  return unsupportedSelector(trimmed)
}

const renameVariantToken = (token: string): string => token.replaceAll(':', '-')

const setOwn = (target: Record<string, unknown>, key: string, value: unknown): void => {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  })
}

const ownValue = <T>(record: Record<string, T>, key: string): T | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined

export const normalizeRule = (
  nodes: CssNode[],
  cssVariables: Record<string, string>,
  normalize: typeof normalizeDeclarations = normalizeDeclarations,
): Record<string, string> => {
  const declarations: Record<string, string> = {}
  const important = new Set<string>()
  for (const priority of [false, true]) {
    for (const node of nodes) {
      if (node.type !== 'Declaration' || node.important !== priority) continue
      delete declarations[node.property]
      setOwn(declarations, node.property, node.value)
      if (priority) important.add(node.property)
    }
  }
  return normalize(declarations, cssVariables, important)
}

const serializeDeclarations = (declarations: Record<string, string>): string =>
  Object.entries(declarations)
    .map(([property, value]) =>
      isImportantValue(value) ? `${property}:${value}` : `${property}:${value} !important`,
    )
    .join(';')

const mergeStylesByClass = (
  target: Record<string, Record<string, string>>,
  orderTarget: Record<string, Record<string, number>>,
  classToken: string,
  declarations: Record<string, string>,
  ruleOrder: number,
): void => {
  const styles = ownValue(target, classToken) ?? {}
  const orderByProperty = ownValue(orderTarget, classToken) ?? {}
  for (const [property, value] of Object.entries(declarations)) {
    const previous = ownValue(styles, property)
    if (previous && isImportantValue(previous) && !isImportantValue(value)) continue
    delete styles[property]
    setOwn(styles, property, value)
    setOwn(orderByProperty, property, ruleOrder)
  }
  setOwn(target, classToken, styles)
  setOwn(orderTarget, classToken, orderByProperty)
}

type HeadRule = {
  classToken: string
  pseudo: string
  mediaQuery: string | string[] | undefined
  declarations: Record<string, string>
}

export const renderHeadRule = (rule: HeadRule, name: string): string => {
  const body = `.${escapeSelector(name)}${rule.pseudo}{${serializeDeclarations(rule.declarations)}}`
  if (!rule.mediaQuery) return body
  const queries = Array.isArray(rule.mediaQuery) ? rule.mediaQuery : [rule.mediaQuery]
  return queries.reduceRight((inner, query) => `@media ${query}{${inner}}`, body)
}

type VariableScope = { values: Record<string, string>; important: Set<string> }

const defineVariable = (scope: VariableScope, node: Extract<CssNode, { type: 'Declaration' }>) => {
  if (!node.property.startsWith('--')) return
  if (!node.important && scope.important.has(node.property)) return
  if (node.important) scope.important.add(node.property)
  scope.values[node.property] = normalizeCssValue(node.value)
}

const collectCssVariables = (nodes: CssNode[]): Record<string, string> => {
  const scope: VariableScope = { values: {}, important: new Set() }
  const initialValues: Record<string, string> = {}

  const collect = (currentNodes: CssNode[], inThemeLayer: boolean): void => {
    for (const node of currentNodes) {
      if (node.type === 'Declaration' && inThemeLayer && node.property.startsWith('--')) {
        defineVariable(scope, node)
        continue
      }

      if (node.type === 'Atrule') {
        if (node.name === 'property' && node.params.startsWith('--')) {
          const initial = node.children.find(
            (child) =>
              child.type === 'Declaration' && child.property.toLowerCase() === 'initial-value',
          )
          if (initial?.type === 'Declaration') {
            initialValues[node.params] = normalizeCssValue(initial.value)
          }
        }

        const isThemeLayer =
          inThemeLayer ||
          (node.name === 'layer' &&
            node.params
              .split(',')
              .map((p) => p.trim())
              .includes('theme'))

        collect(node.children, isThemeLayer)
        continue
      }

      if (node.type === 'Rule') {
        const { selector } = node
        if (
          selector === ':root' ||
          selector.startsWith(':root,') ||
          selector.startsWith(':root ')
        ) {
          for (const child of node.children) {
            if (child.type === 'Declaration' && child.property.startsWith('--')) {
              defineVariable(scope, child)
            }
          }
        }
        collect(node.children, inThemeLayer)
      }
    }
  }

  collect(nodes, false)
  return { ...initialValues, ...scope.values }
}

/** Builds a reusable email CSS artifact without rendering HTML or compiling Tailwind. */
export const buildCssArtifact = ({ css, classes }: BuildCssArtifactOptions): CssBuildArtifact => {
  const normalizedClasses = classes ? uniqueClasses(classes) : undefined
  const rootNodes = parseCss(css)
  const cssVariables = collectCssVariables(rootNodes)
  const inlineStylesByClass: Record<string, Record<string, string>> = {}
  const inlineStyleOrderByClass: Record<string, Record<string, number>> = {}
  const headCssByClass: Record<string, string> = {}
  const headRules: HeadRule[] = []
  const importantHeadRules: HeadRule[] = []
  const variableContext: CssBuildArtifact['variableContext'] = { theme: cssVariables, rules: [] }
  let usesVariables = false
  const renamedClasses: Record<string, string> = {}
  const discoveredClasses: string[] = []
  const discoveredClassSet = new Set<string>()
  const droppedClassSet = new Set<string>()
  type Variable = {
    pseudo: string
    conditions: string[]
    declaration: Extract<CssNode, { type: 'Declaration' }>
  }
  const variables = new Map<string, Variable[]>()
  const pendingHead: (() => void)[] = []
  const scopes = new Map<string, VariableScope>()
  let ruleOrder = 0

  const registerClass = (classToken: string): void => {
    if (!discoveredClassSet.has(classToken)) {
      discoveredClassSet.add(classToken)
      discoveredClasses.push(classToken)
    }
  }

  const processNodes = (nodes: CssNode[], queries: string[] = []): void => {
    for (const node of nodes) {
      if (node.type === 'Atrule') {
        processNodes(
          node.children,
          node.name === 'media' ? [...queries, normalizeMediaQuery(node.params)] : queries,
        )
        continue
      }

      if (node.type !== 'Rule') {
        continue
      }

      const currentRuleOrder = ruleOrder
      ruleOrder += 1
      const selector = parseSelector(node.selector)
      if (selector.kind === 'unsupported') {
        for (const classToken of selector.tokens) {
          registerClass(classToken)
        }
        if (selector.token) {
          droppedClassSet.add(selector.token)
        }
        continue
      }

      const classToken = selector.token
      registerClass(classToken)
      const pseudo = selector.kind === 'pseudo' ? selector.pseudo : ''
      if (pseudo) setOwn(renamedClasses, classToken, renameVariantToken(classToken))

      const resolveScope = (conditions: string[]): VariableScope => {
        const candidates = variables.get(classToken)
        if (!candidates) return { values: cssVariables, important: new Set() }
        const key = JSON.stringify([classToken, pseudo, conditions])
        const cached = scopes.get(key)
        if (cached) return cached
        const scope: VariableScope = { values: { ...cssVariables }, important: new Set() }
        for (const state of pseudo ? ['', pseudo] : ['']) {
          for (const candidate of candidates) {
            if (candidate.pseudo !== state) continue
            if (!candidate.conditions.every((query) => conditions.includes(query))) continue
            defineVariable(scope, candidate.declaration)
          }
        }
        scopes.set(key, scope)
        return scope
      }
      const appendHead = (children: CssNode[], conditions: string[]) => {
        const scope = resolveScope(conditions)
        const mediaQuery = conditions.length > 1 ? conditions : conditions[0]
        const active = children.filter(
          (node) =>
            node.type === 'Declaration' && (node.important || !scope.important.has(node.property)),
        )
        const entries = Object.entries(normalizeRule(active, scope.values, normalizeInScope))
        for (const priority of [false, true]) {
          const group = entries.filter(([, value]) => isImportantValue(value) === priority)
          if (!group.length) continue
          const target = priority ? importantHeadRules : headRules
          target.push({ classToken, pseudo, mediaQuery, declarations: Object.fromEntries(group) })
        }
      }
      const visitBlock = (children: CssNode[], conditions: string[]): CssNode[] => {
        const inHead = pseudo || conditions.length > 0
        let pending: CssNode[] = []
        for (const child of children) {
          if (child.type === 'Declaration') {
            if (child.property.startsWith('--')) {
              const list = variables.get(classToken) ?? []
              list.push({ pseudo, conditions, declaration: child })
              variables.set(classToken, list)
            }
            pending.push(child)
          }
          if (child.type !== 'Atrule' || child.name !== 'media') continue
          if (inHead && pending.length) {
            const segment = pending
            pendingHead.push(() => appendHead(segment, conditions))
            pending = []
          }
          visitBlock(child.children, [...conditions, normalizeMediaQuery(child.params)])
        }
        if (!inHead) return pending
        if (pending.length) pendingHead.push(() => appendHead(pending, conditions))
        return []
      }
      const direct = visitBlock(node.children, queries)
      if (!direct.length) continue
      usesVariables ||= direct.some(
        (child) => child.type === 'Declaration' && !references(child.value).next().done,
      )
      variableContext.rules.push({ classToken, declarations: direct })
      const normalized = normalizeRule(direct, cssVariables)
      if (!Object.keys(normalized).length) continue
      mergeStylesByClass(
        inlineStylesByClass,
        inlineStyleOrderByClass,
        classToken,
        normalized,
        currentRuleOrder,
      )
    }
  }

  processNodes(rootNodes)
  for (const emit of pendingHead) emit()
  for (const rule of importantHeadRules) headRules.push(rule)

  const reserved = new Set([...discoveredClasses, ...(normalizedClasses ?? [])])
  for (const [original, renamed] of Object.entries(renamedClasses)) {
    if (reserved.has(renamed) && original !== renamed) delete renamedClasses[original]
    else reserved.add(renamed)
  }
  for (const rule of headRules) {
    const token = rule.classToken
    const css = renderHeadRule(rule, ownValue(renamedClasses, token) ?? token)
    setOwn(headCssByClass, token, (ownValue(headCssByClass, token) ?? '') + css)
  }

  return {
    classes: normalizedClasses ?? discoveredClasses,
    headCssByClass,
    ...(headRules.length ? { headRules } : {}),
    ...(usesVariables ? { variableContext } : {}),
    inlineStylesByClass,
    inlineStyleOrderByClass,
    renamedClasses,
    droppedClasses: Array.from(droppedClassSet),
  }
}
