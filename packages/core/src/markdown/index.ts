import type { JSX } from 'hono/jsx'
import { HTMLRewriter } from 'htmlrewriter'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import rehypeStringify from 'rehype-stringify'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { unified } from 'unified'

import { mergeStyleAttributes, normalizeStyleObject } from '../style'

type MarkdownStyleKey =
  | 'a'
  | 'blockquote'
  | 'code'
  | 'codeInline'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4'
  | 'h5'
  | 'h6'
  | 'img'
  | 'li'
  | 'ol'
  | 'p'
  | 'pre'
  | 'table'
  | 'tbody'
  | 'td'
  | 'th'
  | 'thead'
  | 'tr'
  | 'ul'

/**
 * Inline style overrides for Markdown-generated elements.
 *
 * @property h1 - Style override for rendered `h1` elements.
 * @property p - Style override for rendered paragraphs.
 * @property codeInline - Style override for inline code.
 *
 * @example
 * ```tsx
 * <Markdown markdownCustomStyles={{ h1: { color: '#111827' } }}>
 *   {`# Welcome`}
 * </Markdown>
 * ```
 */
export type MarkdownCustomStyles = Partial<Record<MarkdownStyleKey, JSX.CSSProperties>>

/**
 * Class name overrides for Markdown-generated elements.
 *
 * @property h1 - Class name for rendered `h1` elements.
 * @property p - Class name for rendered paragraphs.
 * @property codeInline - Class name for inline code.
 *
 * @example
 * ```tsx
 * <Markdown
 *   markdownStyleMode="tailwind"
 *   markdownCustomClassNames={{ h1: 'text-2xl font-semibold' }}
 * >
 *   {`# Welcome`}
 * </Markdown>
 * ```
 */
export type MarkdownCustomClassNames = Partial<Record<MarkdownStyleKey, string>>

/**
 * Controls whether Markdown defaults are applied as inline styles or Tailwind class names.
 *
 * @remarks
 * `tailwind` mode must be rendered inside `<Tailwind>`.
 *
 * @example
 * ```tsx
 * <Tailwind>
 *   <Markdown markdownStyleMode="tailwind">{`# Welcome`}</Markdown>
 * </Tailwind>
 * ```
 */
export type MarkdownStyleMode = 'inline' | 'tailwind'
export const MARKDOWN_TAILWIND_PARENT_REQUIRED_ATTRIBUTE_NAME =
  'data-hono-email-markdown-tailwind-parent-required'
export const MARKDOWN_TAILWIND_PARENT_REQUIRED_ERROR_MESSAGE =
  '<Markdown markdownStyleMode="tailwind"> requires a <Tailwind> parent. Wrap it in <Tailwind> so markdown classes can be converted to email-safe inline styles.'

/**
 * Options used by `<Markdown>` and the Markdown renderer.
 *
 * @property markdownContainerClassName - Class name applied to the generated Markdown container.
 * @property markdownContainerStyles - Inline styles applied to the generated Markdown container.
 * @property markdownCustomClassNames - Class names applied to generated Markdown elements.
 * @property markdownCustomStyles - Inline styles applied to generated Markdown elements.
 * @property markdownStyleMode - Style output mode. Defaults to `inline`.
 * @property sanitize - Sanitize Markdown HTML. Defaults to `true`.
 *
 * @example
 * ```tsx
 * <Markdown
 *   markdownContainerStyles={{ padding: '12px' }}
 *   sanitize
 * >
 *   {`**Hello**`}
 * </Markdown>
 * ```
 */
export type MarkdownRenderOptions = {
  markdownContainerStyles?: JSX.CSSProperties
  markdownContainerClassName?: string
  markdownCustomStyles?: MarkdownCustomStyles
  markdownCustomClassNames?: MarkdownCustomClassNames
  markdownStyleMode?: MarkdownStyleMode
  /**
   * Whether to sanitize the rendered HTML. Defaults to `true`.
   *
   * @warning Setting this to `false` allows arbitrary HTML in the Markdown source
   * to pass through unsanitized. This can lead to XSS vulnerabilities if the
   * Markdown content comes from untrusted sources. Only disable sanitization
   * if you fully trust the input.
   */
  sanitize?: boolean
}

const DEFAULT_MARKDOWN_STYLES: Record<MarkdownStyleKey, Record<string, string>> = {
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

const DEFAULT_CONTAINER_STYLE = {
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
// remark-gfm and remark-rehype mark fenced code, task lists and footnotes with classes
// that have no CSS in email. Inside <Tailwind> they would fail as classes missing from
// the artifact, so they are removed from the elements they are generated on.
const isGeneratorClass = (tagName: string, token: string): boolean => {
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

const classNameTokens = (className?: string): string[] =>
  (className ?? '')
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token !== '')

const mergeClassAttributes = (
  existingClassName: string | undefined,
  additionalClassName: string | undefined,
): string | undefined => {
  const mergedTokens = unique([
    ...classNameTokens(existingClassName),
    ...classNameTokens(additionalClassName),
  ])

  return mergedTokens.length > 0 ? mergedTokens.join(' ') : undefined
}

const MARKDOWN_SANITIZE_SCHEMA = {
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

const SANITIZE_CLOBBER_PREFIX = defaultSchema.clobberPrefix ?? 'user-content-'

const TASK_CHECKED_TEXT = '\u2611'
const TASK_UNCHECKED_TEXT = '\u2610'

const normalizeSanitizedMarkdownHtml = async (html: string): Promise<string> =>
  new HTMLRewriter()
    .on('a', {
      element(el) {
        const href = el.getAttribute('href')
        // The sanitizer keeps whitespace-only hrefs, which strict validation rejects as missing.
        if (!href?.trim()) {
          el.removeAndKeepContent()
          return
        }
        // The sanitizer prefixes every id and name, even ones that already carry the prefix,
        // so every in-document link must follow. A bare `#` targets the top, not an id.
        if (href.startsWith('#') && href !== '#') {
          el.setAttribute('href', `#${SANITIZE_CLOBBER_PREFIX}${href.slice(1)}`)
        }
      },
    })
    .on('img', {
      element(el) {
        if (!el.getAttribute('src')) {
          el.remove()
        }
      },
    })
    // Strict mode rejects <input>; the sanitizer only lets checkbox inputs through
    // (GFM task lists), so render their state as text instead.
    .on('input', {
      element(el) {
        el.replace(el.hasAttribute('checked') ? TASK_CHECKED_TEXT : TASK_UNCHECKED_TEXT)
      },
    })
    // Strict mode rejects <picture>/<source>; the nested <img> is the fallback every client renders.
    .on('picture', {
      element(el) {
        el.removeAndKeepContent()
      },
    })
    .on('source', {
      element(el) {
        el.remove()
      },
    })
    .transform(new Response(html))
    .text()

export const renderMarkdownHtml = async (
  markdown: string,
  options: MarkdownRenderOptions = {},
): Promise<string> => {
  const styleMode = options.markdownStyleMode ?? 'inline'
  const requiresTailwindParent = styleMode === 'tailwind'
  const sanitize = options.sanitize !== false
  const htmlSource = !sanitize
    ? String(
        await unified()
          .use(remarkParse)
          .use(remarkGfm)
          .use(remarkRehype, { allowDangerousHtml: true })
          .use(rehypeRaw)
          .use(rehypeStringify)
          .process(markdown),
      )
    : await normalizeSanitizedMarkdownHtml(
        String(
          await unified()
            .use(remarkParse)
            .use(remarkGfm)
            .use(remarkRehype, { allowDangerousHtml: true, clobberPrefix: '' })
            .use(rehypeRaw)
            .use(rehypeSanitize, MARKDOWN_SANITIZE_SCHEMA)
            .use(rehypeStringify)
            .process(markdown),
        ),
      )

  const s = options.markdownCustomStyles
  const classNames = options.markdownCustomClassNames ?? {}
  const mergeStyle = (key: MarkdownStyleKey): Record<string, string> => ({
    ...(styleMode === 'inline' ? DEFAULT_MARKDOWN_STYLES[key] : {}),
    ...normalizeStyleObject(s?.[key]),
  })
  const styles: Record<MarkdownStyleKey, Record<string, string>> = {
    a: mergeStyle('a'),
    blockquote: mergeStyle('blockquote'),
    code: mergeStyle('code'),
    codeInline: mergeStyle('codeInline'),
    h1: mergeStyle('h1'),
    h2: mergeStyle('h2'),
    h3: mergeStyle('h3'),
    h4: mergeStyle('h4'),
    h5: mergeStyle('h5'),
    h6: mergeStyle('h6'),
    img: mergeStyle('img'),
    li: mergeStyle('li'),
    ol: mergeStyle('ol'),
    p: mergeStyle('p'),
    pre: mergeStyle('pre'),
    table: mergeStyle('table'),
    tbody: mergeStyle('tbody'),
    td: mergeStyle('td'),
    th: mergeStyle('th'),
    thead: mergeStyle('thead'),
    tr: mergeStyle('tr'),
    ul: mergeStyle('ul'),
  }

  const containerStyle = mergeStyleAttributes(undefined, {
    ...(styleMode === 'inline' ? DEFAULT_CONTAINER_STYLE : {}),
    ...normalizeStyleObject(options.markdownContainerStyles),
  })
  const containerClassName = options.markdownContainerClassName

  const applyStyle = (
    el: { getAttribute(n: string): string | null; setAttribute(n: string, v: string): void },
    style: Record<string, string>,
  ) => {
    if (Object.keys(style).length === 0) {
      return
    }

    el.setAttribute('style', mergeStyleAttributes(el.getAttribute('style') ?? undefined, style))
  }
  const applyClassName = (
    el: { getAttribute(n: string): string | null; setAttribute(n: string, v: string): void },
    className: string | undefined,
  ) => {
    const mergedClassName = mergeClassAttributes(el.getAttribute('class') ?? undefined, className)
    if (mergedClassName) {
      el.setAttribute('class', mergedClassName)
    }
  }

  // A GFM column alignment (`:-:`) arrives as `align`, which any CSS `text-align`, such as
  // the default left alignment of `th`, would override.
  const columnAlignment = (el: { getAttribute(n: string): string | null }) => {
    const align = el.getAttribute('align')?.trim().toLowerCase()
    return align === 'left' || align === 'center' || align === 'right'
      ? { 'text-align': align }
      : {}
  }

  let insidePre = false
  let divDepth = 0

  return new HTMLRewriter()
    .on('*', {
      element(el) {
        const className = el.getAttribute('class')
        if (className === null) return
        const kept = className
          .split(/\s+/)
          .filter((token) => token !== '' && !isGeneratorClass(el.tagName, token))
        if (kept.length === 0) el.removeAttribute('class')
        else el.setAttribute('class', kept.join(' '))
      },
    })
    .on('div', {
      element(el) {
        divDepth++
        if (divDepth === 1) {
          if (requiresTailwindParent) {
            el.setAttribute(MARKDOWN_TAILWIND_PARENT_REQUIRED_ATTRIBUTE_NAME, 'true')
          }
          if (containerStyle !== '') {
            el.setAttribute('style', containerStyle)
          }
          applyClassName(el, containerClassName)
        }
        el.onEndTag(() => {
          divDepth--
        })
      },
    })
    .on('a', {
      element(el) {
        applyStyle(el, styles.a)
        applyClassName(el, classNames.a)
      },
    })
    .on('blockquote', {
      element(el) {
        applyStyle(el, styles.blockquote)
        applyClassName(el, classNames.blockquote)
      },
    })
    .on('h1', {
      element(el) {
        applyStyle(el, styles.h1)
        applyClassName(el, classNames.h1)
      },
    })
    .on('h2', {
      element(el) {
        applyStyle(el, styles.h2)
        applyClassName(el, classNames.h2)
      },
    })
    .on('h3', {
      element(el) {
        applyStyle(el, styles.h3)
        applyClassName(el, classNames.h3)
      },
    })
    .on('h4', {
      element(el) {
        applyStyle(el, styles.h4)
        applyClassName(el, classNames.h4)
      },
    })
    .on('h5', {
      element(el) {
        applyStyle(el, styles.h5)
        applyClassName(el, classNames.h5)
      },
    })
    .on('h6', {
      element(el) {
        applyStyle(el, styles.h6)
        applyClassName(el, classNames.h6)
      },
    })
    .on('img', {
      element(el) {
        applyStyle(el, styles.img)
        applyClassName(el, classNames.img)
      },
    })
    .on('li', {
      element(el) {
        applyStyle(el, styles.li)
        applyClassName(el, classNames.li)
      },
    })
    .on('ol', {
      element(el) {
        applyStyle(el, styles.ol)
        applyClassName(el, classNames.ol)
      },
    })
    .on('p', {
      element(el) {
        applyStyle(el, styles.p)
        applyClassName(el, classNames.p)
      },
    })
    .on('pre', {
      element(el) {
        applyStyle(el, styles.pre)
        applyClassName(el, classNames.pre)
        insidePre = true
        el.onEndTag(() => {
          insidePre = false
        })
      },
    })
    .on('code', {
      element(el) {
        applyStyle(el, insidePre ? styles.code : styles.codeInline)
        applyClassName(el, insidePre ? classNames.code : classNames.codeInline)
      },
    })
    .on('table', {
      element(el) {
        applyStyle(el, styles.table)
        applyClassName(el, classNames.table)
      },
    })
    .on('tbody', {
      element(el) {
        applyStyle(el, styles.tbody)
        applyClassName(el, classNames.tbody)
      },
    })
    .on('td', {
      element(el) {
        applyStyle(el, { ...styles.td, ...columnAlignment(el) })
        applyClassName(el, classNames.td)
      },
    })
    .on('th', {
      element(el) {
        applyStyle(el, { ...styles.th, ...columnAlignment(el) })
        applyClassName(el, classNames.th)
      },
    })
    .on('thead', {
      element(el) {
        applyStyle(el, styles.thead)
        applyClassName(el, classNames.thead)
      },
    })
    .on('tr', {
      element(el) {
        applyStyle(el, styles.tr)
        applyClassName(el, classNames.tr)
      },
    })
    .on('ul', {
      element(el) {
        applyStyle(el, styles.ul)
        applyClassName(el, classNames.ul)
      },
    })
    .transform(new Response(`<div>${htmlSource}</div>`))
    .text()
}
