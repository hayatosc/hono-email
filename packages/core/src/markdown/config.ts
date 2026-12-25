import { defaultSchema, type Schema } from 'hast-util-sanitize'

import type { MarkdownStyleKey } from '.'

export const DEFAULT_MARKDOWN_STYLES: Record<MarkdownStyleKey, Record<string, string>> = {
  a: {
    color: '#2563eb',
    'text-decoration': 'underline',
  },
  blockquote: {
    margin: '16px 0',
    padding: '0 0 0 16px',
    color: '#475569',
    'border-left': '4px solid #cbd5e1',
  },
  code: {
    'font-family': 'ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace',
  },
  codeInline: {
    'font-family': 'ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace',
    'background-color': '#f1f5f9',
    padding: '2px 4px',
    'border-radius': '4px',
  },
  h1: {
    margin: '0 0 16px',
    'font-size': '30px',
    'line-height': '36px',
  },
  h2: {
    margin: '0 0 16px',
    'font-size': '24px',
    'line-height': '32px',
  },
  h3: {
    margin: '0 0 12px',
    'font-size': '20px',
    'line-height': '28px',
  },
  h4: {
    margin: '0 0 12px',
    'font-size': '18px',
    'line-height': '24px',
  },
  h5: {
    margin: '0 0 8px',
    'font-size': '16px',
    'line-height': '22px',
  },
  h6: {
    margin: '0 0 8px',
    'font-size': '14px',
    'line-height': '20px',
  },
  img: {
    display: 'block',
    'max-width': '100%',
  },
  li: {
    margin: '0 0 8px',
  },
  ol: {
    margin: '0 0 16px',
    padding: '0 0 0 24px',
  },
  p: {
    margin: '0 0 16px',
  },
  pre: {
    margin: '0 0 16px',
    padding: '12px',
    overflow: 'auto',
    'background-color': '#f8fafc',
    'border-radius': '6px',
  },
  table: {
    width: '100%',
    'margin-bottom': '16px',
    'border-collapse': 'collapse',
  },
  tbody: {},
  td: {
    padding: '8px',
    border: '1px solid #cbd5e1',
    'vertical-align': 'top',
  },
  th: {
    padding: '8px',
    border: '1px solid #cbd5e1',
    'vertical-align': 'top',
    'text-align': 'left',
    'background-color': '#f8fafc',
  },
  thead: {},
  tr: {},
  ul: {
    margin: '0 0 16px',
    padding: '0 0 0 24px',
  },
}

export const DEFAULT_CONTAINER_STYLE = {
  color: '#0f172a',
  'font-size': '14px',
  'line-height': '24px',
}

const SAFE_MARKDOWN_TAGS = [
  'a',
  'b',
  'blockquote',
  'br',
  'code',
  'div',
  'em',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'i',
  'img',
  'li',
  'ol',
  'p',
  'pre',
  's',
  'small',
  'span',
  'strong',
  'table',
  'tbody',
  'td',
  'th',
  'thead',
  'tr',
  'u',
  'ul',
] as const

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)]

// GFM's generated classes have no email styles and are absent from Tailwind artifacts.
export const isGeneratorClass = (tagName: string, token: string): boolean => {
  switch (tagName.toLowerCase()) {
    case 'code':
      return token.startsWith('language-')
    case 'a':
      return token === 'data-footnote-backref'
    case 'ul':
    case 'ol':
      return token === 'contains-task-list'
    case 'li':
      return token === 'task-list-item'
    case 'section':
      return token === 'footnotes'
    case 'h2':
      return token === 'sr-only'
    default:
      return false
  }
}

export const MARKDOWN_SANITIZE_SCHEMA: Schema = {
  ...defaultSchema,
  tagNames: unique([...(defaultSchema.tagNames ?? []), ...SAFE_MARKDOWN_TAGS]),
  attributes: {
    ...defaultSchema.attributes,
    '*': unique([...(defaultSchema.attributes?.['*'] ?? []), 'align']),
    a: unique([...(defaultSchema.attributes?.a ?? []), 'name', 'target', 'rel', 'title']),
    img: unique([...(defaultSchema.attributes?.img ?? []), 'alt', 'title', 'width', 'height']),
    table: unique([
      ...(defaultSchema.attributes?.table ?? []),
      'align',
      'width',
      'cellpadding',
      'cellspacing',
      'border',
      'role',
    ]),
    td: unique([...(defaultSchema.attributes?.td ?? []), 'align', 'colspan', 'rowspan']),
    th: unique([...(defaultSchema.attributes?.th ?? []), 'align', 'colspan', 'rowspan']),
  },
  protocols: {
    ...defaultSchema.protocols,
    href: unique([...(defaultSchema.protocols?.href ?? []), 'tel']),
    // cid: references inline attachments, the library's recommended way to embed images.
    src: unique([...(defaultSchema.protocols?.src ?? []), 'cid']),
  },
}

export const SANITIZE_CLOBBER_PREFIX: string = defaultSchema.clobberPrefix ?? 'user-content-'
