import { DecodingMode, HtmlEntityDecoder } from 'entities'

import { collectCssDeclarations, shortColorOffsets } from '../css/parser'
import { parseAttributePairs } from '../html-attribute'
import { rawTextElement, tokenizeHtml, type HtmlTagToken } from '../html-tokenizer'

const expandColors = (css: string, source: string, offsets?: number[]): string => {
  let result = ''
  let cursor = 0
  for (const index of shortColorOffsets(css)) {
    const start = offsets ? offsets[index] : index
    const end = offsets ? offsets[index + 4] : index + 4
    if (start === undefined || end === undefined) continue
    const digits = css.slice(index + 1, index + 4)
    result += source.slice(cursor, start) + '#' + digits.replace(/./g, '$&$&')
    cursor = end
  }
  return result + source.slice(cursor)
}

/**
 * Expands three-digit hex colors to six digits within a CSS string.
 *
 * `url(...)` tokens and quoted strings are skipped so URL hash fragments and text are not
 * mistaken for hex colors.
 *
 * @param css - CSS text to process.
 * @returns CSS with `#abc` rewritten to `#aabbcc`.
 */
export const expandShortHex = (css: string): string => expandColors(css, css)

const expandShortHexInDeclarations = (css: string): string => {
  let result = ''
  let start = 0
  for (const { value, valueStart, valueEnd } of collectCssDeclarations(css)) {
    const expanded = expandShortHex(value)
    if (expanded === value) continue
    result += css.slice(start, valueStart) + expanded
    start = valueEnd
  }
  return result + css.slice(start)
}

const expandEncodedColors = (source: string): string => {
  if (!source.includes('&')) return expandShortHex(source)

  // CSS token boundaries use decoded characters, but unchanged references retain their source spelling.
  const offsets: number[] = []
  let css = ''
  const decoder = new HtmlEntityDecoder((point) => {
    css += String.fromCodePoint(point)
  })
  for (let index = 0; index < source.length;) {
    offsets[css.length] = index
    if (source[index] === '&') {
      decoder.startEntity(DecodingMode.Attribute)
      const read = decoder.write(source, index + 1)
      const consumed = read < 0 ? decoder.end() : read
      if (consumed > 0) {
        index += consumed
        continue
      }
    }
    css += source.charAt(index++)
  }
  offsets[css.length] = source.length

  return expandColors(css, source, offsets)
}

const CONDITIONAL_COMMENT_OPEN_PATTERN = /^\s*\[if\b[^\]]*\]>/i
const CONDITIONAL_COMMENT_CLOSE_PATTERN = /<!\s*\[endif\]\s*$/i

const expandTagStyleAttributes = (html: string, token: HtmlTagToken): string => {
  const attributeEnd = token.end - (token.selfClosing ? 2 : 1)
  const attributes = html.slice(token.nameEnd, attributeEnd)
  let cursor = token.start
  let result = ''
  for (const { name, value, valueStart } of parseAttributePairs(attributes)) {
    if (name !== 'style' || !value || valueStart === undefined) continue
    const expanded = expandEncodedColors(value)
    if (expanded === value) continue
    const start = token.nameEnd + valueStart
    result += html.slice(cursor, start) + expanded
    cursor = start + value.length
  }
  return result + html.slice(cursor, token.end)
}

const expandConditionalPayload = (raw: string): string => {
  if (!raw.startsWith('<!--')) return raw
  const content = raw.slice('<!--'.length, raw.endsWith('-->') ? -3 : undefined)
  const openMatch = content.match(CONDITIONAL_COMMENT_OPEN_PATTERN)
  if (!openMatch) return raw

  const closeMatch = content.match(CONDITIONAL_COMMENT_CLOSE_PATTERN)
  const payload = content.slice(openMatch[0].length, closeMatch?.index)
  // A revealed conditional (`<!--[if !mso]><!-->`) has no payload; its HTML is a later token.
  if (payload === '' || payload === '<!') return raw

  const expanded = ensureSixHex(payload)
  if (expanded === payload) return raw
  const payloadStart = '<!--'.length + openMatch[0].length
  return `${raw.slice(0, payloadStart)}${expanded}${raw.slice(payloadStart + payload.length)}`
}

export const ensureSixHex = (html: string): string => {
  const tokens = [...tokenizeHtml(html)]
  let result = ''

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (!token) continue

    if (token.type === 'tag' && token.name === 'style' && !token.closing) {
      const element = rawTextElement(tokens, index)
      const close = tokens[element.closeIndex]
      result += token.raw
      result += expandShortHexInDeclarations(element.text)
      if (close?.type === 'tag' && close.closing && close.name === 'style') result += close.raw
      index = element.closeIndex
      continue
    }

    if (token.type === 'tag' && !token.closing) {
      result += expandTagStyleAttributes(html, token)
      continue
    }

    if (token.type === 'comment') {
      result += expandConditionalPayload(token.raw)
      continue
    }

    result += token.raw
  }

  return result
}
