import { describe, expect, test } from 'bun:test'

import { raw } from 'hast-util-raw'

import { buildCssArtifact } from './css/artifact'
import { inlineCssArtifact, wrapGeneratedHeadCss } from './css/inline'
import { resolveCssVariables } from './css/normalize'
import { collectCssDeclarations } from './css/parser'
import { renderMarkdownHtml } from './markdown/render'
import { styleObjectFromUnknown } from './style'
import { renderPlainText } from './text'
import { ensureSixHex } from './transform/six-hex'
import { validateHtml } from './validate/html'

function* traces<T>(alphabet: readonly T[], depth: number): Generator<T[]> {
  yield []
  if (depth === 0) return
  for (const prefix of traces(alphabet, depth - 1)) {
    for (const event of alphabet) yield [...prefix, event]
  }
}

const parse = (value: string) => {
  const tree = raw({ type: 'root', children: [{ type: 'raw', value }] })
  if (tree.type !== 'root') throw new Error('Expected a fragment')
  return tree.children
}

const delimiters = ['x', ';', ':', '}', '\\"', '\\\\']

const cssBoundaries = (source: string, respectQuotes: boolean) => {
  const boundaries: number[] = []
  let quoted = false
  let escaped = false
  for (let index = 0; index < source.length; index++) {
    const char = source[index]
    if (escaped) escaped = false
    else if (char === '\\') escaped = true
    else if (char === '"' && respectQuotes) quoted = !quoted
    else if (!quoted && (char === ';' || char === '}')) boundaries.push(index)
  }
  return boundaries
}

const attributes = [
  'title="x > y"',
  "title='a &amp; b'",
  'title=plain',
  'hidden',
  'class=item',
  'class="it&#101;m"',
  'class="it&#x65;m"',
  'class="other&#32;item"',
  'class=other',
]
const artifact = buildCssArtifact({ css: '.item{font-family:"A &amp; B"}' })

const attributeModel = (events: string[], firstWins: boolean) => {
  const properties = new Map<string, string>()
  for (const event of events) {
    const name = event.split('=')[0] ?? ''
    if (firstWins && properties.has(name)) continue
    properties.set(name, event)
  }
  if (properties.has('class') && properties.get('class') !== 'class=other') {
    properties.set('style', 'style="font-family:&quot;A &amp;amp; B&quot;"')
  }
  return `<p ${[...properties.values()].join(' ')}>body</p>`
}

const paragraph = (html: string) => {
  const nodes = parse(html)
  const [p] = nodes
  if (nodes.length !== 1 || p?.type !== 'element' || p.tagName !== 'p') throw new Error(html)
  return {
    properties: p.properties,
    text: p.children.map((child) => (child.type === 'text' ? child.value : null)),
  }
}

const entities = [
  ['&lt;', '<'],
  ['&gt;', '>'],
  ['&amp;', '&'],
  ['b', 'b'],
] as const

const markdownModel = (events: (typeof entities)[number][], escape: boolean) => {
  let value = ''
  for (const [entity, decoded] of events) value += escape ? entity : decoded
  return `<div><p>pre${value}post</p></div>`
}

const literalText = (html: string) => {
  const nodes = parse(html)
  const [container] = nodes
  if (nodes.length !== 1 || container?.type !== 'element' || container.tagName !== 'div') {
    return null
  }
  const [p] = container.children
  if (container.children.length !== 1 || p?.type !== 'element' || p.tagName !== 'p') return null
  const [text] = p.children
  return p.children.length === 1 && text?.type === 'text' ? text.value : null
}

describe('bounded rendering models', () => {
  test('plain text decodes complete references once after extracting HTML content', () => {
    const alphabet = [
      ['&amp;lt;', '&lt;'],
      ['&lt;', '<'],
      ['&copy;', '©'],
      ['&NotEqualTilde;', '≂̸'],
      ['&copy', '&copy'],
      ['&unknown;', '&unknown;'],
      ['&#169;', '©'],
      ['&#x1F600;', '😀'],
      ['&#0;', '&#0;'],
      ['&#x110000;', '&#x110000;'],
    ] as const
    let checked = 0
    let counterexamples = 0
    for (const events of traces(alphabet, 2)) {
      const source = `a${events.map(([raw]) => raw).join('')}z`
      const expected = `a${events.map(([, decoded]) => decoded).join('')}z`
      if (expected.replaceAll('&lt;', '<') !== expected) counterexamples++
      for (const html of [`<p>${source}</p>`, `<pre>${source}</pre>`, `<img alt="${source}">`]) {
        expect(renderPlainText(html), html).toBe(expected)
        checked++
      }
    }
    expect(checked).toBe(333)
    expect(counterexamples).toBeGreaterThan(0)
  })

  test('hex escape terminators keep quoted declarations and policy boundaries', async () => {
    for (const terminator of [' ', '\t', '\n', '\r', '\r\n', '\f']) {
      for (const digits of ['42', '000042']) {
        for (const quote of ['"', "'"]) {
          const text = `A\\${digits}${terminator}1rem`
          const prefix = `font-family:${quote}${text}${quote}`
          const style = `${prefix};filter:blur(1px)`
          const css = `.x{${style}}`
          const attr = quote === '"' ? "'" : '"'
          const declarations = collectCssDeclarations(css)
          expect(declarations.map((d) => d.valueEnd)).toEqual([3 + prefix.length, 3 + style.length])
          expect(() => validateHtml(`<head><style>${css}</style></head>`)).toThrow(/filter/)
          expect(() => validateHtml(`<p style=${attr}${style}${attr}>x</p>`)).toThrow(/filter/)
          const safe = `.x{${prefix};margin:1rem}`
          const { html } = await inlineCssArtifact(
            '<p class=x>ok</p>',
            buildCssArtifact({ css: safe }),
          )
          expect(paragraph(html).properties.style).toBe(
            `font-family:"${text.replace(/\r\n?/g, '\n')}";margin:16px`,
          )
        }
      }
    }
  })

  test('quoted CSS values keep both declaration boundaries and the following policy decision', () => {
    let checked = 0
    let counterexamples = 0
    for (const events of traces(delimiters, 3)) {
      const prefix = `content:"${events.join('')}"`
      for (const allowed of [true, false]) {
        const suffix = allowed ? 'color:red' : 'filter:blur(1px)'
        const style = `${prefix};${suffix}`
        const expected = [prefix.length, style.length]
        expect(cssBoundaries(`${style}}`, true)).toEqual(expected)
        if (cssBoundaries(`${style}}`, false).length !== 2) counterexamples++
        for (const declarationList of [true, false]) {
          const css = declarationList ? style : `.item{${style}}`
          const offset = declarationList ? 0 : '.item{'.length
          const declarations = collectCssDeclarations(css, { declarationList })
          const ends = declarations.map(({ valueEnd }) => valueEnd - offset)
          expect(ends, css).toEqual(expected)
          const html = declarationList
            ? `<p style='${css}'>x</p>`
            : `<head><style>${css}</style></head>`
          if (allowed) {
            expect(() => validateHtml(html), css).not.toThrow()
          } else {
            expect(() => validateHtml(html), css).toThrow(
              "The CSS property 'filter' isn't supported",
            )
          }
        }
        checked++
      }
    }
    expect(checked).toBe(518)
    expect(counterexamples).toBeGreaterThan(0)
  })

  test('the first attribute wins and only a matching class adds a style', async () => {
    let checked = 0
    let counterexamples = 0
    for (const events of traces(attributes, 3)) {
      const source = `<p ${events.join(' ')}>body</p>`
      const expected = paragraph(source)
      const classes = expected.properties.className
      if (Array.isArray(classes) && classes.includes('item')) {
        expected.properties.style = 'font-family:"A &amp; B"'
      }
      expect(paragraph(attributeModel(events, true))).toEqual(expected)
      if (paragraph(attributeModel(events, false)).properties.title !== expected.properties.title) {
        counterexamples++
      }
      const { html } = await inlineCssArtifact(source, artifact)
      expect(paragraph(html), source).toEqual(expected)
      checked++
    }
    expect(checked).toBe(820)
    expect(counterexamples).toBeGreaterThan(0)
  })

  test('existing style references have the same value after each rewrite', async () => {
    const alphabet = ['&#128;', '&#65B', '&#x41;', '&amp;', '&quot;', '&copy', 'x']
    const padding = buildCssArtifact({ css: '.item{padding:1px}' })
    let checked = 0
    let counterexamples = 0
    for (const events of traces(alphabet, 2)) {
      const value = events.join('')
      const source = `<p class=item style="font-family:'${value}'">body</p>`
      const expected = paragraph(source)
      expected.properties.style = `padding:1px;${expected.properties.style}`
      if (expected.properties.style !== `padding:1px;font-family:'${value}'`) counterexamples++
      const first = await inlineCssArtifact(source, padding)
      const second = await inlineCssArtifact(first.html, padding)
      expect(paragraph(first.html), source).toEqual(expected)
      expect(paragraph(second.html), source).toEqual(expected)
      checked++
    }
    expect(checked).toBe(57)
    expect(counterexamples).toBeGreaterThan(0)
  })

  test('color expansion preserves quoted text after inlining and re-encoding', async () => {
    const colors = buildCssArtifact({ css: '.item{color:#abc}' })
    let checked = 0
    let counterexamples = 0
    for (const events of traces(['Font ', '#123', '#def', '&amp;', ';'], 2)) {
      for (const quote of ['&quot;', '&#34;', '&#x27;']) {
        const font = `${quote}${events.join('')}${quote}`
        const source = `<p class=item style="font-family:${font}">body</p>`
        const expected = paragraph(source)
        expected.properties.style = `color:#aabbcc;${expected.properties.style}`
        const { html } = await inlineCssArtifact(source, colors)
        const expanded = ensureSixHex(html)
        expect(paragraph(expanded), source).toEqual(expected)
        expect(ensureSixHex(expanded)).toBe(expanded)
        if (html.includes('#123') || html.includes('#def')) {
          const mutant = html.replaceAll('#123', '#112233').replaceAll('#def', '#ddeeff')
          if (paragraph(mutant).properties.style !== paragraph(html).properties.style) {
            counterexamples++
          }
        }
        checked++
      }
    }
    expect(checked).toBe(93)
    expect(counterexamples).toBeGreaterThan(0)
  })

  test('CSS escape terminators have identical declaration and policy semantics', () => {
    let checked = 0
    let counterexamples = 0
    for (const separator of [' ', '\t', '\n', '\r', '\f', '\r\n']) {
      for (const property of ['filter', 'color']) {
        for (let index = 0; index < property.length; index++) {
          for (const width of [2, 6]) {
            const hex = property.charCodeAt(index).toString(16).padStart(width, '0')
            const name = `${property.slice(0, index)}\\${hex}${separator}${property.slice(index + 1)}`
            const value = property === 'color' ? 'red' : 'blur(1px)'
            const css = `${name}:${value}`
            const declarations = collectCssDeclarations(css, { declarationList: true })
            expect(
              declarations.map((entry) => entry.value),
              css,
            ).toEqual([value])
            const singleUnit = name.replace(/\\[a-f\d]{1,6}\s/i, property.charAt(index))
            if (singleUnit !== property) counterexamples++
            for (const html of [
              `<p style="${css}">x</p>`,
              `<head><style>p{${css}}</style></head>`,
            ]) {
              if (property === 'color') {
                expect(() => validateHtml(html), css).not.toThrow()
              } else {
                expect(() => validateHtml(html), css).toThrow(
                  "The CSS property 'filter' isn't supported",
                )
              }
            }
            checked++
          }
        }
      }
    }
    expect(checked).toBe(132)
    expect(counterexamples).toBe(22)
  })

  test('nested and direct rules select priority per physical side after LTR expansion', () => {
    const alphabet = ['padding-left', 'padding-inline', 'padding-left!', 'padding-inline!']
    let checked = 0
    let counterexamples = 0
    for (const events of traces(alphabet, 3)) {
      if (!events.length) continue
      const entries = events.map((event, index) => ({
        key: event.replace('!', ''),
        value: `${index + 1}px`,
        important: event.endsWith('!'),
      }))
      const css = entries
        .map(({ key, value, important }) => `${key}:${value}${important ? '!important' : ''}`)
        .join(';')
      const artifact = buildCssArtifact({ css: `.x{${css};@media (min-width:600px){${css}}}` })
      for (const side of ['left', 'right']) {
        const property = `padding-${side}`
        const candidates = entries.filter(({ key }) => key === property || key === 'padding-inline')
        const winner =
          [...candidates].reverse().find((entry) => entry.important) ?? candidates.at(-1)
        if (!winner) continue
        if (winner !== candidates.at(-1)) counterexamples++
        expect(artifact.inlineStylesByClass.x?.[property], css).toBe(
          winner.value + (winner.important ? ' !important' : ''),
        )
        expect(artifact.headCssByClass.x, css).toContain(`${property}:${winner.value} !important`)
      }
      checked++
    }
    expect(checked).toBe(84)
    expect(counterexamples).toBeGreaterThan(0)
  })

  test('winning shorthand and longhand declarations keep their relative order', async () => {
    const alphabet = ['margin', 'margin-left', 'margin-right']
    const base = buildCssArtifact({ css: '.x{color:red}' })
    let checked = 0
    let counterexamples = 0
    for (const names of traces(alphabet, 3)) {
      const declarations = names.map((name, i) => `${name}:${i + 1}px`)
      const style = declarations.join(';')
      const winners = declarations.filter((_, i) => names.lastIndexOf(names[i] ?? '') === i)
      const expected = ['color:red', ...winners].join(';')
      const source = `<p class=x style="${style}">body</p>`
      const inline = await inlineCssArtifact(source, base)
      expect(paragraph(inline.html).properties.style, style).toBe(expected)
      const sheet = buildCssArtifact({ css: `.x{color:red;${style}}` })
      const generated = await inlineCssArtifact('<p class=x>body</p>', sheet)
      expect(paragraph(generated.html).properties.style, style).toBe(expected)
      const firstOrder = [...new Set(names)].map((key) => declarations[names.lastIndexOf(key)])
      if (firstOrder.join(';') !== winners.join(';')) counterexamples++
      checked++
    }
    expect(checked).toBe(40)
    expect(counterexamples).toBe(6)
  })

  test('only HTML whitespace separates unquoted attributes during color expansion', () => {
    const separators = [' ', '\t', '\r', '\n', '\f', '\u00a0', '\v', '\u2003', '\ufeff']
    let counterexamples = 0
    for (const separator of separators) {
      const source = `<p title=a${separator}style=color:#abc>ok</p>`
      const before = paragraph(source).properties
      const expected = before.style ? { ...before, style: 'color:#aabbcc' } : before
      expect(paragraph(ensureSixHex(source)).properties).toEqual(expected)
      if (!before.style && /\s/.test(separator)) counterexamples++
    }
    expect(counterexamples).toBe(4)
  })

  test('pseudo and media selectors target the final HTML class in either source order', async () => {
    for (const selector of [String.raw`.sm\3a item`, String.raw`.sm\:item`]) {
      const pseudo = `${selector}:hover{color:red}`
      for (const media of [
        `@media print{${selector}{color:blue}}`,
        `${selector}{@media print{color:blue}}`,
      ]) {
        for (const css of [pseudo + media, media + pseudo]) {
          const { html, headCss } = await inlineCssArtifact(
            '<p class="sm:item">ok</p>',
            buildCssArtifact({ css }),
          )
          expect(paragraph(html).properties.className).toEqual(['sm-item'])
          expect(headCss).toContain('.sm-item:hover{color:red !important}')
          expect(headCss).toContain('@media print{.sm-item{color:blue !important}}')
          expect(headCss).not.toContain(String.raw`.sm\:item`)
        }
      }
    }
  })

  test('terminal escaped whitespace belongs to the variable name', async () => {
    for (const space of [' ', '\t']) {
      const hex = space.charCodeAt(0).toString(16)
      const names = [`--tone\\${space}`, `--tone\\${hex}`, `--tone\\${hex.padStart(6, '0')}  `]
      for (const first of names) {
        for (const ref of names) {
          for (const priority of ['', '!important']) {
            const css = `.a:hover{${first}:red${priority}}.a:hover{--tone:blue;--tone\\${hex}:green;color:var(${ref})}`
            const { headCss } = await inlineCssArtifact(
              '<p class=a>ok</p>',
              buildCssArtifact({ css }),
            )
            expect(headCss, css).toContain(`color:${priority ? 'red' : 'green'} !important`)
          }
        }
      }
    }
  })

  test('escaped custom property names share a case-sensitive cascade key', async () => {
    const names = ['--tone', '--t\\6f ne', '--t\\00006Fne', '\\2d -tone', '--to\\ne']
    for (const first of names) {
      for (const ref of names) {
        for (const priority of ['', '!important']) {
          const winner = priority ? 'red' : 'green'
          const rules = (selector: string) =>
            `${selector}{${first}:red${priority}}${selector}{--tone:green;--Tone:blue;color:var(${ref})}`
          const { html, headCss } = await inlineCssArtifact(
            '<p class=a>ok</p>',
            buildCssArtifact({ css: rules('.a') + rules('.a:hover') }),
          )
          expect(paragraph(html).properties.style).toContain(`color:${winner}`)
          expect(headCss).toContain(`color:${winner} !important`)
          const hover = await inlineCssArtifact(
            '<p class=a>ok</p>',
            buildCssArtifact({ css: rules('.a:hover') }),
          )
          expect(hover.headCss).toContain(`color:${winner} !important`)
        }
      }
    }
  })

  test('head variables cascade across rules and media in source order', async () => {
    for (const first of ['', '!important']) {
      for (const last of ['', '!important']) {
        const winner = first && !last ? 'red' : 'green'
        const a = `--tone:red${first};`
        const b = `--tone:green${last};`
        const use = 'color:var(--tone)'
        for (const css of [
          `.a:hover{${a}}.a:hover{${b}${use}}`,
          `.a:hover{${a}${use}}.a:hover{${b}}`,
          `.a:hover{@media print{${a}${use}}${b}}`,
          `@media print{.a:hover{${a}${use}}}.a:hover{${b}}`,
          `.a:hover{${a}}@media print{.a:hover{${b}${use}}}`,
        ]) {
          const { headCss } = await inlineCssArtifact(
            '<p class=a>ok</p>',
            buildCssArtifact({ css }),
          )
          expect(headCss, css).toContain(`color:${winner} !important`)
        }
      }
    }
  })

  test('root and nested variable priority survive inline and head rendering', async () => {
    for (const first of ['', '!important']) {
      for (const last of ['', '!important']) {
        const winner = first && !last ? 'red' : 'green'
        const a = `--tone:red${first};`
        const b = `--tone:green${last};`
        const use = 'color:var(--tone)'
        for (const root of [`:root{${a}${b}}`, `:root{${a}}:root{${b}}`]) {
          const css = `${root}.a{${use}}.a:hover{${use}}`
          const { html, headCss } = await inlineCssArtifact(
            '<p class=a>ok</p>',
            buildCssArtifact({ css }),
          )
          expect(paragraph(html).properties.style).toBe(`color:${winner}`)
          expect(headCss).toBe(`.a:hover{color:${winner} !important}`)
        }
        const css = `.a:hover{${a}@media print{${b}${use}}}`
        const { headCss } = await inlineCssArtifact('<p class=a>ok</p>', buildCssArtifact({ css }))
        expect(headCss).toContain(`color:${winner} !important`)
      }
    }
  })

  test('split declarations use the winning variable from the whole rule', async () => {
    for (const first of ['', '!important']) {
      for (const last of ['', '!important']) {
        const winner = first && !last ? 'red' : 'green'
        for (const before of [true, false]) {
          const use = 'color:var(--tone);'
          const css = `.a:hover{--tone:red${first};${before ? use : ''}@media print{margin:0}--tone:green${last};${before ? '' : use}}`
          const { headCss } = await inlineCssArtifact(
            '<p class=a>ok</p>',
            buildCssArtifact({ css }),
          )
          expect(headCss, css).toContain(`color:${winner} !important`)
          expect(headCss).toContain('@media print{.a:hover{margin:0 !important}}')
        }
      }
    }
  })

  test('nested media preserves outer conditions and the enclosing variable scope', async () => {
    for (const outer of ['screen', 'print', 'screen,print']) {
      for (const inner of ['(min-width:600px)', '(orientation:portrait)']) {
        for (const first of [true, false]) {
          const set = '--tone:red;'
          const use = 'color:var(--tone,blue);'
          const nested = `@media ${inner}{margin:0;color:var(--tone,blue)}`
          const body = first ? set + nested + use : use + nested + set
          const css = `.a:hover{${body}}@media ${outer}{@media ${inner}{.a{color:red}}}`
          const { headCss } = await inlineCssArtifact(
            '<p class=a>ok</p>',
            buildCssArtifact({ css }),
          )
          expect(headCss).toContain('.a:hover{color:red !important}')
          expect(headCss).toContain(
            `@media ${inner}{.a:hover{margin:0 !important;color:red !important}}`,
          )
          expect(headCss).toContain(`@media ${outer}{@media ${inner}{.a{color:red !important}}}`)
          expect(headCss).not.toContain('blue')
        }
      }
    }
  })

  test('nested head rules preserve source order within each priority', async () => {
    for (const first of [true, false]) {
      for (const red of ['', '!important']) {
        for (const blue of ['', '!important']) {
          const direct = `color:red${red};`
          const nested = `@media print{color:blue${blue}}`
          const css = `.a:hover{${first ? direct + nested : nested + direct}}`
          const { headCss } = await inlineCssArtifact(
            '<p class=a>ok</p>',
            buildCssArtifact({ css }),
          )
          expect(headCss).toContain('.a:hover{color:red !important}')
          const redFirst = red === blue ? first : !red
          expect(headCss.indexOf('red') < headCss.indexOf('blue')).toBe(redFirst)
          expect(headCss).toContain('@media print{.a:hover{color:blue !important}}')
        }
      }
    }
  })

  test('head priority and inline variable resolution are independent of class order', async () => {
    for (const names of ['a b', 'b a']) {
      for (const important of ['', '!important']) {
        for (const value of ['red', 'green']) {
          const css = `.a{--a:var(--b);color:var(--a,blue)}.b{--b:${value}}@media print{.a{color:red${important}}.b{color:blue}}`
          const { html, headCss } = await inlineCssArtifact(
            `<p class="${names}">ok</p>`,
            buildCssArtifact({ css }),
          )
          expect(paragraph(html).properties.style).toContain(`color:${value}`)
          expect(headCss.indexOf('red') > headCss.indexOf('blue')).toBe(Boolean(important))
        }
      }
    }
  })

  test('head cascade follows rule order and distinct classes never share a renamed token', async () => {
    for (const order of ['a b', 'b a']) {
      for (const names of ['ab', 'ba', 'aba', 'bab']) {
        const rules = names.split('').map((name, i) => `.${name}{width:${i}px}`)
        const sheet = buildCssArtifact({ css: `@media print{${rules.join('')}}` })
        const { headCss } = await inlineCssArtifact(`<p class="${order}">ok</p>`, sheet)
        expect(headCss).toBe(
          names
            .split('')
            .map((name, i) => `@media print{.${name}{width:${i}px !important}}`)
            .join(''),
        )
      }
    }
    for (const extra of ['', '.sm-item{color:blue}']) {
      const sheet = buildCssArtifact({ css: String.raw`.sm\3a item:hover{color:red}` + extra })
      const { html, headCss } = await inlineCssArtifact('<p class="sm:item sm-item">ok</p>', sheet)
      expect(paragraph(html).properties.className).toEqual(['sm:item', 'sm-item'])
      expect(headCss).toBe(String.raw`.sm\:item:hover{color:red !important}`)
    }
  })

  test('variable function spelling does not change fallback cycles', async () => {
    const functions = ['var', 'VAR', 'VaR', 'v\\61 r', '\\76 ar', 'va\\000052']
    for (const outer of functions) {
      for (const inner of functions) {
        for (const edge of ['--x', '--ok']) {
          const expected = edge === '--x' ? 'red' : 'blue'
          const css = `.a{--ok:blue;--x:${outer}(--ok,${inner}(${edge}/**/))}.b{color:${outer}(--x,red)}`
          const { html } = await inlineCssArtifact(
            '<p class="a b">ok</p>',
            buildCssArtifact({ css }),
          )
          expect(paragraph(html).properties.style, css).toContain(`color:${expected}`)
        }
      }
    }
  })

  test('unused fallback edges participate in cycle detection', async () => {
    for (const fallback of ['--a', '--b', '--c']) {
      for (const target of ['--a', '--b', '--c']) {
        const cycle = fallback === '--a' || (fallback === '--c' && target === '--a')
        const expected = cycle ? 'blue' : 'red'
        for (const left of ['', '/**/']) {
          for (const right of ['', '/**/', ' /*,()*/ ']) {
            const vars = {
              '--a': `var(--b,var(${left}${fallback}${right}))`,
              '--b': 'red',
              '--c': `var(${target})`,
            }
            expect(resolveCssVariables('var(--a,blue)', vars)).toBe(expected)
            const body = Object.entries(vars)
              .map(([key, value]) => `${key}:${value}`)
              .join(';')
            const sheet = buildCssArtifact({ css: `.x{${body};color:var(--a,blue)}` })
            const { html } = await inlineCssArtifact('<p class=x>ok</p>', sheet)
            expect(paragraph(html).properties.style).toBe(`${body};color:${expected}`)
            const inline = await inlineCssArtifact(
              '<p class=x style="color:var(--a,blue)">ok</p>',
              sheet,
            )
            expect(paragraph(inline.html).properties.style).toBe(`${body};color:var(--a,blue)`)
          }
        }
      }
    }
  })

  test('variable chains terminate at a literal or fall back on a repeated node', () => {
    const keys = ['--a', '--b', '--c']
    let checked = 0
    let cycles = 0
    for (const edges of traces([...keys, 'red'], keys.length)) {
      if (edges.length !== keys.length) continue
      const vars = Object.fromEntries(
        keys.map((key, i) => [key, edges[i] === 'red' ? 'red' : `var(${edges[i]})`]),
      )
      for (const key of keys) {
        let node = key
        for (let i = 0; i < keys.length; i++) node = edges[keys.indexOf(node)] ?? 'red'
        const expected = node === 'red' ? 'red' : 'blue'
        expect(resolveCssVariables(`var(${key},blue)`, vars)).toBe(expected)
        if (expected === 'blue') cycles++
        checked++
      }
    }
    expect(checked).toBe(192)
    expect(cycles).toBeGreaterThan(0)
  })

  test('head selectors escape leading digits after decoding class names', async () => {
    let checked = 0
    for (const prefix of ['', '-']) {
      for (const digit of '0123456789') {
        const name = `${prefix}${digit}23`
        const selector = `.${prefix}\\3${digit} 23`
        const css = `${selector}:hover{color:red}@media print{${selector}{color:blue}}`
        const { headCss } = await inlineCssArtifact(
          `<p class="${name}">ok</p>`,
          buildCssArtifact({ css }),
        )
        expect(headCss).toContain(`${selector}:hover{color:red !important}`)
        expect(headCss).toContain(`@media print{${selector}{color:blue !important}}`)
        expect(headCss).not.toContain(`.${name}`)
        checked++
      }
    }
    expect(checked).toBe(20)
  })

  test('hex escapes select the decoded class rather than the escape digits', async () => {
    let checked = 0
    for (const name of ['item', '123', 'a:b', 'étoile']) {
      for (const width of [2, 6]) {
        for (const separator of [' ', '\t', '\r\n']) {
          const hex = name.charCodeAt(0).toString(16).padStart(width, '0')
          const tail = name.slice(1).replace(':', '\\:')
          const selector = `.\\${hex}${separator}${tail}`
          const sheet = buildCssArtifact({ css: `${selector}{color:red}` })
          for (const token of [name, hex + name.slice(1)]) {
            const { html } = await inlineCssArtifact(`<p class="${token}">ok</p>`, sheet)
            expect(paragraph(html).properties.style, selector).toBe(
              token === name ? 'color:red' : undefined,
            )
            checked++
          }
        }
      }
    }
    const sheet = buildCssArtifact({ css: String.raw`.\69tem{color:red}` })
    expect(sheet.classes).toEqual(['item'])
    expect(checked).toBe(48)
  })

  test('rem conversion respects identifier boundaries', async () => {
    const names = ['Brand1rem', 'Brand-1rem', 'é1rem', 'a11rem', '_1rem', 'Brand1rem-X']
    for (const escape of ['\\64 ', '\\000064 ', '\\64\t', '\\ ', '\\!', '\\64\r\n']) {
      for (const suffix of ['1rem', '-1rem', '1rem-X']) names.push(`Bran${escape}${suffix}`)
    }
    for (const name of names) {
      const sheet = buildCssArtifact({ css: `.x{font-family:${name};margin:1rem}` })
      const { html } = await inlineCssArtifact('<p class=x>ok</p>', sheet)
      const parsedName = name.replaceAll('\r\n', '\n')
      expect(paragraph(html).properties.style).toBe(`font-family:${parsedName};margin:16px`)
      expect(name.replace('1rem', '16px')).not.toBe(name)
    }
  })

  test('class matching preserves non-ASCII whitespace in selectors and HTML', async () => {
    const suffixes = ['', '\u00a0', '\u2003', '\ufeff']
    let counterexamples = 0
    for (const suffix of suffixes) {
      const name = `item${suffix}`
      const sheet = buildCssArtifact({ css: `.${name} {color:red}`, classes: [name] })
      expect(sheet.classes).toEqual([name])
      for (const other of suffixes) {
        const source = `<p class="item${other}">ok</p>`
        const { html } = await inlineCssArtifact(source, sheet)
        expect(paragraph(html).properties.style).toBe(other === suffix ? 'color:red' : undefined)
        if (name.trim() === `item${other}` && other !== suffix) counterexamples++
      }
    }
    expect(counterexamples).toBe(3)
  })

  test('CSS normalization changes units outside but not inside strings or URLs', async () => {
    let checked = 0
    let counterexamples = 0
    for (const parts of traces(['1rem', '  ', 'A', 'var(--label)'], 2)) {
      const text = parts.join('')
      const url = `https://example.org/${text.replaceAll(' ', '%20')}.png`
      for (const fn of ['url', 'URL', '\\75 rl', 'u\\72 l', 'ur\\00006C', '\\uRL']) {
        for (const quote of ['"', "'", '']) {
          const path = quote ? url : url.replaceAll('(', '%28').replaceAll(')', '%29')
          const css = `:root{--label:red}.x{font-family:"A${text}B";background:${fn}(${quote}${path}${quote}) 1rem}`
          const { html } = await inlineCssArtifact('<p class=x>ok</p>', buildCssArtifact({ css }))
          const style = paragraph(html).properties.style
          expect(style, css).toContain(`font-family:"A${text}B"`)
          expect(style, css).toContain(path)
          expect(style, css).toMatch(/\) ?16px$/)
        }
      }
      if (text.replaceAll('1rem', '16px').replaceAll('  ', ' ') !== text) counterexamples++
      checked++
    }
    expect(checked).toBe(21)
    expect(counterexamples).toBe(14)
  })

  test('mixed case shorthand winners retain their final position in JSX styles', () => {
    let checked = 0
    let counterexamples = 0
    for (const names of traces(['margin', 'MARGIN', 'margin-left', 'MARGIN-LEFT'], 3)) {
      const source = names.map((key, i) => `${key}:${i}px`).join(';')
      const keys = names.map((key) => (key.includes('-') ? 'marginLeft' : 'margin'))
      const winners = keys.filter((key, i) => keys.lastIndexOf(key) === i)
      expect(Object.keys(styleObjectFromUnknown(source) ?? {})).toEqual(winners)
      if ([...new Set(keys)].join() !== winners.join()) counterexamples++
      checked++
    }
    expect(checked).toBe(85)
    expect(counterexamples).toBe(16)
  })

  test('CSS whitespace alone separates a property name from surrounding trivia', () => {
    const spaces = [' ', '\t', '\r', '\n', '\f']
    const others = ['\u00a0', '\u2003', '\ufeff', '\v']
    for (const char of [...spaces, ...others]) {
      for (const name of [`${char}color`, `color${char}`]) {
        const css = `color:red;${name}:blue`
        const expected = spaces.includes(char) ? 'blue' : 'red'
        expect(styleObjectFromUnknown(css)?.color).toBe(expected)
        expect(buildCssArtifact({ css: `.x{${css}}` }).inlineStylesByClass.x?.color).toBe(expected)
      }
    }
    expect(others.every((char) => char.trim() === '')).toBe(true)
  })

  test('ordinary CSS properties ignore ASCII case while custom properties preserve it', () => {
    let counterexamples = 0
    for (const chars of traces(['lower', 'upper'], 5)) {
      if (chars.length !== 5) continue
      const name = chars.map((c, i) => (c === 'upper' ? 'COLOR' : 'color').charAt(i)).join('')
      const style = `color:red!important;${name}:blue;--color:red!important;--${name}:blue`
      const expected = { color: 'red!important', '--color': 'red!important' }
      if (name !== 'color') counterexamples++
      expect(styleObjectFromUnknown(style)).toEqual(
        name === 'color' ? expected : { ...expected, [`--${name}`]: 'blue' },
      )
    }
    expect(counterexamples).toBe(31)
  })

  test('inherited names are ordinary inline keys', async () => {
    const red = buildCssArtifact({ css: '.x{color:red!important}' })
    const keys = Object.getOwnPropertyNames(Object.prototype)
    for (const key of keys) {
      const source = `<p class=x style="${key}:blue">body</p>`
      const { html } = await inlineCssArtifact(source, red)
      expect(paragraph(html).properties.style).toBe(`color:red !important;${key}:blue`)
    }
    expect(keys).toContain('constructor')
    expect(keys).toContain('__proto__')
    expect(keys.some((key) => key in {} && !Object.hasOwn({}, key))).toBe(true)
  })

  test('escaped important keywords keep the same priority as literal keywords', async () => {
    const red = buildCssArtifact({ css: '.x{color:red!important}' })
    const keyword = 'important'
    let checked = 0
    for (let index = 0; index < keyword.length; index++) {
      const hex = keyword.charCodeAt(index).toString(16)
      for (const terminator of ['', ' ', '\r\n']) {
        const suffix = keyword.slice(index + 1)
        const digits = !terminator && /^[a-f]/.test(suffix) ? hex.padStart(6, '0') : hex
        const priority = `!${keyword.slice(0, index)}\\${digits}${terminator}${suffix}`
        const source = `<p class=x style="color:blue${priority}">body</p>`
        const { html } = await inlineCssArtifact(source, red)
        const normalized = priority.trimEnd().replace('\r\n', '\n')
        expect(paragraph(html).properties.style).toBe(`color:blue${normalized}`)
        expect(/^!important$/i.test(priority)).toBe(false)
        checked++
      }
    }
    expect(checked).toBe(27)
  })

  test('comments separate property tokens but are trivia around important', async () => {
    const margin = buildCssArtifact({ css: '.x{margin:0}' })
    const red = buildCssArtifact({ css: '.x{color:red!important}' })
    let checked = 0
    let counterexamples = 0
    for (const comment of ['/**/', '/* note */', '/*;*/']) {
      for (let index = 1; index < 'color'.length; index++) {
        const key = 'color'.slice(0, index) + comment + 'color'.slice(index)
        const source = `<p class=x style="color:blue;${key}:red">body</p>`
        const { html } = await inlineCssArtifact(source, margin)
        expect(paragraph(html).properties.style).toBe('margin:0;color:blue')
        if (key.replace(comment, '') === 'color') counterexamples++
        checked++
      }
      const priorities = [`!important${comment}`, `!${comment}important`, `! important ${comment}`]
      for (const priority of priorities) {
        const style = `color:blue${priority}`
        const source = `<p class=x style="${style}">body</p>`
        const { html } = await inlineCssArtifact(source, red)
        expect(paragraph(html).properties.style).toBe(style)
        if (!/!\s*important$/i.test(style)) counterexamples++
        checked++
      }
    }
    expect(checked).toBe(21)
    expect(counterexamples).toBe(21)
  })

  test('comment contents never become declarations during style merging', async () => {
    const margin = buildCssArtifact({ css: '.x{margin:0}' })
    let checked = 0
    let counterexamples = 0
    for (const events of traces([';', 'color:red', '"', '(', '}'], 3)) {
      const comment = `/*${events.join('')}*/`
      const style = `color:blue${comment};padding:1px`
      const source = `<p class=x style='${style}'>body</p>`
      const expected = `margin:0;${style}`
      const { html } = await inlineCssArtifact(source, margin)
      expect(paragraph(html).properties.style, source).toBe(expected)
      const repeated = await inlineCssArtifact(html, margin)
      expect(paragraph(repeated.html).properties.style, source).toBe(expected)
      if (style.split(';').includes('color:red')) counterexamples++
      checked++
    }
    expect(checked).toBe(156)
    expect(counterexamples).toBe(1)
  })

  test('quoted URL policy depends on the string, not trailing trivia', () => {
    let checked = 0
    let counterexamples = 0
    for (const quote of ['"', "'"]) {
      for (const trivia of traces([' ', '/**/', '/* note */', '\r\n'], 2)) {
        for (const scheme of ['file', 'data', 'https']) {
          const url = `${quote}${scheme}:example${quote}${trivia.join('')}`
          const css = `background:url(${url})`
          const withoutTriviaSupport = url.trim().endsWith(quote) ? scheme : undefined
          if (withoutTriviaSupport !== scheme && scheme !== 'https') counterexamples++
          for (const html of [
            `<p style="${css.replaceAll('"', '&quot;')}">x</p>`,
            `<head><style>p{${css}}</style></head>`,
          ]) {
            if (scheme === 'file') {
              expect(() => validateHtml(html), html).toThrow("unsafe 'file:' URL scheme")
            } else {
              const warnings = validateHtml(html)
              expect(
                warnings.some((warning) => warning.includes('data URL')),
                html,
              ).toBe(scheme === 'data')
            }
          }
          checked++
        }
      }
    }
    expect(checked).toBe(126)
    expect(counterexamples).toBe(56)
  })

  test('unquoted URL data ends before the next declaration', () => {
    let checked = 0
    let counterexamples = 0
    for (const space of ['', ' ', '\t', '\n', '\r', '\f']) {
      for (const path of ['/*hero.png', '/hero.png', 'icons/*hero.png', 'icon.svg#abc']) {
        const url = `url(${space}${path})`
        for (const allowed of [true, false]) {
          const next = allowed ? 'padding:1px' : 'filter:blur(1px)'
          const css = `background-image:${url};${next};color:#abc`
          const expected = [url, allowed ? '1px' : 'blur(1px)', '#abc']
          const declarations = collectCssDeclarations(css, { declarationList: true })
          expect(declarations.map(({ value }) => value)).toEqual(expected)
          if (css.split('/*')[0]?.includes('color:') === false) counterexamples++
          for (const html of [`<p style="${css}">x</p>`, `<head><style>p{${css}}</style></head>`]) {
            if (allowed) {
              expect(() => validateHtml(html), html).not.toThrow()
            } else {
              expect(() => validateHtml(html), html).toThrow(
                "The CSS property 'filter' isn't supported",
              )
            }
            expect(ensureSixHex(html)).toBe(html.replace('color:#abc', 'color:#aabbcc'))
          }
          checked++
        }
      }
    }
    expect(checked).toBe(48)
    expect(counterexamples).toBe(24)
  })

  test('escaped identifiers and URL fragments survive color expansion', async () => {
    let checked = 0
    let counterexamples = 0
    for (const u of ['u', '\\75 ', '\\U']) {
      for (const r of ['r', '\\72', '\\000072 ', '\\R']) {
        for (const l of ['l', '\\6c', '\\L']) {
          const url = `${u}${r}${l}(https://example.com/icon.svg#abc)`
          const literal = `font-family:Font\\#123;background-image:${url}`
          const style = `${literal};color:#abc`
          const sheet = `<style>.item{${style}}</style>`
          expect(ensureSixHex(sheet)).toBe(`<style>.item{${literal};color:#aabbcc}</style>`)
          const source = `<p class=item style="${style}">body</p>`
          const padding = buildCssArtifact({ css: '.item{padding:1px}' })
          const { html } = await inlineCssArtifact(source, padding)
          const output = ensureSixHex(html)
          expect(paragraph(output).properties.style).toBe(`padding:1px;${literal};color:#aabbcc`)
          expect(() => validateHtml(output)).not.toThrow()
          if (style.replaceAll('#abc', '#aabbcc') !== `${literal};color:#aabbcc`) counterexamples++
          checked++
        }
      }
    }
    expect(checked).toBe(36)
    expect(counterexamples).toBe(36)
  })

  test('style text cannot close the generated element before its sentinel', () => {
    let checked = 0
    const counterexamples = new Set<string>()
    const alphabet = ['<', '/', 'style', 'STYLE', '>', 'x']
    const isContained = (html: string, value: string) => {
      const nodes = parse(`${html}<p>after</p>`)
      const [style, after] = nodes
      if (nodes.length !== 2 || style?.type !== 'element' || style.tagName !== 'style') return false
      if (after?.type !== 'element' || after.tagName !== 'p') return false
      const [text] = style.children
      return style.children.length === 1 && text?.type === 'text' && text.value === value
    }
    for (const events of traces(alphabet, 4)) {
      const css = `p{content:"${events.join('')}"}`
      const expected = css.replace(/<(?=\/style)/gi, '<\\')
      expect(isContained(`<style>${expected}</style>`, expected)).toBe(true)
      if (!isContained(`<style>${css}</style>`, css)) counterexamples.add(events.join(''))
      expect(isContained(wrapGeneratedHeadCss(css), expected), css).toBe(true)
      checked++
    }
    expect(checked).toBe(1555)
    expect(counterexamples).toEqual(new Set(['</style>', '</STYLE>', '</style/', '</STYLE/']))
  })

  test('character references in Markdown remain one text node after serialization', () => {
    let checked = 0
    let counterexamples = 0
    for (const events of traces(entities, 3)) {
      const input = `pre${events.map(([entity]) => entity).join('')}post`
      const expected = `pre${events.map(([, decoded]) => decoded).join('')}post`
      expect(literalText(markdownModel(events, true))).toBe(expected)
      if (literalText(markdownModel(events, false)) !== expected) counterexamples++
      for (const options of [{}, { markdownStyleMode: 'tailwind' }] as const) {
        expect(literalText(renderMarkdownHtml(input, options)), input).toBe(expected)
      }
      checked++
    }
    expect(checked).toBe(85)
    expect(counterexamples).toBeGreaterThan(0)
  })
})
