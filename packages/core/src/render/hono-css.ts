import { buildCssArtifact } from '../css/artifact'
import { inlineCssArtifact, wrapGeneratedHeadCss } from '../css/inline'
import { encodeCssWarnings, formatDroppedClassWarning } from '../css/warnings'
import { readAttribute } from '../html-attribute'
import { rawTextElement, tokenizeHtml, type HtmlTagToken, type HtmlToken } from '../html-tokenizer'

const HONO_CSS_STYLE_ID = 'hono-css'
const HONO_CSS_RUNTIME_MARKER = new RegExp(
  `document\\.querySelector\\((["'])#${HONO_CSS_STYLE_ID}\\1\\)\\.textContent\\+=`,
  'i',
)
const HONO_CSS_RUNTIME_CSS = new RegExp(
  `document\\.querySelector\\((["'])#${HONO_CSS_STYLE_ID}\\1\\)\\.textContent\\+=(["'])((?:\\\\[\\s\\S]|(?!\\2)[^\\\\])*)\\2`,
  'i',
)

const HONO_CSS_STYLE_REQUIRED_ERROR_MESSAGE =
  'hono/css styles require <Head><Style /></Head> in hono-email. Import Style from "hono/css" and place it inside <Head>.'
const HONO_CSS_STYLE_HEAD_REQUIRED_ERROR_MESSAGE =
  'The hono/css <Style /> tag must be inside <Head> when rendering with hono-email.'

const attributeSource = (html: string, token: HtmlTagToken): string =>
  html.slice(token.nameEnd, token.end - (token.selfClosing ? 2 : 1))

const headBounds = (tokens: readonly HtmlToken[]): { headOpen: number; headClose: number } => {
  let headOpen = -1
  let headClose = -1
  for (const token of tokens) {
    if (token.type !== 'tag' || token.name !== 'head') continue
    if (!token.closing && headOpen < 0) headOpen = token.start
    if (token.closing && headClose < 0) headClose = token.start
  }
  return { headOpen, headClose }
}

// hono emits JSON.stringify(css), so a double-quoted string is decoded as JSON to cover
// \uXXXX, \b and \f as well.
const decodeHonoCssRuntimeString = (rawCss: string, quote: string): string => {
  if (quote === '"') {
    try {
      const decoded: unknown = JSON.parse(`"${rawCss}"`)
      if (typeof decoded === 'string') return decoded
    } catch {
      // Not valid JSON; fall back to the simple escapes below.
    }
  }
  return decodeSimpleEscapes(rawCss)
}

const decodeSimpleEscapes = (rawCss: string): string =>
  rawCss.replace(/\\(\\|n|r|t|"|')/g, (_match, char: string) => {
    switch (char) {
      case 'n':
        return '\n'
      case 'r':
        return '\r'
      case 't':
        return '\t'
      case '"':
        return '"'
      case "'":
        return "'"
      case '\\':
        return '\\'
      default:
        return char
    }
  })

const appendElement = (tokens: readonly HtmlToken[], index: number, closeIndex: number): string => {
  let raw = ''
  for (let cursor = index; cursor <= closeIndex; cursor += 1) raw += tokens[cursor]?.raw ?? ''
  return raw
}

const extractHonoCssFromHtml = (
  html: string,
): { css: string; foundStyleTag: boolean; html: string; sawRuntimeMarker: boolean } => {
  const tokens = [...tokenizeHtml(html)]
  const { headClose, headOpen } = headBounds(tokens)
  const styleChunks: string[] = []
  const runtimeChunks: string[] = []
  let foundStyleTag = false
  let sawRuntimeMarker = false
  let stripped = ''

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (!token) continue

    if (
      token.type === 'tag' &&
      !token.closing &&
      (token.name === 'style' || token.name === 'script')
    ) {
      const element = rawTextElement(tokens, index)
      if (token.name === 'style') {
        const id = readAttribute(attributeSource(html, token), 'id')
        if (id?.toLowerCase() === HONO_CSS_STYLE_ID) {
          const insideHead =
            headOpen >= 0 && headClose >= 0 && token.start >= headOpen && token.start <= headClose
          if (!insideHead) throw new Error(HONO_CSS_STYLE_HEAD_REQUIRED_ERROR_MESSAGE)
          foundStyleTag = true
          styleChunks.push(element.text)
          index = element.closeIndex
          continue
        }
      }

      if (token.name === 'script' && HONO_CSS_RUNTIME_MARKER.test(element.text)) {
        sawRuntimeMarker = true
        const matched = HONO_CSS_RUNTIME_CSS.exec(element.text)
        if (matched?.[3] !== undefined) {
          runtimeChunks.push(decodeHonoCssRuntimeString(matched[3], matched[2] ?? '"'))
          index = element.closeIndex
          continue
        }
      }

      stripped += appendElement(tokens, index, element.closeIndex)
      index = element.closeIndex
      continue
    }

    stripped += token.raw
  }

  return {
    css: [...styleChunks, ...runtimeChunks].join('\n').trim(),
    foundStyleTag,
    html: stripped,
    sawRuntimeMarker,
  }
}

export const transformHonoCssOutput = async (html: string): Promise<string> => {
  const extracted = extractHonoCssFromHtml(html)

  if (extracted.sawRuntimeMarker && !extracted.foundStyleTag) {
    throw new Error(HONO_CSS_STYLE_REQUIRED_ERROR_MESSAGE)
  }

  const css = extracted.css
  if (css === '') {
    if (extracted.sawRuntimeMarker) {
      throw new Error(HONO_CSS_STYLE_REQUIRED_ERROR_MESSAGE)
    }
    return extracted.html
  }

  const artifact = buildCssArtifact({ css })
  const transformed = await inlineCssArtifact(extracted.html, artifact)

  return `${encodeCssWarnings(transformed.droppedClasses.map(formatDroppedClassWarning))}${wrapGeneratedHeadCss(transformed.headCss)}${transformed.html}`
}
