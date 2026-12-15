import { transformTextOutsideSkips } from './walk'

const SKIP_TAGS = new Set(['pre', 'code', 'style', 'script', 'textarea'])

// Only ASCII whitespace collapses in HTML; `\s` would also turn U+00A0 (no-break space)
// and U+3000 (ideographic space) into an ordinary space.
const WHITESPACE_RUN_PATTERN = /[ \t\n\f\r]+/g

const collapseWhitespace = (text: string): string => text.replace(WHITESPACE_RUN_PATTERN, ' ')

/**
 * Minifies HTML by collapsing insignificant whitespace.
 *
 * Whitespace runs in text nodes are collapsed to a single space. Content inside
 * `pre`, `code`, `style`, `script`, `textarea`, conditional comments, and the
 * preview block is preserved.
 *
 * @param html - HTML to minify.
 * @returns Minified HTML.
 */
export const minifyHtml = (html: string): string =>
  transformTextOutsideSkips(html, { skipTags: SKIP_TAGS, transform: collapseWhitespace })
