import { describe, expect, test } from 'bun:test'

import {
  buildRawEmailMessage,
  formatEmailAddress,
  normalizeAddressDomain,
  parseSingleEmailAddress,
} from './message'
import { base64ToBytes, bytesToBase64, normalizeLineEndings, parseRetryAfterMs } from './utils'

const CRLF = '\r\n'
const base = {
  from: 'sender@example.com',
  to: 'recipient@example.com',
  subject: 'Test',
  html: '<p>Hi</p>',
  text: 'Hi',
  messageId: '<m@example.com>',
  date: new Date('2026-01-01T00:00:00Z'),
}
const headerBlock = (raw: string): string => raw.slice(0, raw.indexOf(`${CRLF}${CRLF}`))

describe('header line length', () => {
  test.each([
    ['a long ASCII subject', 'word '.repeat(60).trim()],
    ['a long non-ASCII subject', 'こんにちは'.repeat(40)],
    ['one 200-character token', 'x'.repeat(200)],
    ['emoji at the fold', `${'a'.repeat(40)}${'😀'.repeat(30)}`],
  ])('keeps every header line within 998 octets for %s', (_name, subject) => {
    const raw = buildRawEmailMessage({ ...base, subject }).raw
    for (const line of headerBlock(raw).split(CRLF)) {
      expect(new TextEncoder().encode(line).byteLength).toBeLessThanOrEqual(998)
    }
  })

  test('folded encoded-words never split a UTF-8 sequence', () => {
    const subject = `${'a'.repeat(37)}${'😀'.repeat(30)}`
    const raw = buildRawEmailMessage({ ...base, subject }).raw
    const words = headerBlock(raw).match(/=\?UTF-8\?B\?([^?]*)\?=/g) ?? []
    expect(words.length).toBeGreaterThan(1)
    for (const word of words) {
      const b64 = word.slice('=?UTF-8?B?'.length, -2)
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
      expect(() => new TextDecoder('utf-8', { fatal: true }).decode(bytes)).not.toThrow()
    }
  })
})

describe('body line length', () => {
  test.each([
    ['a 2000-character line', 'y'.repeat(2000)],
    ['a long non-ASCII line', 'あ'.repeat(800)],
    ['lone CR and LF', 'a\rb\nc\r\nd'],
  ])('keeps body lines within 998 octets for %s', (_name, text) => {
    const raw = buildRawEmailMessage({ ...base, text, html: `<p>${text}</p>` }).raw
    for (const line of raw.split(CRLF)) {
      expect(new TextEncoder().encode(line).byteLength).toBeLessThanOrEqual(998)
      expect(line).not.toMatch(/[\r\n]/)
    }
  })
})

describe('attachment filename boundaries', () => {
  test.each([
    ['a quote and backslash', 'a"b\\c.txt'],
    ['non-ASCII', '請求書 2026.pdf'],
    ['a long name', `${'n'.repeat(120)}.txt`],
    ['a semicolon', 'a;b.txt'],
  ])('keeps a parseable Content-Disposition for %s', (_name, filename) => {
    const raw = buildRawEmailMessage({
      ...base,
      attachments: [{ filename, contentType: 'text/plain', content: 'x' }],
    }).raw
    const lines = raw.split(CRLF)
    const start = lines.findIndex((l) => l.startsWith('Content-Disposition: attachment'))
    expect(start).toBeGreaterThan(-1)
    let value = lines[start] ?? ''
    for (let i = start + 1; /^[ \t]/.test(lines[i] ?? ''); i += 1) value += lines[i]
    for (let i = start; i === start || /^[ \t]/.test(lines[i] ?? ''); i += 1) {
      expect(new TextEncoder().encode(lines[i] ?? '').byteLength).toBeLessThanOrEqual(998)
    }
    // No raw CR, LF or unescaped quote may end a quoted parameter early.
    expect(value).not.toMatch(/filename="[^"\\]*(?:\\.[^"\\]*)*"[^;\s]/)
  })
})

describe('address boundaries', () => {
  test.each(['a@b.c', 'first.last+tag@sub.example.co.jp', 'Name <a@b.c>'])('parses %p', (input) => {
    expect(() => parseSingleEmailAddress(input)).not.toThrow()
  })

  test('round-trips a display name with a comma and quotes through formatEmailAddress', () => {
    const formatted = formatEmailAddress({ name: 'Doe, "J"', address: 'j@example.com' })
    expect(formatted).toContain('<j@example.com>')
    expect(formatted.startsWith('"')).toBe(true)
  })

  test('lowercases an IDN domain to its ASCII form and keeps the local part', () => {
    expect(normalizeAddressDomain('User@BÜCHER.example')).toBe('User@xn--bcher-kva.example')
  })
})

describe('Retry-After boundaries', () => {
  test.each([
    ['0', 0],
    ['120', 120000],
    ['  5  ', 5000],
  ])('parses %p', (value, expected) => {
    expect(parseRetryAfterMs(value)).toBe(expected)
  })

  test.each(['-1', '1.5', '1e3', '', 'soon', '0x10'])('rejects %p', (value) => {
    expect(parseRetryAfterMs(value)).toBeUndefined()
  })

  test('a past HTTP date means no wait', () => {
    expect(parseRetryAfterMs('Wed, 21 Oct 2015 07:28:00 GMT')).toBe(0)
  })
})

describe('base64 and line endings', () => {
  test.each([0, 1, 2, 3, 4, 57, 58, 255])('round-trips %i bytes', (length) => {
    const bytes = Uint8Array.from({ length }, (_, i) => (i * 37) & 0xff)
    expect(base64ToBytes(bytesToBase64(bytes), 'bad')).toEqual(bytes)
  })

  test.each(['Zg==Zg==', 'Zg==x', 'Z', 'Zm9vY', '****'])('rejects malformed %p', (value) => {
    expect(() => base64ToBytes(value, 'bad')).toThrow('bad')
  })

  test.each([
    ['Zm9', 'fo'],
    ['Zm9v=', 'foo'],
    ['Zm9v\r\nYmFy', 'foobar'],
  ])('accepts %p without losing data', (value, expected) => {
    expect(new TextDecoder().decode(base64ToBytes(value, 'bad'))).toBe(expected)
  })

  test('normalizes mixed line endings without doubling', () => {
    expect(normalizeLineEndings('a\r\n\rb\n\nc\r')).toBe('a\r\n\r\nb\r\n\r\nc\r\n')
  })
})
