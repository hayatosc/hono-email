import { describe, expect, test } from 'bun:test'

import { raw } from 'hono/html'

import { normalizeDeclarations } from '../css/normalize'
import { tokenizeHtml } from '../html-tokenizer'
import { Body, Conditional, Flex, Grid, Html, render, Text } from '../index'
import { renderPlainText } from '../text'
import { prettyPrintHtml } from './pretty'

describe('plain text boundaries', () => {
  test.each([
    ['empty cells', '<table><tr><td></td><td>B</td></tr></table>', 'B'],
    ['a single cell', '<table><tr><td>Only</td></tr></table>', 'Only'],
    [
      'a nested table',
      '<table><tr><td><table><tr><td>A</td><td>B</td></tr></table></td><td>C</td></tr></table>',
      'A B\nC',
    ],
    ['a cell with a paragraph', '<table><tr><td><p>A</p></td><td>B</td></tr></table>', 'A\n\nB'],
    ['a div at the start', '<div>First</div>', 'First'],
    ['a div after a heading', '<h1>T</h1><div>x</div>', 'T\n\nx'],
  ])('%s', (_name, html, expected) => {
    expect(renderPlainText(html)).toBe(expected)
  })
})

describe('pretty boundaries', () => {
  test.each([
    ['br between text', '<p>a<br>b</p>', '<p>a<br>b</p>'],
    [
      'an img between links',
      '<p><a href="#">a</a><img alt=""><a href="#">b</a></p>',
      '<p>\n  <a href="#">a</a><img alt=""><a href="#">b</a>\n</p>',
    ],
    [
      'a comment between inline elements',
      '<p><b>a</b><!-- c --><i>b</i></p>',
      '<p>\n  <b>a</b><!-- c --><i>b</i>\n</p>',
    ],
  ])('keeps %s on one line', (_name, html, expected) => {
    expect(prettyPrintHtml(html)).toBe(expected)
  })

  test('still breaks between block siblings', () => {
    expect(prettyPrintHtml('<div><p>a</p><p>b</p></div>')).toBe(
      '<div>\n  <p>a</p>\n  <p>b</p>\n</div>',
    )
  })
})

describe('Conditional boundaries', () => {
  const body = async (jsx: Parameters<typeof render>[0]): Promise<string> => {
    const { html } = await render(
      <Html>
        <Body>{jsx}</Body>
      </Html>,
      { onWarning: 'silent' },
    )
    return html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>'))
  }

  test('a Conditional mso nested in another keeps one comment', async () => {
    const html = await body(
      <Conditional mso>
        <Text>a</Text>
        <Conditional mso>
          <Text>b</Text>
        </Conditional>
      </Conditional>,
    )
    const comments = Array.from(tokenizeHtml(html)).filter((token) => token.type === 'comment')
    expect(comments).toHaveLength(1)
    expect(comments[0]?.raw).toStartWith('<!--[if mso]>')
    expect(comments[0]?.raw).toContain('>a</p>')
    expect(comments[0]?.raw).toContain('>b</p>')
  })

  test('other comments inside an mso branch do not end it early', async () => {
    const plain = await body(<Conditional mso>{raw('<!-- note --><p>mso only</p>')}</Conditional>)
    const versioned = await body(
      <Conditional mso>
        {raw('<!--[if gte mso 9]><p>v</p><![endif]--><p>mso only</p>')}
      </Conditional>,
    )

    // Every token outside a comment would be shown by all clients.
    for (const html of [plain, versioned]) {
      const visible = Array.from(tokenizeHtml(html)).filter((token) => token.type !== 'comment')
      expect(visible).toEqual([])
    }
    expect(plain).toBe('<!--[if mso]><p>mso only</p><![endif]-->')
    expect(versioned).toBe(
      '<!--[if mso]><![endif]--><!--[if (mso)&(gte mso 9)]><p>v</p><![endif]--><!--[if mso]><p>mso only</p><![endif]-->',
    )
  })

  test('a notMso branch inside mso is dropped, an mso branch inside notMso too', async () => {
    const msoOuter = await body(
      <Conditional mso>
        <Conditional notMso>
          <Text>web</Text>
        </Conditional>
        <Text>outlook</Text>
      </Conditional>,
    )
    expect(msoOuter).not.toContain('web')
    expect(msoOuter).toContain('outlook')

    const webOuter = await body(
      <Conditional notMso>
        <Conditional mso>
          <Text>outlook</Text>
        </Conditional>
        <Text>web</Text>
      </Conditional>,
    )
    expect(webOuter).not.toContain('outlook')
    expect(webOuter).toContain('web')
  })

  test('mso={false} renders children unchanged', async () => {
    expect(
      await body(
        <Conditional mso={false}>
          <Text>plain</Text>
        </Conditional>,
      ),
    ).not.toContain('<!--')
  })
})

describe('logical shorthand boundaries', () => {
  test.each([
    [
      { 'margin-inline': 'calc(1px + 2px) 3px' },
      { 'margin-left': 'calc(1px + 2px)', 'margin-right': '3px' },
    ],
    [{ 'padding-inline': '4px' }, { 'padding-left': '4px', 'padding-right': '4px' }],
    [{ 'margin-block-start': '4px 8px' }, { 'margin-top': '4px 8px' }],
  ])('%p', (input, expected) => {
    expect(normalizeDeclarations(input, {})).toEqual(expected)
  })
})

describe('Grid and Flex children boundaries', () => {
  test('keeps 0 and empty strings as cells and flattens nested arrays', async () => {
    const { html } = await render(
      <Grid columns={4}>
        {[[<Text>a</Text>], [[<Text>b</Text>]]]}
        {0}
        {null}
        {undefined}
        {true}
      </Grid>,
      { onWarning: 'silent' },
    )
    const cells = html.match(/<td[^>]*width="25%"/g) ?? []
    expect(cells).toHaveLength(3)
    expect(html).toContain('>0</td>')
  })

  test('an empty Flex renders no cells', async () => {
    const { html } = await render(<Flex>{false}</Flex>, { onWarning: 'silent' })
    expect(html).not.toContain('<td')
  })
})
