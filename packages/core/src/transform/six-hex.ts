import { collectCssDeclarations } from '../css/csstree'
import { rawTextElement, tokenizeHtml, type HtmlTagToken } from '../html-tokenizer'

// String literals (`content: "Order #123"`) and character references (`&#160;` in a style
// attribute) are matched first so the text and digits inside them are not read as colors.
const SHORT_HEX_OR_URL_PATTERN =
  /url\([^)]*\)|"(?:[^"\\\n]|\\[\s\S])*"|'(?:[^'\\\n]|\\[\s\S])*'|&#x?[0-9a-f]+;?|#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])(?![0-9a-fA-F])/gi
// Matches one attribute at a time so quoted values are consumed whole and a
// `style=` inside another attribute's value (or `data-style=`) is never treated as style.
const ATTRIBUTE_PATTERN = /([^\s"'=<>/]+)(\s*=\s*)?("[^"]*"|'[^']*'|[^\s"'=<>`]+)?/g

/**
 * Expands three-digit hex colors to six digits within a CSS string.
 *
 * `url(...)` tokens and quoted strings are skipped so URL hash fragments and text are not
 * mistaken for hex colors.
 *
 * @param css - CSS text to process.
 * @returns CSS with `#abc` rewritten to `#aabbcc`.
 */
export const expandShortHex = (css: string): string =>
  css.replace(SHORT_HEX_OR_URL_PATTERN, (match, red, green, blue) =>
    red ? `#${red}${red}${green}${green}${blue}${blue}` : match,
  )

const expandShortHexInDeclarations = (css: string): string => {
  let declarations
  try {
    declarations = collectCssDeclarations(css)
  } catch {
    // css-tree is tolerant but can still throw on malformed CSS; fall back to
    // the whole-text expansion rather than silently skipping hex colors.
    return expandShortHex(css)
  }

  const replacements = declarations
    .map(({ value, valueStart, valueEnd }) => ({
      value,
      valueStart,
      valueEnd,
      expanded: expandShortHex(value),
    }))
    .filter(({ value, expanded }) => value !== expanded)
    .sort((left, right) => right.valueStart - left.valueStart)

  let result = css
  for (const { valueStart, valueEnd, expanded } of replacements) {
    result = `${result.slice(0, valueStart)}${expanded}${result.slice(valueEnd)}`
  }
  return result
}

const expandStyleAttribute = (value: string): string => {
  const quote = value[0] === '"' || value[0] === "'" ? value[0] : ''
  const css = quote === '' ? value : value.slice(1, -1)
  return `${quote}${expandShortHex(css)}${quote}`
}

const CONDITIONAL_COMMENT_OPEN_PATTERN = /^\s*\[if\b[^\]]*\]>/i
const CONDITIONAL_COMMENT_CLOSE_PATTERN = /<!\s*\[endif\]\s*$/i

const expandTagStyleAttributes = (html: string, token: HtmlTagToken): string => {
  const attributeEnd = token.end - (token.selfClosing ? 2 : 1)
  const attributes = html.slice(token.nameEnd, attributeEnd)
  const expanded = attributes.replace(
    ATTRIBUTE_PATTERN,
    (match, name: string, equals: string | undefined, value: string | undefined) =>
      name.toLowerCase() === 'style' && equals !== undefined && value !== undefined
        ? `${name}${equals}${expandStyleAttribute(value)}`
        : match,
  )
  if (expanded === attributes) return token.raw
  return `${html.slice(token.start, token.nameEnd)}${expanded}${html.slice(attributeEnd, token.end)}`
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
