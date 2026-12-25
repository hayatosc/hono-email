import { describe, expect, test } from 'bun:test'

import { collectCssDeclarations } from './parser'

describe('collectCssDeclarations', () => {
  test('returns declarations from rules and nested at-rules with exact value offsets', () => {
    const css = 'a{color:red}@media (max-width:600px){p{margin: 0 auto}}'
    const declarations = collectCssDeclarations(css)

    expect(declarations.map(({ property, value }) => [property, value])).toEqual([
      ['color', 'red'],
      ['margin', '0 auto'],
    ])
    for (const { value, valueStart, valueEnd } of declarations) {
      expect(css.slice(valueStart, valueEnd)).toBe(value)
    }
  })

  test('does not report selectors or at-rule preludes as declarations', () => {
    expect(collectCssDeclarations('@media (color:red){} a[style="x:y"]{}')).toEqual([])
  })

  test('keeps delimiters in strings, escapes, functions and custom properties inside values', () => {
    const css = String.raw`/* } */ @supports (color: red) {
      a[title="} ;"]:hover {
        content: "x\"; } !important"; /* color: blue; */
        background: url(data:image/svg+xml;utf8,a[b);
        --tokens:{color:red; size:calc(1px + var(--x))};
        font-family: a\;b;
        color: /* lead */ #abc!important
      }
    }`
    const declarations = collectCssDeclarations(css)
    expect(declarations.map(({ property, value }) => [property, value])).toEqual([
      ['content', String.raw`"x\"; } !important"`],
      ['background', 'url(data:image/svg+xml;utf8,a[b)'],
      ['--tokens', '{color:red; size:calc(1px + var(--x))}'],
      ['font-family', String.raw`a\;b`],
      ['color', '#abc'],
    ])
    for (const { value, valueStart, valueEnd } of declarations) {
      expect(css.slice(valueStart, valueEnd)).toBe(value)
    }
  })

  test('consumes CRLF as one hexadecimal escape terminator', () => {
    const css = '\\66\r\nilter:blur(1px)'
    expect(collectCssDeclarations(css, { declarationList: true })).toEqual([
      { property: '\\66\r\nilter', value: 'blur(1px)', valueStart: 11, valueEnd: css.length },
    ])
  })

  test('keeps comment openers inside unquoted URLs as data', () => {
    const css = 'p{background-image:url(/*hero.png);filter:blur(1px);color:#abc}'
    const declarations = collectCssDeclarations(css)
    expect(declarations.map(({ property, value }) => [property, value])).toEqual([
      ['background-image', 'url(/*hero.png)'],
      ['filter', 'blur(1px)'],
      ['color', '#abc'],
    ])
  })

  test('ends malformed unquoted URLs at their closing parenthesis', () => {
    const css = '.a{background:url(a"b);color:red}'
    expect(collectCssDeclarations(css).map(({ property, value }) => [property, value])).toEqual([
      ['background', 'url(a"b)'],
      ['color', 'red'],
    ])
  })

  test('ignores standalone at-rules and resumes after invalid declarations', () => {
    const css =
      '@import url("a;b.css"); @layer theme; .x{broken; @media (width >= 1px){color:red} padding:1px'
    expect(collectCssDeclarations(css).map(({ property }) => property)).toEqual([
      'color',
      'padding',
    ])
  })

  test('parses style attribute declaration lists without splitting quoted values or comments', () => {
    const css = String.raw`font-family:"a; b"; background:url('https://example.com/a;b.png'); content:"/*;*/"; color:red`
    expect(
      collectCssDeclarations(css, { declarationList: true }).map(({ property, value }) => [
        property,
        value,
      ]),
    ).toEqual([
      ['font-family', '"a; b"'],
      ['background', "url('https://example.com/a;b.png')"],
      ['content', '"/*;*/"'],
      ['color', 'red'],
    ])
  })

  test('continues scanning declarations after stray closing braces in style attributes', () => {
    const css = String.raw`color:red}background:url(javascript:alert(1));padding:1px`
    expect(
      collectCssDeclarations(css, { declarationList: true }).map(({ property }) => property),
    ).toEqual(['color', 'background', 'padding'])
  })
})
