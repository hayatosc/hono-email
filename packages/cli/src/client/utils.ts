const UTF8_ENCODER = new TextEncoder()

// Matches @hono-email/core GMAIL_HTML_SIZE_LIMIT_BYTES (102 KiB).
export const GMAIL_CLIP_LIMIT_BYTES: number = 102 * 1024

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function getApiErrorMessageFromBody(body: string, status: number): string {
  try {
    const parsed: unknown = JSON.parse(body)
    if (isObject(parsed) && typeof parsed.error === 'string' && parsed.error.length > 0) {
      return parsed.error
    }
    if (typeof parsed === 'string' && parsed.length > 0) {
      return parsed
    }
  } catch {
    if (body.trim().length > 0) return body.trim()
  }

  return `Request failed (${status})`
}

export async function getApiErrorMessage(response: Response): Promise<string> {
  return getApiErrorMessageFromBody(await response.text(), response.status)
}

export function handleLiveUpdate(
  eventType: string,
  callbacks: {
    onTemplatesChanged: () => void
    onContentChanged: () => void
  },
): void {
  if (eventType === 'templates-changed') {
    callbacks.onTemplatesChanged()
  } else if (eventType === 'content-changed') {
    callbacks.onContentChanged()
  }
}

export function getHtmlByteSize(html: string): number {
  return UTF8_ENCODER.encode(html).byteLength
}

export function formatHtmlSize(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`
}

export function isOverGmailClipLimit(bytes: number): boolean {
  return bytes > GMAIL_CLIP_LIMIT_BYTES
}

type StyleSpan = {
  start: number
  end: number
}

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
}

function isTagNameChar(code: number): boolean {
  return isAsciiLetter(code) || (code >= 48 && code <= 57) || code === 45
}

function isHtmlWhitespace(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 12 || code === 13
}

function findRawTextCloseTag(html: string, from: number, tagName: string): number {
  const len = html.length
  const nameLen = tagName.length
  let i = from
  while (i < len) {
    const lt = html.indexOf('<', i)
    if (lt === -1) return -1
    if (
      html.charCodeAt(lt + 1) === 47 &&
      html.slice(lt + 2, lt + 2 + nameLen).toLowerCase() === tagName
    ) {
      const after = lt + 2 + nameLen
      if (after < len) {
        const nextCode = html.charCodeAt(after)
        if (nextCode === 62 || nextCode === 47 || isHtmlWhitespace(nextCode)) {
          return lt
        }
      }
    }
    i = lt + 1
  }
  return -1
}

function findTagEnd(html: string, from: number): number {
  const len = html.length
  let quote = 0
  for (let i = from; i < len; i++) {
    const code = html.charCodeAt(i)
    if (quote !== 0) {
      if (code === quote) quote = 0
      continue
    }
    if (code === 34 || code === 39) {
      quote = code
    } else if (code === 62) {
      return i
    }
  }
  return -1
}

function scanHtmlStructure(html: string): { headCloseIndex: number; styleSpans: StyleSpan[] } {
  const len = html.length
  let headCloseIndex = -1
  const styleSpans: StyleSpan[] = []
  let i = 0

  while (i < len) {
    const lt = html.indexOf('<', i)
    if (lt === -1) break

    if (html.startsWith('<!--', lt)) {
      const commentEnd = html.indexOf('-->', lt + 4)
      if (commentEnd === -1) break
      i = commentEnd + 3
      continue
    }

    let cursor = lt + 1
    let isClosing = false
    if (cursor < len && html.charCodeAt(cursor) === 47) {
      isClosing = true
      cursor++
    }

    if (cursor >= len || !isAsciiLetter(html.charCodeAt(cursor))) {
      i = lt + 1
      continue
    }

    const nameStart = cursor
    while (cursor < len && isTagNameChar(html.charCodeAt(cursor))) {
      cursor++
    }
    // Lowercasing only ASCII tag-name slices keeps UTF-16 offsets exact on Unicode inputs.
    const tagName = html.slice(nameStart, cursor).toLowerCase()
    const tagEnd = findTagEnd(html, cursor)
    if (tagEnd === -1) break

    if (isClosing) {
      if (tagName === 'head' && headCloseIndex === -1) {
        headCloseIndex = lt
      }
      i = tagEnd + 1
      continue
    }

    let selfClosing = false
    for (let k = tagEnd - 1; k >= cursor; k--) {
      const code = html.charCodeAt(k)
      if (isHtmlWhitespace(code)) continue
      selfClosing = code === 47
      break
    }

    if (
      !selfClosing &&
      (tagName === 'style' || tagName === 'script' || tagName === 'title' || tagName === 'textarea')
    ) {
      const contentStart = tagEnd + 1
      const closeStart = findRawTextCloseTag(html, contentStart, tagName)
      if (closeStart === -1) {
        if (tagName === 'style') {
          styleSpans.push({ start: contentStart, end: len })
        }
        break
      }
      if (tagName === 'style') {
        styleSpans.push({ start: contentStart, end: closeStart })
      }
      const closeEnd = findTagEnd(html, closeStart + 2 + tagName.length)
      i = closeEnd === -1 ? len : closeEnd + 1
      continue
    }

    i = tagEnd + 1
  }

  return { headCloseIndex, styleSpans }
}

const MEDIA_RULE_PRELUDE_PATTERN = /@media\b([^{;]+)\{/gi

function rewriteColorSchemeMediaQueries(css: string, dark: boolean): string {
  const activeScheme = dark ? 'dark' : 'light'
  const inactiveScheme = dark ? 'light' : 'dark'
  const activeFeature = new RegExp(
    `\\(\\s*prefers-color-scheme\\s*:\\s*${activeScheme}\\s*\\)`,
    'gi',
  )
  const inactiveFeature = new RegExp(
    `\\(\\s*prefers-color-scheme\\s*:\\s*${inactiveScheme}\\s*\\)`,
    'i',
  )
  const trailingActive = new RegExp(
    `\\s+and\\s+\\(\\s*prefers-color-scheme\\s*:\\s*${activeScheme}\\s*\\)`,
    'gi',
  )
  const leadingActive = new RegExp(
    `\\(\\s*prefers-color-scheme\\s*:\\s*${activeScheme}\\s*\\)\\s+and\\s+`,
    'gi',
  )

  return css.replace(MEDIA_RULE_PRELUDE_PATTERN, (match, prelude: string) => {
    if (!/prefers-color-scheme/i.test(prelude)) {
      return match
    }

    const rewritten = prelude
      .split(',')
      .map((branch) => {
        const trimmed = branch.trim()
        if (!/prefers-color-scheme/i.test(trimmed)) {
          return trimmed
        }
        if (inactiveFeature.test(trimmed)) {
          return /^not\s+/i.test(trimmed) ? 'all' : 'not all'
        }
        let next = trimmed.replace(trailingActive, '').replace(leadingActive, '').trim()
        next = next.replace(activeFeature, 'all').trim()
        return next || 'all'
      })
      .join(', ')

    return `@media ${rewritten}{`
  })
}

export function applyPreviewColorScheme(html: string, dark: boolean): string {
  if (!html) return ''

  const scheme = dark ? 'dark' : 'light'
  const snippet = `<meta name="color-scheme" content="${scheme}"><style data-hono-email-preview-scheme="${scheme}">:root{color-scheme:${scheme};}</style>`
  const { headCloseIndex, styleSpans } = scanHtmlStructure(html)

  let transformed = html
  let adjustedHeadCloseIndex = headCloseIndex

  if (styleSpans.length > 0) {
    let out = ''
    let lastIndex = 0
    for (const span of styleSpans) {
      out += html.slice(lastIndex, span.start)
      const originalCss = html.slice(span.start, span.end)
      const rewrittenCss = rewriteColorSchemeMediaQueries(originalCss, dark)
      if (headCloseIndex !== -1 && span.end <= headCloseIndex) {
        adjustedHeadCloseIndex += rewrittenCss.length - originalCss.length
      }
      out += rewrittenCss
      lastIndex = span.end
    }
    out += html.slice(lastIndex)
    transformed = out
  }

  if (adjustedHeadCloseIndex !== -1) {
    return `${transformed.slice(0, adjustedHeadCloseIndex)}${snippet}${transformed.slice(adjustedHeadCloseIndex)}`
  }
  return `${snippet}${transformed}`
}
