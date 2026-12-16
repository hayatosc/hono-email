import { describe, expect, test } from 'bun:test'

import { hasAttribute, readAttribute } from './html-attribute'

describe('readAttribute', () => {
  test('reads double-quoted, single-quoted and unquoted values case-insensitively', () => {
    const attributes = ` HREF="https://a.test/?q=1" title='single' data-x=plain`
    expect(readAttribute(attributes, 'href')).toBe('https://a.test/?q=1')
    expect(readAttribute(attributes, 'title')).toBe('single')
    expect(readAttribute(attributes, 'data-x')).toBe('plain')
  })

  test('does not mistake an attribute name inside another value for an attribute', () => {
    const attributes = `title="style=color:red" class=x`
    expect(readAttribute(attributes, 'style')).toBeUndefined()
    expect(hasAttribute(attributes, 'style')).toBe(false)
  })

  test('returns the first of duplicate attributes, as browsers do', () => {
    expect(readAttribute('id="a" id="b"', 'id')).toBe('a')
  })

  test('keeps an unterminated quoted value to the end of input', () => {
    expect(readAttribute('alt="never closed', 'alt')).toBe('never closed')
  })
})

describe('hasAttribute', () => {
  test('finds boolean attributes and attributes with spaces around =', () => {
    expect(hasAttribute('hidden', 'hidden')).toBe(true)
    expect(readAttribute('hidden', 'hidden')).toBeUndefined()
    expect(readAttribute('width = "600"', 'width')).toBe('600')
  })
})
