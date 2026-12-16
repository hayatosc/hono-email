import { describe, expect, test } from 'bun:test'

import { collectCssDeclarations } from './csstree'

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
})
