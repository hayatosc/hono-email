const UTF8_ENCODER = new TextEncoder()

export const GMAIL_CLIP_LIMIT_BYTES = 102_400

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

const DARK_MEDIA_QUERY_PATTERN =
  /@media\s+(?:(?:screen|all)\s+and\s+)?\(\s*prefers-color-scheme\s*:\s*dark\s*\)/gi

function injectIntoHead(html: string, snippet: string): string {
  const lower = html.toLowerCase()
  const headCloseIndex = lower.indexOf('</head>')
  if (headCloseIndex !== -1) {
    return `${html.slice(0, headCloseIndex)}${snippet}${html.slice(headCloseIndex)}`
  }
  return `${snippet}${html}`
}

export function applyPreviewColorScheme(html: string, dark: boolean): string {
  if (!html) return ''

  const scheme = dark ? 'dark' : 'light'
  const snippet = `<meta name="color-scheme" content="${scheme}"><style data-hono-email-preview-scheme="${scheme}">:root{color-scheme:${scheme};}</style>`
  const transformed = dark ? html.replace(DARK_MEDIA_QUERY_PATTERN, '@media all') : html
  return injectIntoHead(transformed, snippet)
}
