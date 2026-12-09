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

  test('flags sizes strictly above the 102KB Gmail clip limit', () => {
    expect(isOverGmailClipLimit(GMAIL_CLIP_LIMIT_BYTES)).toBe(false)
    expect(isOverGmailClipLimit(GMAIL_CLIP_LIMIT_BYTES + 1)).toBe(true)
  })
})

describe('applyPreviewColorScheme', () => {
  test('returns empty string for empty input', () => {
    expect(applyPreviewColorScheme('', false)).toBe('')
    expect(applyPreviewColorScheme('', true)).toBe('')
  })

  test('injects light color-scheme into head when dark is false', () => {
    const html =
      '<!DOCTYPE html><html><head><style>@media (prefers-color-scheme: dark){body{background:#000}}</style></head><body>Hi</body></html>'
    const result = applyPreviewColorScheme(html, false)
    expect(result).toContain('<meta name="color-scheme" content="light">')
    expect(result).toContain(':root{color-scheme:light;}')
    expect(result).toContain('@media (prefers-color-scheme: dark)')
  })

  test('injects dark color-scheme and activates dark media queries when dark is true', () => {
    const html =
      '<!DOCTYPE html><html><head><style>@media (prefers-color-scheme: dark){body{background:#000}}@media screen and (prefers-color-scheme: dark){p{color:#fff}}</style></head><body>Hi</body></html>'
    const result = applyPreviewColorScheme(html, true)
    expect(result).toContain('<meta name="color-scheme" content="dark">')
    expect(result).toContain(':root{color-scheme:dark;}')
    expect(result).not.toContain('prefers-color-scheme: dark')
    expect(result).toContain('@media all{body{background:#000}}@media all{p{color:#fff}}')
  })

  test('prepends color-scheme snippet when HTML has no closing head tag', () => {
    const result = applyPreviewColorScheme('<p>Hello</p>', true)
    expect(result.startsWith('<meta name="color-scheme" content="dark">')).toBe(true)
    expect(result.endsWith('<p>Hello</p>')).toBe(true)
  })
})
