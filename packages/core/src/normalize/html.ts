import { tokenizeHtml } from '../html-tokenizer'

const NORMALIZED_TAGS = new Set(['main', 'section', 'article', 'header', 'footer', 'nav', 'aside'])

export const normalizeHtml = (html: string): string => {
  let normalized = ''

  for (const token of tokenizeHtml(html)) {
    if (token.type === 'tag' && NORMALIZED_TAGS.has(token.name)) {
      const slash = token.closing ? '/' : ''
      normalized += `<${slash}div${html.slice(token.nameEnd, token.end)}`
      continue
    }

    normalized += token.raw
  }

  return normalized
}
