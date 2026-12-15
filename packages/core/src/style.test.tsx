import { describe, expect, test } from 'bun:test'

import { render } from './index'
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
