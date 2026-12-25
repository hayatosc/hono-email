import { describe, expect, test } from 'bun:test'

import { Box, render } from './index'
import {
  mergeStyleAttributes,
  normalizeStyleObject,
  parseStyleAttribute,
  serializeStyleAttribute,
} from './style'

describe('mergeStyleAttributes', () => {
  test('keeps explicit style declarations above additional declarations', () => {
    expect(mergeStyleAttributes('color:blue', { color: 'red', 'font-weight': '700' })).toBe(
      'font-weight:700;color:blue',
    )
  })

  test('does not join identifiers across comments or lose inline priority', () => {
    expect(mergeStyleAttributes('color:blue;co/**/lor:red', { margin: '0' })).toBe(
      'margin:0;color:blue',
    )
    const style = 'color:blue!important/**/'
    expect(mergeStyleAttributes(style, { color: 'red!important' })).toBe(style)
  })

  test('keeps declarations inside comments inactive', () => {
    const style = 'color:blue/*;color:red;*/;padding:1px'
    expect(mergeStyleAttributes(style, { margin: '0' })).toBe(`margin:0;${style}`)
  })

  test('orders duplicate declarations by their winning position', () => {
    const style = 'margin:1px;margin-left:2px;margin:3px'
    expect(mergeStyleAttributes(style, {})).toBe('margin-left:2px;margin:3px')
    expect(serializeStyleAttribute(parseStyleAttribute(style))).toBe('margin-left:2px;margin:3px')
  })

  test('preserves shorthand and longhand precedence', () => {
    expect(mergeStyleAttributes('padding:8px', { 'padding-top': '32px' })).toBe(
      'padding-top:32px;padding:8px',
    )
    expect(mergeStyleAttributes('padding-top:8px', { padding: '32px' })).toBe(
      'padding:32px;padding-top:8px',
    )
  })
})

describe('parseStyleAttribute', () => {
  test('Box respects winning positions and CSS whitespace', async () => {
    const { html } = await render(
      <Box style={'margin:1px;margin-left:2px;MARGIN:3px;color:red;\u00a0color:blue'}>ok</Box>,
      { onWarning: 'silent' },
    )
    expect(html).toContain('<div style="margin-left:2px;margin:3px;color:red">ok</div>')
  })

  test('Box preserves important declarations across ASCII case variants', async () => {
    const { html } = await render(<Box style="color:red!important;COLOR:blue">ok</Box>, {
      onWarning: 'silent',
    })
    expect(html).toContain('<div style="color:red!important">ok</div>')
  })

  test('keeps semicolons inside url(), quotes and escapes', () => {
    expect(
      parseStyleAttribute(
        `background-image:url('data:image/png;base64,AAAA');font-family:"a;b";content:"\\";";color:red`,
      ),
    ).toEqual({
      'background-image': "url('data:image/png;base64,AAAA')",
      'font-family': '"a;b"',
      content: '"\\";"',
      color: 'red',
    })
  })
})

describe('normalizeStyleObject numbers and keys', () => {
  const style = {
    padding: 8,
    marginBottom: 0,
    fontSize: 20,
    lineHeight: 1.5,
    fontWeight: 700,
    opacity: 0.5,
    zIndex: 2,
    flexGrow: 1,
    order: 3,
    WebkitTextSizeAdjust: '100%',
    msoLineHeightRule: 'exactly',
  }

  test('formats numbers and keys the way hono/jsx style props do', async () => {
    const { html: rendered } = await render(<div style={style} />, { onWarning: 'silent' })
    const honoStyle = rendered.match(/style="([^"]*)"/)?.[1] ?? ''

    expect(serializeStyleAttribute(normalizeStyleObject(style))).toBe(honoStyle)
  })

  test('adds px to lengths and keeps unitless properties bare', () => {
    expect(normalizeStyleObject({ padding: 8, lineHeight: 1.5, fontWeight: 700 })).toEqual({
      padding: '8px',
      'line-height': '1.5',
      'font-weight': '700',
    })
  })
})
