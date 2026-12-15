import { tokenizeHtml, type HtmlTagToken, type HtmlToken } from '../html-tokenizer'
import { transformHtmlOutsideSkips } from '../transform/walk'

const SKIP_TAGS = new Set(['pre', 'code', 'style', 'script', 'textarea'])
const SKIPPED_TOKEN_PATTERN = /__hono_email_pretty_skip_\d+__/g

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
])

// A line break between two inline elements renders as a space, so lines only break where
// a block-level tag is on one side.
const INLINE_TAGS = new Set([
  'a',
  'abbr',
  'b',
  'bdi',
  'bdo',
  'big',
  'br',
  'cite',
  'code',
  'del',
  'dfn',
  'em',
  'font',
  'i',
  'img',
  'ins',
  'kbd',
  'mark',
  'q',
  's',
  'samp',
  'small',
  'span',
  'strike',
  'strong',
  'sub',
  'sup',
  'time',
  'tt',
  'u',
  'var',
  'wbr',
])

// Only ASCII whitespace is insignificant; `trim()` would also drop U+00A0, which keeps
// spacer cells from collapsing.
const ASCII_WHITESPACE_EDGES_PATTERN = /^[ \t\n\f\r]+|[ \t\n\f\r]+$/g

const isBlockTag = (token: HtmlToken | undefined): boolean =>
  token?.type === 'tag' && !INLINE_TAGS.has(token.name)

const protectSkippedContent = (
  html: string,
): { html: string; placeholders: Map<string, string> } => {
  const placeholders = new Map<string, string>()
  let nextPlaceholderIndex = 0

  const protectedHtml = transformHtmlOutsideSkips(html, {
    skipTags: SKIP_TAGS,
    transform: (token, context) => {
      if (context.type !== 'comment' && (!context.isSkipped || context.isSkipBoundary)) {
        return token
      }

      let marker: string
      do {
        marker = `__hono_email_pretty_skip_${nextPlaceholderIndex}__`
        nextPlaceholderIndex += 1
      } while (html.includes(marker) || placeholders.has(marker))

      placeholders.set(marker, token)
      return marker
    },
  })

  return { html: protectedHtml, placeholders }
}

const linesFromHtml = (html: string): string[] => {
  const tokens = [...tokenizeHtml(html)]
  const lines: string[] = []
  let current = ''

  const flush = () => {
    const trimmed = current.replace(ASCII_WHITESPACE_EDGES_PATTERN, '')
    if (trimmed !== '') lines.push(trimmed)
    current = ''
  }

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (!token) continue

    if (token.type === 'text') {
      const parts = token.raw.split('\n')
      current += parts[0] ?? ''
      for (const part of parts.slice(1)) {
        flush()
        current += part
      }
      continue
    }

    current += token.raw
    const next = tokens[index + 1]
    if (
      next &&
      next.type !== 'text' &&
      next.start === token.end &&
      (isBlockTag(token) || isBlockTag(next))
    ) {
      flush()
    }
  }

  flush()
  return lines
}

const soleTag = (line: string): HtmlTagToken | undefined => {
  const tokens = [...tokenizeHtml(line)]
  const token = tokens[0]
  if (tokens.length === 1 && token?.type === 'tag' && token.raw === line) return token
  return undefined
}

export const prettyPrintHtml = (html: string): string => {
  const protectedContent = protectSkippedContent(html)
  const tokens = linesFromHtml(protectedContent.html)
  let depth = 0

  return tokens
    .map((token) => {
      const tag = soleTag(token)
      if (token.startsWith('</') || tag?.closing) {
        depth = Math.max(0, depth - 1)
      }

      const line = `${'  '.repeat(depth)}${token}`
      if (tag && !tag.closing && !tag.selfClosing && !VOID_TAGS.has(tag.name)) {
        depth += 1
      }

      return line
    })
    .join('\n')
    .replace(SKIPPED_TOKEN_PATTERN, (marker) => protectedContent.placeholders.get(marker) ?? marker)
}
