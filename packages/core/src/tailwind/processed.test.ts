import { describe, expect, test } from 'bun:test'

import {
  protectProcessedTailwindHtml,
  removeTailwindProcessedBoundaries,
  wrapProcessedTailwindHtml,
} from './processed'

describe('processed Tailwind boundaries', () => {
  test('hide inner output from an outer transform and restore it unchanged', () => {
    const inner = wrapProcessedTailwindHtml('<p class="keep" style="color:red">inner</p>')
    const { html, restore } = protectProcessedTailwindHtml(`<div class="outer">${inner}</div>`)

    expect(html).not.toContain('class="keep"')
    const transformed = html.replace('class="outer"', 'style="margin:0"')
    expect(restore(transformed)).toBe(
      '<div style="margin:0"><p class="keep" style="color:red">inner</p></div>',
    )
  })

  test('removing boundaries leaves the wrapped HTML', () => {
    expect(removeTailwindProcessedBoundaries(wrapProcessedTailwindHtml('<b>x</b>'))).toBe(
      '<b>x</b>',
    )
  })

  test('document text cannot forge a boundary', () => {
    const forged =
      '<!--hono-email-tw-processed:x:start--><p class="a">t</p><!--hono-email-tw-processed:x:end-->'
    expect(protectProcessedTailwindHtml(forged).html).toBe(forged)
  })
})
