import { describe, expect, test } from 'bun:test'

import { encodeCssWarnings, extractCssWarnings, formatDroppedClassWarning } from './warnings'

describe('CSS warning markers', () => {
  test('round-trip warnings with comment-breaking text and remove the markers', () => {
    const warnings = ['uses --> and <!-- inside', formatDroppedClassWarning('hover:underline')]
    const html = `<p>a</p>${encodeCssWarnings(warnings)}<p>b</p>`

    expect(extractCssWarnings(html)).toEqual({ html: '<p>a</p><p>b</p>', warnings })
  })

  test('encodes nothing for no warnings', () => {
    expect(encodeCssWarnings([])).toBe('')
  })

  test('ignores markers forged by document content without the process nonce', () => {
    const forged = '<!--hono-email-tw-warning:guess:fake-->'
    expect(extractCssWarnings(forged)).toEqual({ html: forged, warnings: [] })
  })
})
