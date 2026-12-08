import { readAttribute } from '../html-attribute'
import { rawTextElement, tokenizeHtml, type HtmlTagToken, type HtmlToken } from '../html-tokenizer'

const attributeSource = (html: string, token: HtmlTagToken): string =>
  html.slice(token.nameEnd, token.end - (token.selfClosing ? 2 : 1))

const isGeneratedHeadStyle = (html: string, token: HtmlToken): token is HtmlTagToken =>
  token.type === 'tag' &&
  token.name === 'style' &&
  !token.closing &&
  readAttribute(attributeSource(html, token), 'data-hono-email-head') === 'true'

const findTag = (
  tokens: readonly HtmlToken[],
  name: string,
  closing: boolean,
): HtmlTagToken | undefined => {
  for (const token of tokens) {
    if (token.type === 'tag' && token.name === name && token.closing === closing) return token
  }
  return undefined
}

export const relocateHeadStyles = (html: string): string => {
  const tokens = [...tokenizeHtml(html)]
  const blocks: string[] = []
  let body = ''

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (token && isGeneratedHeadStyle(html, token)) {
      const element = rawTextElement(tokens, index)
      const close = tokens[element.closeIndex]
      // An unclosed style runs through EOF. Relocating it would swallow the rest of the document.
      if (close?.type === 'tag' && close.closing && close.name === 'style') {
        let block = token.raw
        for (let cursor = index + 1; cursor <= element.closeIndex; cursor += 1) {
          block += tokens[cursor]?.raw ?? ''
        }
        blocks.push(block)
        index = element.closeIndex
        continue
      }
    }

    body += token?.raw ?? ''
  }

  if (blocks.length === 0) return html

  const joined = blocks.join('')
  const bodyTokens = [...tokenizeHtml(body)]
  const headClose = findTag(bodyTokens, 'head', true)
  if (headClose) return `${body.slice(0, headClose.start)}${joined}${body.slice(headClose.start)}`

  const headOpen = findTag(bodyTokens, 'head', false)
  if (headOpen) return `${body.slice(0, headOpen.end)}${joined}${body.slice(headOpen.end)}`

  const htmlOpen = findTag(bodyTokens, 'html', false)
  if (htmlOpen) {
    return `${body.slice(0, htmlOpen.end)}<head>${joined}</head>${body.slice(htmlOpen.end)}`
  }

  const bodyOpen = findTag(bodyTokens, 'body', false)
  if (bodyOpen) {
    return `${body.slice(0, bodyOpen.start)}<head>${joined}</head>${body.slice(bodyOpen.start)}`
  }

  return `<head>${joined}</head>${body}`
}
