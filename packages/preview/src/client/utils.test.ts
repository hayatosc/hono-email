import { describe, expect, test } from 'bun:test'

import {
  GMAIL_CLIP_LIMIT_BYTES,
  applyPreviewColorScheme,
  formatHtmlSize,
  getApiErrorMessageFromBody,
  getHtmlByteSize,
  handleLiveUpdate,
  isOverGmailClipLimit,
} from './utils'

describe('getApiErrorMessageFromBody', () => {
  test('extracts the server error field', () => {
    expect(getApiErrorMessageFromBody('{"error":"Missing required props: trialDays"}', 400)).toBe(
      'Missing required props: trialDays',
    )
  })

  test('falls back to plain text and status for unexpected bodies', () => {
    expect(getApiErrorMessageFromBody('Service unavailable', 503)).toBe('Service unavailable')
    expect(getApiErrorMessageFromBody('{"message":"failed"}', 500)).toBe('Request failed (500)')
    expect(getApiErrorMessageFromBody('', 500)).toBe('Request failed (500)')
  })
})

describe('handleLiveUpdate', () => {
  test('refreshes templates for template events without rendering directly', () => {
    const calls: string[] = []
    handleLiveUpdate('templates-changed', {
      onTemplatesChanged: () => calls.push('templates'),
      onContentChanged: () => calls.push('content'),
    })
    expect(calls).toEqual(['templates'])
  })

  test('renders directly for content events', () => {
    const calls: string[] = []
    handleLiveUpdate('content-changed', {
      onTemplatesChanged: () => calls.push('templates'),
      onContentChanged: () => calls.push('content'),
    })
    expect(calls).toEqual(['content'])
  })
})

describe('HTML size helpers', () => {
  test('computes UTF-8 byte length including multibyte characters', () => {
    expect(getHtmlByteSize('abc')).toBe(3)
    expect(getHtmlByteSize('あいう')).toBe(9)
  })

  test('formats bytes into KB with one decimal place', () => {
    expect(formatHtmlSize(0)).toBe('0.0 KB')
    expect(formatHtmlSize(1024)).toBe('1.0 KB')
    expect(formatHtmlSize(12_698)).toBe('12.4 KB')
  })

  test('flags sizes strictly above the 102 KiB Gmail clip limit', () => {
    expect(GMAIL_CLIP_LIMIT_BYTES).toBe(102 * 1024)
    expect(isOverGmailClipLimit(GMAIL_CLIP_LIMIT_BYTES)).toBe(false)
    expect(isOverGmailClipLimit(GMAIL_CLIP_LIMIT_BYTES + 1)).toBe(true)
  })
})

describe('applyPreviewColorScheme', () => {
  test('returns empty string for empty input', () => {
    expect(applyPreviewColorScheme('', false)).toBe('')
    expect(applyPreviewColorScheme('', true)).toBe('')
  })

  test('injects light color-scheme and neutralizes dark media queries when dark is false', () => {
    const html =
      '<!DOCTYPE html><html><head><style>@media (prefers-color-scheme: dark){body{background:#000}}@media (prefers-color-scheme: light){body{background:#fff}}</style></head><body>Hi</body></html>'
    const result = applyPreviewColorScheme(html, false)
    expect(result).toContain('<meta name="color-scheme" content="light">')
    expect(result).toContain(':root{color-scheme:light;}')
    expect(result).toContain('@media not all{body{background:#000}}')
    expect(result).toContain('@media all{body{background:#fff}}')
  })

  test('injects dark color-scheme and activates standalone and compound dark media queries when dark is true', () => {
    const html =
      '<!DOCTYPE html><html><head><style>@media (prefers-color-scheme: dark){body{background:#000}}@media screen and (prefers-color-scheme: dark){p{color:#fff}}@media screen and (min-width: 600px) and (prefers-color-scheme: dark){.card{color:#eee}}@media (prefers-color-scheme: dark) and (max-width: 600px){.mobile{color:#ddd}}</style></head><body>Hi</body></html>'
    const result = applyPreviewColorScheme(html, true)
    expect(result).toContain('<meta name="color-scheme" content="dark">')
    expect(result).toContain(':root{color-scheme:dark;}')
    expect(result).not.toContain('prefers-color-scheme: dark')
    expect(result).toContain('@media all{body{background:#000}}')
    expect(result).toContain('@media screen{p{color:#fff}}')
    expect(result).toContain('@media screen and (min-width: 600px){.card{color:#eee}}')
    expect(result).toContain('@media (max-width: 600px){.mobile{color:#ddd}}')
  })

  test('only rewrites media queries inside style elements and leaves body text intact', () => {
    const html =
      '<!DOCTYPE html><html><head><style>@media (prefers-color-scheme: dark){body{color:#fff}}</style></head><body><p>Example: @media (prefers-color-scheme: dark){body{color:#fff}}</p></body></html>'
    const darkResult = applyPreviewColorScheme(html, true)
    expect(darkResult).toContain('<style>@media all{body{color:#fff}}</style>')
    expect(darkResult).toContain(
      '<p>Example: @media (prefers-color-scheme: dark){body{color:#fff}}</p>',
    )

    const lightResult = applyPreviewColorScheme(html, false)
    expect(lightResult).toContain('<style>@media not all{body{color:#fff}}</style>')
    expect(lightResult).toContain(
      '<p>Example: @media (prefers-color-scheme: dark){body{color:#fff}}</p>',
    )
  })

  test('preserves exact closing head offset with Unicode characters whose lowercase expands', () => {
    const html = '<!DOCTYPE html><html><head><title>İstanbul</title></head><body>Hi</body></html>'
    const result = applyPreviewColorScheme(html, true)
    expect(result).toContain(
      '<title>İstanbul</title><meta name="color-scheme" content="dark"><style data-hono-email-preview-scheme="dark">:root{color-scheme:dark;}</style></head>',
    )
  })

  test('ignores closing head tags inside HTML comments and title text', () => {
    const html =
      '<!DOCTYPE html><html><!-- </head> --><head><title></head></title></head><body>Hi</body></html>'
    const result = applyPreviewColorScheme(html, false)
    expect(result).toContain(
      '<title></head></title><meta name="color-scheme" content="light"><style data-hono-email-preview-scheme="light">:root{color-scheme:light;}</style></head>',
    )
  })

  test('preserves negation when rewriting negated color-scheme media queries', () => {
    const html =
      '<!DOCTYPE html><html><head><style>@media not screen and (prefers-color-scheme: dark){.light-only{color:#111}}@media not (prefers-color-scheme: light){.dark-only{color:#eee}}</style></head><body>Hi</body></html>'

    const lightResult = applyPreviewColorScheme(html, false)
    expect(lightResult).toContain('@media all{.light-only{color:#111}}')
    expect(lightResult).toContain('@media not all{.dark-only{color:#eee}}')

    const darkResult = applyPreviewColorScheme(html, true)
    expect(darkResult).toContain('@media not screen{.light-only{color:#111}}')
    expect(darkResult).toContain('@media all{.dark-only{color:#eee}}')
  })

  test('prepends color-scheme snippet when HTML has no closing head tag', () => {
    const result = applyPreviewColorScheme('<p>Hello</p>', true)
    expect(result.startsWith('<meta name="color-scheme" content="dark">')).toBe(true)
    expect(result.endsWith('<p>Hello</p>')).toBe(true)
  })
})
