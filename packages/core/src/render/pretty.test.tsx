import { describe, expect, test } from 'bun:test'

import { render } from '../index'
import { prettyPrintHtml } from './pretty'

describe('render pretty output', () => {
  test('returns HTML output with a doctype', async () => {
    const { html } = await render(
      <html>
        <body>
          <p>Hello</p>
        </body>
      </html>,
      { pretty: true },
    )

    expect(html).toStartWith('<!DOCTYPE html>')
    expect(html).toContain('<p>Hello</p>')
    expect(html).toContain('\n<html>')
    expect(html).toContain('\n  <body>')
  })

  test('preserves whitespace inside preformatted content', async () => {
    const code = ['function greet() {', '  console.log(42);', '    return true;', '}'].join('\n')
    const { html } = await render(<pre>{code}</pre>, { doctype: false, pretty: true })

    expect(html).toContain(`<pre>${code}</pre>`)
  })

  test('preserves Outlook conditional comments', () => {
    const conditional = '<!--[if mso]>  <td>  x  </td>  <![endif]-->'

    expect(prettyPrintHtml(conditional)).toBe(conditional)
  })

  test('does not split a quoted > < sequence into tags', () => {
    const html = '<p title="a><b"><span>Hi</span></p>'

    expect(prettyPrintHtml(html)).toBe('<p title="a><b">\n  <span>Hi</span>\n</p>')
  })

  test('keeps adjacent inline elements together so no space appears between them', () => {
    const html = '<p><strong>Total</strong><span>:</span><a href="#">$5</a></p>'

    expect(prettyPrintHtml(html)).toBe(
      '<p>\n  <strong>Total</strong><span>:</span><a href="#">$5</a>\n</p>',
    )
  })

  test('keeps non-ASCII spaces at line edges', () => {
    expect(prettyPrintHtml('<table><tr><td>\n\u00a0\n</td></tr></table>')).toBe(
      '<table>\n  <tr>\n    <td>\n      \u00a0\n    </td>\n  </tr>\n</table>',
    )
    expect(prettyPrintHtml('<p>Total:\n\u00a0100\u3000\n</p>')).toBe(
      '<p>Total:\n\u00a0100\u3000\n</p>',
    )
  })
})
