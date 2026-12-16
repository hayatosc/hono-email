import { describe, expect, test } from 'bun:test'

import { buildRawEmailMessage, resolveMessageHeaders } from './message'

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

const header = (raw: string, name: string): string => {
  const lines = raw.split(`${CRLF}${CRLF}`)[0]?.split(CRLF) ?? []
  const out: string[] = []
  let on = false
  for (const line of lines) {
    if (/^[ \t]/.test(line)) {
      if (on) out.push(line.trim())
      continue
    }
    on = line.toLowerCase().startsWith(`${name.toLowerCase()}:`)
    if (on) out.push(line.slice(name.length + 1).trim())
  }
  return out.join(' ')
}

const decodeWords = (value: string): string =>
  value.replace(/=\?UTF-8\?B\?([^?]*)\?=\s*/g, (_m, b64: string) =>
    new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))),
  )

describe('encoded-word boundaries', () => {
  test.each([
    ['Q encoding, lowercase', 'x =?utf-8?q?Hi?= y'],
    ['at the very start', '=?ISO-8859-1?B?SGk=?='],
    ['empty encoded text', 'a =?UTF-8?B??= b'],
    ['two adjacent words', '=?UTF-8?B?SGk=?==?UTF-8?B?SGk=?='],
  ])('encodes %s and round-trips', (_name, subject) => {
    const value = header(buildRawEmailMessage({ ...base, subject }).raw, 'Subject')
    expect(value).not.toBe(subject)
    expect(decodeWords(value)).toBe(subject)
  })

  test.each([
    ['no closing ?=', '=?UTF-8?B?abc'],
    ['missing encoding letter', '=?UTF-8??abc?='],
    ['unknown encoding letter', '=?UTF-8?X?abc?='],
    ['whitespace in text', '=?UTF-8?B?a b?='],
    ['plain question marks', 'Why? Because =)'],
  ])('keeps %s as plain ASCII', (_name, subject) => {
    expect(header(buildRawEmailMessage({ ...base, subject }).raw, 'Subject')).toBe(subject)
  })

  test('encodes a display name shaped like an encoded-word', () => {
    const raw = buildRawEmailMessage({
      ...base,
      from: { name: '=?UTF-8?B?SGk=?=', address: 'sender@example.com' },
    }).raw
    const value = header(raw, 'From')
    expect(value).toContain('<sender@example.com>')
    expect(decodeWords(value.replace(/\s*<sender@example\.com>$/, ''))).toContain(
      '=?UTF-8?B?SGk=?=',
    )
  })
})

describe('messageId boundaries', () => {
  test.each([
    ['  <a@b>  ', '<a@b>'],
    ['  a@b  ', '<a@b>'],
    ['<a.b+c@sub.example.com>', '<a.b+c@sub.example.com>'],
    ['<[1.2.3.4]@x>', '<[1.2.3.4]@x>'],
  ])('normalizes %p to %p', (input, expected) => {
    expect(buildRawEmailMessage({ ...base, messageId: input }).messageId).toBe(expected)
  })

  test.each(['<>', '<@>', '<a@>', '<@b>', '<<a@b>>', 'a@b>', '<a@b'])('rejects %p', (messageId) => {
    expect(() => buildRawEmailMessage({ ...base, messageId })).toThrow()
  })
})

describe('resolveMessageHeaders boundaries', () => {
  const unsubscribe = { url: 'https://example.com/u' }

  test('returns the headers object unchanged without unsubscribe', () => {
    const headers = { 'X-A': '1' }
    expect(resolveMessageHeaders({ headers })).toBe(headers)
    expect(resolveMessageHeaders({})).toBeUndefined()
  })

  test('is idempotent when applied to its own output', () => {
    const once = resolveMessageHeaders({ unsubscribe, headers: { 'X-A': '1' } })
    expect(resolveMessageHeaders({ unsubscribe, ...(once ? { headers: once } : {}) })).toEqual(once)
  })

  test('a header differing only in case overrides and appears once', () => {
    const result = resolveMessageHeaders({
      unsubscribe,
      headers: { 'LIST-UNSUBSCRIBE-POST': 'custom' },
    })
    expect(Object.keys(result ?? {}).filter((k) => /post/i.test(k))).toEqual([
      'LIST-UNSUBSCRIBE-POST',
    ])
  })

  test('rejects an invalid unsubscribe url', () => {
    expect(() => resolveMessageHeaders({ unsubscribe: { url: 'ftp://x' } })).toThrow()
  })
})

describe('multipart/related boundaries', () => {
  test('an inline attachment without cid goes into multipart/mixed, not related', () => {
    const raw = buildRawEmailMessage({
      ...base,
      attachments: [
        { filename: 'a.png', contentType: 'image/png', content: 'x', contentDisposition: 'inline' },
      ],
    }).raw
    const related = raw.split(CRLF).filter((l) => l.includes('multipart/related'))
    for (const line of related) expect(line).toContain('type="multipart/alternative"')
  })
})
