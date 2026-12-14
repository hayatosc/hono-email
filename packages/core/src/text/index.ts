import { decodeNamedCharacterReference } from 'decode-named-character-reference'

import { readAttribute } from '../html-attribute'
import { tokenizeHtml } from '../html-tokenizer'

export type PlainTextRenderOptions = {
  headingStyle?: 'preserve' | 'uppercase'
  hrSeparator?: string
  includeImageAlt?: boolean
  linkFormat?: 'href-only' | 'text-and-href' | 'text-only'
  listBullet?: string
}

const DEFAULT_PLAIN_TEXT_RENDER_OPTIONS: Required<PlainTextRenderOptions> = {
  headingStyle: 'uppercase',
  hrSeparator: '---',
  includeImageAlt: true,
  linkFormat: 'text-and-href',
  listBullet: '-',
}

// Document text can contain any character, including private-use ones, so heading markers
// carry a per-call nonce: text cannot close or open a heading, and a lone marker character
// cannot make the heading search rescan the rest of the text.
const createHeadingMarkers = () => {
  const nonce =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  const start = `\uE000${nonce}:start\uE001`
  const end = `\uE000${nonce}:end\uE001`
  return {
    start,
    end,
    pattern: new RegExp(`${start}([\\s\\S]*?)${end}`, 'g'),
    strip: (text: string): string => text.replaceAll(start, '').replaceAll(end, ''),
  }
}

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

type OpenElement = {
  tag: string
  skipped: boolean
  link?: { href: string; start: number; contentStart: number }
}

const ENTITY_PATTERN = /&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi

const decodeHtmlEntities = (text: string): string =>
  text.replace(ENTITY_PATTERN, (entity: string, body: string) => {
    if (body[0] === '#') {
      const codePoint =
        body[1] === 'x' || body[1] === 'X'
          ? Number.parseInt(body.slice(2), 16)
          : Number.parseInt(body.slice(1), 10)

      if (!Number.isFinite(codePoint) || codePoint < 1 || codePoint > 0x10ffff) {
        return entity
      }

      return String.fromCodePoint(codePoint)
    }

    return decodeNamedCharacterReference(body) || entity
  })

const collapseWhitespace = (text: string): string => {
  return (
    text
      .replace(/\u00a0/g, ' ')
      // Collapsing runs first keeps the trailing-whitespace pass linear; `[ \t]+\n` alone
      // rescans a long run without a newline from every start position.
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/[ \t]\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  )
}

const formatLink = (
  label: string,
  href: string,
  linkFormat: Required<PlainTextRenderOptions>['linkFormat'],
): string => {
  if (linkFormat === 'href-only') {
    return href
  }

  if (linkFormat === 'text-only') {
    return label
  }

  return label.trim() === '' ? href : `${label} (${href})`
}

const formatImage = (attributes: string, includeImageAlt: boolean): string => {
  if (!includeImageAlt) {
    return ''
  }

  return readAttribute(attributes, 'alt') ?? ''
}

export const renderPlainText = (html: string, options: PlainTextRenderOptions = {}): string => {
  const resolvedOptions = {
    ...DEFAULT_PLAIN_TEXT_RENDER_OPTIONS,
    ...options,
  }

  const stack: OpenElement[] = []
  const markers = createHeadingMarkers()
  let text = ''

  for (const token of tokenizeHtml(html)) {
    // `</head>` is optional in HTML, so `<body>` itself closes an open head.
    if (token.type === 'tag' && !token.closing && token.name === 'body') {
      const headIndex = stack.findIndex((element) => element.tag === 'head')
      if (headIndex >= 0) stack.length = headIndex
    }
    const parentSkipped = stack.at(-1)?.skipped ?? false

    if (token.type === 'text') {
      if (!parentSkipped) text += token.raw
      continue
    }
    if (token.type !== 'tag') continue

    const tag = token.name
    const heading = /^h[1-6]$/.test(tag)

    if (token.closing) {
      let index = stack.length - 1
      while (index >= 0 && stack[index]?.tag !== tag) index -= 1
      const element = stack[index]
      if (index >= 0) stack.length = index
      if (parentSkipped) continue

      if (element?.link) {
        const { href, start, contentStart } = element.link
        const sourceLabel = html.slice(contentStart, token.start)
        const leadingWhitespace = sourceLabel.length - sourceLabel.trimStart().length
        const trailingWhitespace = sourceLabel.length - sourceLabel.trimEnd().length
        const label = text.slice(start + leadingWhitespace, text.length - trailingWhitespace)
        text = text.slice(0, start) + formatLink(label, href, resolvedOptions.linkFormat)
      } else if (tag === 'p') {
        text += '\n\n'
      } else if (tag === 'div') {
        text += '\n'
      } else if (heading) {
        text += `${markers.end}\n\n`
      }
      continue
    }

    const attributes = html.slice(token.nameEnd, token.end - 1)
    const skipped =
      parentSkipped ||
      tag === 'head' ||
      tag === 'title' ||
      tag === 'style' ||
      tag === 'script' ||
      (tag === 'div' &&
        readAttribute(attributes, 'data-hono-email-preview')?.toLowerCase() === 'true')
    const element: OpenElement = { tag, skipped }

    if (!skipped && tag === 'a') {
      const href = readAttribute(attributes, 'href')
      if (href !== undefined) element.link = { href, start: text.length, contentStart: token.end }
    }
    if (!token.selfClosing && !VOID_TAGS.has(tag)) stack.push(element)
    if (skipped) continue

    if (tag === 'hr') {
      text += `\n${resolvedOptions.hrSeparator}\n`
    } else if (tag === 'br') {
      text += '\n'
    } else if (tag === 'li') {
      text += `\n${resolvedOptions.listBullet} `
    } else if (tag === 'img') {
      text += formatImage(attributes, resolvedOptions.includeImageAlt)
    } else if (heading) {
      text += `\n\n${markers.start}`
    }
  }

  const collapsed = collapseWhitespace(decodeHtmlEntities(text))

  if (resolvedOptions.headingStyle !== 'uppercase') {
    return markers.strip(collapsed)
  }

  return markers.strip(
    collapsed.replace(markers.pattern, (_match, heading: string) => heading.toUpperCase()),
  )
}
