import { decodeNamedCharacterReference } from 'decode-named-character-reference'

import { hasAttribute, readAttribute } from '../html-attribute'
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
    preformatted: (index: number): string => `\uE000${nonce}:pre:${index}\uE001`,
    preformattedPattern: new RegExp(`\uE000${nonce}:pre:(\\d+)\uE001`, 'g'),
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
  preStart?: number
  link?: { href: string; start: number; contentStart: number }
  /** Number of the next item of an `<ol>`; unset for bulleted lists. */
  nextNumber?: number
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
      .replace(/\n[ \t]/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  )
}

const formatLink = (
  label: string,
  href: string,
  linkFormat: Required<PlainTextRenderOptions>['linkFormat'],
): string => {
  // Browsers strip a URL's surrounding whitespace; an empty href points at the page itself
  // and gives the reader nothing to follow, so only the label is kept.
  const target = href.replace(/^[ \t\n\f\r]+|[ \t\n\f\r]+$/g, '')
  if (target === '') {
    return label
  }

  if (linkFormat === 'href-only') {
    return target
  }

  if (linkFormat === 'text-only') {
    return label
  }

  return label.trim() === '' ? target : `${label} (${target})`
}

const nextListMarker = (stack: OpenElement[], bullet: string, value?: number): string => {
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    const element = stack[index]
    if (element?.tag === 'ul') return bullet
    if (element?.tag === 'ol') {
      if (element.nextNumber === undefined) return bullet
      // `<li value>` sets this item's number, and the following items count on from it.
      const number = value ?? element.nextNumber
      element.nextNumber = number + 1
      return `${number}.`
    }
  }
  return bullet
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
  // <pre> content keeps its whitespace, so it is held out of the collapsing pass.
  const preformatted: string[] = []
  let preDepth = 0

  for (const token of tokenizeHtml(html)) {
    // `</head>` is optional in HTML, so `<body>` itself closes an open head.
    if (token.type === 'tag' && !token.closing && token.name === 'body') {
      const headIndex = stack.findIndex((element) => element.tag === 'head')
      if (headIndex >= 0) stack.length = headIndex
    }
    const parentSkipped = stack.at(-1)?.skipped ?? false

    if (token.type === 'text') {
      // Outside <pre>, HTML renders any whitespace run, newlines included, as one space.
      if (!parentSkipped) text += preDepth > 0 ? token.raw : token.raw.replace(/[ \t\n\r\f]+/g, ' ')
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

      if (element?.preStart !== undefined) {
        preDepth -= 1
        if (preDepth === 0) {
          // HTML drops one newline right after <pre>, and a final newline adds no line.
          const content = text
            .slice(element.preStart)
            .replace(/^\r?\n/, '')
            .replace(/\r?\n$/, '')
          text = `${text.slice(0, element.preStart)}${markers.preformatted(preformatted.length)}\n\n`
          preformatted.push(decodeHtmlEntities(content).replace(/\u00a0/g, ' '))
          continue
        }
      }

      if (element?.link) {
        const { href, start, contentStart } = element.link
        const sourceLabel = html.slice(contentStart, token.start)
        // Outside <pre> the label's edge whitespace was collapsed to one space in `text`.
        const edge = (raw: number): number => (preDepth > 0 || raw === 0 ? raw : 1)
        const leadingWhitespace = edge(sourceLabel.length - sourceLabel.trimStart().length)
        const trailingWhitespace = edge(sourceLabel.length - sourceLabel.trimEnd().length)
        const label = text.slice(start + leadingWhitespace, text.length - trailingWhitespace)
        text = text.slice(0, start) + formatLink(label, href, resolvedOptions.linkFormat)
      } else if (tag === 'p') {
        text += '\n\n'
      } else if (tag === 'div' || tag === 'tr') {
        text += '\n'
      } else if (tag === 'td' || tag === 'th') {
        // Adjacent cells are separate words; a trailing space is trimmed at line ends.
        text += ' '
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

    // Numbers carry meaning in ordered steps. A reversed list counts down from a total that
    // is not known yet, so it keeps bullets.
    if (!skipped && tag === 'ol' && !hasAttribute(attributes, 'reversed')) {
      const start = Number.parseInt(readAttribute(attributes, 'start') ?? '', 10)
      element.nextNumber = Number.isSafeInteger(start) ? start : 1
    }
    if (!skipped && tag === 'a') {
      const href = readAttribute(attributes, 'href')
      if (href !== undefined) element.link = { href, start: text.length, contentStart: token.end }
    }
    if (!token.selfClosing && !VOID_TAGS.has(tag)) {
      stack.push(element)
      if (!skipped && tag === 'pre') {
        if (preDepth === 0) text += '\n\n'
        element.preStart = text.length
        preDepth += 1
      }
    }
    if (skipped) continue

    if (tag === 'div' && text !== '' && !text.endsWith('\n')) {
      // A block starts on its own line, e.g. after the last item of a list.
      text += '\n'
    } else if (tag === 'hr') {
      text += `\n${resolvedOptions.hrSeparator}\n`
    } else if (tag === 'br') {
      text += '\n'
    } else if (tag === 'li') {
      const value = Number.parseInt(readAttribute(attributes, 'value') ?? '', 10)
      text += `\n${nextListMarker(stack, resolvedOptions.listBullet, Number.isSafeInteger(value) ? value : undefined)} `
    } else if (tag === 'img') {
      text += formatImage(attributes, resolvedOptions.includeImageAlt)
    } else if (heading) {
      text += `\n\n${markers.start}`
    }
  }

  const collapsed = collapseWhitespace(decodeHtmlEntities(text))
  const cased =
    resolvedOptions.headingStyle === 'uppercase'
      ? collapsed.replace(markers.pattern, (_match, heading: string) => heading.toUpperCase())
      : collapsed

  return markers
    .strip(cased)
    .replace(
      markers.preformattedPattern,
      (_match, index: string) => preformatted[Number(index)] ?? '',
    )
}
