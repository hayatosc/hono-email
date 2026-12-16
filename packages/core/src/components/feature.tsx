import { raw } from 'hono/html'
import type { PropsWithChildren } from 'hono/jsx'
import type { HtmlEscapedString } from 'hono/utils/html'

import { renderFontStyleTag, type FontProps } from '../font'
import { tokenizeHtml } from '../html-tokenizer'
import {
  renderMarkdownHtml,
  type MarkdownCustomClassNames,
  type MarkdownCustomStyles,
  type MarkdownRenderOptions,
  type MarkdownStyleMode,
} from '../markdown'
import { renderFragmentToHtml } from '../render/html'
import {
  encodeTailwindWarnings,
  transformTailwindHtml,
  type TailwindBuildArtifact,
  wrapGeneratedHeadCss,
} from '../tailwind'
import { protectProcessedTailwindHtml, wrapProcessedTailwindHtml } from '../tailwind/processed'

export type {
  FontProps,
  MarkdownCustomClassNames,
  MarkdownCustomStyles,
  MarkdownStyleMode,
  TailwindBuildArtifact,
}

export const TAILWIND_ARTIFACT_REQUIRED_ERROR_MESSAGE: string =
  '<Tailwind> requires a build artifact. Either:\n' +
  '  1. Use the bundler plugin (@hono-email/tailwind-plugin) — it injects the artifact automatically per email file.\n' +
  '  2. Pass it explicitly: <Tailwind artifact={buildTailwindArtifactFromCss({ css })}>'
export const TAILWIND_ARTIFACT_REQUIRED_TAG_NAME: string =
  'hono-email-internal-tailwind-artifact-required'

type TailwindProps = PropsWithChildren<{
  artifact?: TailwindBuildArtifact
}>

type MarkdownProps = MarkdownRenderOptions & {
  children: string
}

type ConditionalProps = PropsWithChildren<{
  mso?: boolean
  notMso?: boolean
}>

type ColorSchemeValue = 'dark' | 'light' | 'light dark'

type ColorSchemeProps = {
  colorScheme?: ColorSchemeValue
  supportedColorSchemes?: ColorSchemeValue
}

/**
 * Renders `@font-face` and fallback font-family CSS for use inside `<Head>`.
 *
 * @param props - Font declaration props.
 * @returns A `<style>` tag for the font declaration.
 *
 * @example
 * ```tsx
 * <Head>
 *   <Font
 *     fallbackFontFamily={['Arial', 'sans-serif']}
 *     fontFamily="Inter"
 *     webFont={{ url: 'https://example.com/inter.woff2', format: 'woff2' }}
 *   />
 * </Head>
 * ```
 */
export const Font = (props: FontProps): HtmlEscapedString => renderFontStyleTag(props)

/**
 * Applies a Tailwind build artifact to descendant class names.
 * Nested wrappers own their descendants; outer artifacts skip their processed output.
 *
 * @param props - Tailwind wrapper props.
 * @param props.artifact - Build artifact injected by the plugin or passed explicitly.
 * @returns HTML with Tailwind classes converted to inline/head styles.
 *
 * @example
 * ```tsx
 * <Tailwind>
 *   <Body>
 *     <Text className="text-slate-900 px-4">Hello</Text>
 *   </Body>
 * </Tailwind>
 * ```
 */
export const Tailwind = async ({
  artifact,
  children,
}: TailwindProps): Promise<HtmlEscapedString> => {
  if (!artifact) {
    return raw(
      `<${TAILWIND_ARTIFACT_REQUIRED_TAG_NAME} hidden=""></${TAILWIND_ARTIFACT_REQUIRED_TAG_NAME}>`,
    )
  }

  const renderedChildren = await renderFragmentToHtml(<>{children}</>)
  const protectedChildren = protectProcessedTailwindHtml(renderedChildren)
  const transformed = await transformTailwindHtml(protectedChildren.html, artifact, {
    ignoreMissingClass: (className) => className.startsWith('css-'),
  })
  return raw(
    wrapProcessedTailwindHtml(
      `${encodeTailwindWarnings(transformed.warnings)}${wrapGeneratedHeadCss(transformed.headCss)}${protectedChildren.restore(transformed.html)}`,
    ),
  )
}

/**
 * Converts Markdown into sanitized email-friendly HTML.
 *
 * @param props - Markdown render options and Markdown string children.
 * @param props.children - Markdown source.
 * @returns Rendered Markdown HTML.
 *
 * @example
 * ```tsx
 * <Markdown
 *   markdownCustomStyles={{ h1: { color: '#111827' } }}
 * >{`
 * # Welcome
 *
 * Thanks for joining.
 * `}</Markdown>
 * ```
 */
export const Markdown = async ({
  children,
  markdownContainerClassName,
  markdownContainerStyles,
  markdownCustomClassNames,
  markdownCustomStyles,
  markdownStyleMode,
  sanitize,
}: MarkdownProps): Promise<HtmlEscapedString> =>
  raw(
    await renderMarkdownHtml(children, {
      ...(markdownContainerClassName !== undefined ? { markdownContainerClassName } : {}),
      ...(markdownContainerStyles !== undefined ? { markdownContainerStyles } : {}),
      ...(markdownCustomClassNames !== undefined ? { markdownCustomClassNames } : {}),
      ...(markdownCustomStyles !== undefined ? { markdownCustomStyles } : {}),
      ...(markdownStyleMode !== undefined ? { markdownStyleMode } : {}),
      ...(sanitize !== undefined ? { sanitize } : {}),
    }),
  )

const MSO_OPEN = '<!--[if mso]>'
const MSO_CLOSE = '<![endif]-->'
const NOT_MSO_OPEN = '<!--[if !mso]><!-->'
const NOT_MSO_CLOSE = '<!--<![endif]-->'

// A comment ends at the first `-->`, so a nested conditional (e.g. from LinkButton) would
// close the outer one early. Inside a branch the condition is already decided: a nested
// block with the same condition is unwrapped and one with the opposite condition dropped.
// Any other comment inside an mso branch would also end it early. A plain comment is
// invisible anyway and is dropped; another conditional is moved out of the branch and
// combined with it, since conditional expressions support `&`.
const flattenCommentInsideMso = (comment: string): string => {
  const condition = /^<!--\[if ([^\]]+)\]>/.exec(comment)
  if (condition === null || !comment.endsWith(MSO_CLOSE)) return ''
  const payload = comment.slice(condition[0].length, -MSO_CLOSE.length)
  return `${MSO_CLOSE}<!--[if (mso)&(${condition[1]})]>${payload}${MSO_CLOSE}${MSO_OPEN}`
}

const flattenNestedConditionals = (html: string, insideMso: boolean): string => {
  let output = ''
  let insideNotMso = false
  for (const token of tokenizeHtml(html)) {
    if (token.type === 'comment' && token.raw === NOT_MSO_OPEN) {
      insideNotMso = true
    } else if (token.type === 'comment' && token.raw === NOT_MSO_CLOSE) {
      insideNotMso = false
    } else if (insideMso && insideNotMso) {
      continue
    } else if (
      token.type === 'comment' &&
      token.raw.startsWith(MSO_OPEN) &&
      token.raw.endsWith(MSO_CLOSE)
    ) {
      if (insideMso) output += token.raw.slice(MSO_OPEN.length, -MSO_CLOSE.length)
    } else if (insideMso && token.type === 'comment') {
      output += flattenCommentInsideMso(token.raw)
    } else {
      output += token.raw
    }
  }
  return output
}

/**
 * Renders Outlook conditional comment branches.
 *
 * @param props - Conditional rendering props.
 * @param props.mso - Render content inside an Outlook-only conditional comment. Defaults to `true`.
 * @param props.notMso - Render content in a non-Outlook conditional comment.
 * @returns Conditional-comment wrapped HTML.
 *
 * @example
 * ```tsx
 * <Conditional mso>
 *   <Text>This appears in Outlook for Windows.</Text>
 * </Conditional>
 * ```
 */
export const Conditional = async ({
  children,
  mso,
  notMso,
}: ConditionalProps): Promise<HtmlEscapedString> => {
  const renderedChildren = await renderFragmentToHtml(<>{children}</>)

  if (notMso) {
    return raw(
      `<!--[if !mso]><!-->${flattenNestedConditionals(renderedChildren, false)}<!--<![endif]-->`,
    )
  }

  if (mso === false) {
    return raw(renderedChildren)
  }

  return raw(`<!--[if mso]>${flattenNestedConditionals(renderedChildren, true)}<![endif]-->`)
}

/**
 * Declares supported light and dark color schemes for email clients.
 *
 * @param props - Color scheme props.
 * @param props.colorScheme - Declared color scheme. Defaults to `light dark`.
 * @param props.supportedColorSchemes - Supported schemes meta value. Defaults to `colorScheme`.
 * @returns Meta and style tags for color-scheme support.
 *
 * @example
 * ```tsx
 * <Head>
 *   <ColorScheme colorScheme="light dark" />
 * </Head>
 * ```
 */
export const ColorScheme = ({
  colorScheme = 'light dark',
  supportedColorSchemes = colorScheme,
}: ColorSchemeProps): HtmlEscapedString | Promise<HtmlEscapedString> => (
  <>
    <meta name="color-scheme" content={colorScheme} />
    <meta name="supported-color-schemes" content={supportedColorSchemes} />
    <style>{`:root { color-scheme: ${colorScheme}; supported-color-schemes: ${supportedColorSchemes}; }`}</style>
  </>
)
