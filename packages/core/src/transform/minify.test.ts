import { describe, expect, test } from 'bun:test'

import { minifyHtml } from './minify'

describe('minifyHtml', () => {
  test('keeps non-ASCII spaces, which HTML does not collapse', () => {
    expect(minifyHtml('<p>10\u00a0€  全角\u3000スペース\n\t end</p>')).toBe(
      '<p>10\u00a0€ 全角\u3000スペース end</p>',
    )
  })

  test('collapses indentation-only whitespace between tags to a single space', () => {
    expect(minifyHtml('<body>\n  <p>Hello</p>\n</body>')).toBe('<body> <p>Hello</p> </body>')
  })

  test('collapses whitespace runs in text to a single space', () => {
    expect(minifyHtml('<p>Hello   world</p>')).toBe('<p>Hello world</p>')
  })

  test('preserves a single space between inline elements', () => {
    expect(minifyHtml('<span>Hello</span>\n<span>world</span>')).toBe(
      '<span>Hello</span> <span>world</span>',
    )
  })

  test('preserves whitespace inside pre', () => {
    expect(minifyHtml('<pre>\n  code\n</pre>')).toBe('<pre>\n  code\n</pre>')
  })

  test('preserves conditional comments verbatim', () => {
    const html = '<!--[if mso]>  <td>  x  </td>  <![endif]-->'
    expect(minifyHtml(html)).toBe(html)
  })

  test('preserves quoted attribute whitespace after a greater-than sign', () => {
    expect(minifyHtml(`<p title="a >  b" data-label='c >  d'>Hello   world</p>`)).toBe(
      `<p title="a >  b" data-label='c >  d'>Hello world</p>`,
    )
  })
})
