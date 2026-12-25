import type { Element, ElementContent, Properties } from 'hast'
import { raw } from 'hast-util-raw'
import { sanitize } from 'hast-util-sanitize'
import { toHtml } from 'hast-util-to-html'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { toHast } from 'mdast-util-to-hast'
import { gfm } from 'micromark-extension-gfm'

import {
  MARKDOWN_TAILWIND_PARENT_REQUIRED_ATTRIBUTE_NAME,
  type MarkdownRenderOptions,
  type MarkdownStyleKey,
} from '.'
import { mergeStyleAttributes, normalizeStyleObject } from '../style'
import {
  DEFAULT_CONTAINER_STYLE,
  DEFAULT_MARKDOWN_STYLES,
  isGeneratorClass,
  MARKDOWN_SANITIZE_SCHEMA,
  SANITIZE_CLOBBER_PREFIX,
} from './config'

const hasDefaultStyle = (name: string): name is MarkdownStyleKey =>
  Object.hasOwn(DEFAULT_MARKDOWN_STYLES, name)

const addClasses = (properties: Properties, className?: string) => {
  if (!className?.trim()) return
  properties.className = [
    ...new Set([...(properties.className ?? []), ...className.trim().split(/\s+/)]),
  ]
}

const styleElement = (element: Element, inPre: boolean, options: MarkdownRenderOptions) => {
  const { tagName, properties } = element
  if (properties.className) {
    const kept = properties.className.filter((token) => !isGeneratorClass(tagName, token))
    if (kept.length) properties.className = kept
    else delete properties.className
  }
  const key = tagName === 'code' && !inPre ? 'codeInline' : tagName
  if (!hasDefaultStyle(key)) return
  const style = {
    ...(options.markdownStyleMode === 'tailwind' ? {} : DEFAULT_MARKDOWN_STYLES[key]),
    ...normalizeStyleObject(options.markdownCustomStyles?.[key]),
  }
  // Inline text-align overrides GFM's align attribute, including on header cells.
  if (tagName === 'td' || tagName === 'th') {
    const align = properties.align?.trim().toLowerCase()
    if (align === 'left' || align === 'center' || align === 'right') style['text-align'] = align
  }
  if (Object.keys(style).length) properties.style = mergeStyleAttributes(properties.style, style)
  addClasses(properties, options.markdownCustomClassNames?.[key])
}

const formatChildren = (
  children: ElementContent[],
  options: MarkdownRenderOptions,
  inPre = false,
): ElementContent[] =>
  children.flatMap((node): ElementContent[] => {
    if (node.type !== 'element') return [node]
    const { tagName, properties } = node
    node.children = formatChildren(node.children, options, inPre || tagName === 'pre')
    if (options.sanitize !== false) {
      if (tagName === 'source' || (tagName === 'img' && !properties.src)) return []
      if (tagName === 'picture') return node.children
      if (tagName === 'input') {
        // Only checkboxes survive sanitization; email clients cannot render form controls reliably.
        return [{ type: 'text', value: properties.checked ? '☑' : '☐' }]
      }
      if (tagName === 'a') {
        const href = properties.href
        if (!href?.trim()) return node.children
        // Sanitization prefixes every id, even one that already carries the prefix.
        if (href.startsWith('#') && href !== '#') {
          properties.href = `#${SANITIZE_CLOBBER_PREFIX}${href.slice(1)}`
        }
      }
    }
    styleElement(node, inPre, options)
    return [node]
  })

export const renderMarkdownHtml = (markdown: string, options: MarkdownRenderOptions): string => {
  const mdast = fromMarkdown(markdown, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  })
  const shouldSanitize = options.sanitize !== false
  const parsed = raw(
    toHast(mdast, {
      allowDangerousHtml: true,
      ...(shouldSanitize ? { clobberPrefix: '' } : {}),
    }),
  )
  const tree = shouldSanitize ? sanitize(parsed, MARKDOWN_SANITIZE_SCHEMA) : parsed
  if (tree.type !== 'root') throw new TypeError('Expected a Markdown document root.')

  const tailwind = options.markdownStyleMode === 'tailwind'
  const properties: Properties = {}
  if (tailwind) properties[MARKDOWN_TAILWIND_PARENT_REQUIRED_ATTRIBUTE_NAME] = 'true'
  const style = mergeStyleAttributes(undefined, {
    ...(tailwind ? {} : DEFAULT_CONTAINER_STYLE),
    ...normalizeStyleObject(options.markdownContainerStyles),
  })
  if (style) properties.style = style
  addClasses(properties, options.markdownContainerClassName)
  return toHtml({
    type: 'element',
    tagName: 'div',
    properties,
    children: formatChildren(
      tree.children.filter((child) => child.type !== 'doctype'),
      options,
    ),
  })
}
