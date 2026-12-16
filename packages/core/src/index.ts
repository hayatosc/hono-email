import type { Child } from 'hono/jsx'

import { wrapWithLocaleProvider } from './i18n'

export {
  Body,
  Box,
  Button,
  Card,
  CodeBlock,
  CodeInline,
  Column,
  ColorScheme,
  Conditional,
  Container,
  Flex,
  Font,
  Grid,
  Head,
  Heading,
  Hr,
  Html,
  Img,
  Link,
  LinkButton,
  List,
  ListItem,
  Markdown,
  Preview,
  Row,
  Section,
  Spacer,
  Tailwind,
  Text,
} from './components'
import {
  TAILWIND_ARTIFACT_REQUIRED_ERROR_MESSAGE,
  TAILWIND_ARTIFACT_REQUIRED_TAG_NAME,
} from './components'
import {
  sendEmail as sendEmailWithRender,
  type SendEmailOptions,
  type SendEmailReceipt,
} from './email'
export type {
  ButtonProps,
  FontProps,
  LinkButtonVmlOptions,
  MarkdownCustomClassNames,
  MarkdownCustomStyles,
  MarkdownStyleMode,
  TailwindBuildArtifact,
} from './components'
export type {
  EmailAdapter,
  EmailAddress,
  EmailAttachment,
  EmailAttachmentContent,
  EmailAttachmentDisposition,
  EmailAttachmentEncoding,
  EmailAttachmentLimits,
  EmailDkimOptions,
  EmailEnvelope,
  EmailErrorCategory,
  EmailHeaders,
  EmailMessage,
  EmailMessageDraft,
  EmailSendOptions,
  EmailTransport,
  EmailUnsubscribeOptions,
  FailedSendReceipt,
  SendEmailOptions,
  SendEmailReceipt,
  SuccessfulSendReceipt,
} from './email'
export { formatUnsubscribeHeaders } from './email'
import {
  createMailer as createMailerInternal,
  defineMail,
  isMailable,
  setDefaultEmailRenderer,
  type Mailer,
  type MailerOptions,
} from './mailer'
export { defineMail, isMailable }
export type {
  Mailable,
  MailDefinitionOutput,
  MailRenderContext,
  Mailer,
  MailerOptions,
  RenderDraftOptions,
  RenderMailableOptions,
  SendDraftOptions,
  SendMailableOptions,
} from './mailer'
export type {
  DiagnosticsChannelLike,
  MailEvent,
  MailFailedEvent,
  MailSentEvent,
  MailTelemetryHooks,
} from './telemetry'
export {
  dispatchMailEvent,
  extractMessageRecipients,
  mergeTelemetryHooks,
  publishDiagnostics,
} from './telemetry'
export { LocaleContext, LocaleProvider, useLocale, createTranslator } from './i18n'
export type { LocaleProviderProps } from './i18n'
export { inlineCidImagesAsDataUrls } from './adapter/attachment'
export {
  FallbackAdapter,
  type FallbackAdapterOptions,
  type FallbackEvent,
} from './adapter/fallback'
export {
  withDeliveryRules,
  type DeliveryRulesOptions,
  type InterceptOptions,
} from './adapter/rules'
import { hasAttribute } from './html-attribute'
import { tokenizeHtml } from './html-tokenizer'
import {
  MARKDOWN_TAILWIND_PARENT_REQUIRED_ATTRIBUTE_NAME,
  MARKDOWN_TAILWIND_PARENT_REQUIRED_ERROR_MESSAGE,
} from './markdown'
import { relocateHeadStyles } from './normalize/head-styles'
import { normalizeHtml } from './normalize/html'
import { relocatePreview } from './normalize/preview'
import { transformHonoCssOutput } from './render/hono-css'
import { renderFragmentToHtml } from './render/html'
import { prettyPrintHtml } from './render/pretty'
import { extractTailwindWarnings } from './tailwind'
import { removeTailwindProcessedBoundaries } from './tailwind/processed'
import { minifyHtml } from './transform/minify'
import { preventWidows } from './transform/prevent-widows'
import { ensureSixHex } from './transform/six-hex'
export { buildTailwindArtifactFromCss, collectTailwindClassesFromHtml } from './tailwind'
export type { BuildTailwindArtifactFromCssOptions } from './tailwind'
import { renderPlainText, type PlainTextRenderOptions } from './text'
import type { EmailClient } from './validate/caniemail'
import { validateHtml, validateHtmlSize } from './validate/html'
export {
  GMAIL_HTML_SIZE_LIMIT_BYTES,
  GMAIL_STYLE_SIZE_LIMIT_BYTES,
  validateHtmlSize,
} from './validate/html'

/**
 * Shared HTML render options.
 *
 * @property doctype - Doctype to prepend. Defaults to HTML5.
 * @property pretty - Pretty-print the rendered HTML when `true`. Takes precedence over `minify`.
 * @property minify - Minify the rendered HTML. Defaults to `true`. Ignored when `pretty` is `true`.
 * @property widows - Join the last two words of each text node with `&nbsp;` when `true`.
 * @property strict - Run strict email validation when `true`. Defaults to `true`.
 * @property locale - Email locale string (e.g. 'ja', 'en-US') passed to LocaleContext.
 * @property onWarning - How compatibility warnings are handled. `'warn'` (default) logs to `console.warn`,
 *   `'error'` throws when any warning is collected, `'silent'` suppresses logging, or pass a callback to
 *   receive each warning. Warnings are always available on `RenderResult.warnings`.
 *
 * @example
 * ```tsx
 * const options: BaseRenderOptions = {
 *   doctype: 'xhtml-transitional',
 *   pretty: true,
 * }
 * ```
 */
type BaseRenderOptions = {
  doctype?: 'html5' | 'xhtml-transitional' | false
  pretty?: boolean
  minify?: boolean
  widows?: boolean
  strict?: boolean
  locale?: string | undefined
  onWarning?: WarningHandler
  warningClients?: EmailClient[]
}

/**
 * Controls how compatibility warnings raised during render are handled.
 *
 * - `'warn'`: log each warning with `console.warn` (default)
 * - `'error'`: throw an aggregated error when any warning is collected
 * - `'silent'`: collect warnings without logging
 * - `(warning) => void`: receive each warning (collect, route, or throw)
 */
export type WarningHandler = 'warn' | 'error' | 'silent' | ((warning: string) => void)

/**
 * Options for rendering JSX into HTML and derived plain text.
 *
 * @property text - Plain-text conversion options.
 *
 * @example
 * ```tsx
 * await render(<WelcomeEmail />, {
 *   text: { linkFormat: 'text-only' },
 * })
 * ```
 */
export type RenderOptions = BaseRenderOptions & {
  text?: PlainTextRenderOptions
}

/**
 * HTML email output and the plain-text version generated from it.
 *
 * @property html - Rendered HTML email, including the configured doctype.
 * @property text - Plain-text output derived from the rendered HTML.
 * @property warnings - Compatibility warnings collected during render.
 *
 * @example
 * ```tsx
 * const result: RenderResult = await render(<WelcomeEmail />)
 * console.log(result.html, result.text, result.warnings)
 * ```
 */
export type RenderResult = {
  html: string
  text: string
  warnings: string[]
}

export type { BaseRenderOptions, EmailClient }

const HTML5_DOCTYPE = '<!DOCTYPE html>'
const XHTML_TRANSITIONAL_DOCTYPE =
  '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">'

const resolveDoctype = (doctype: BaseRenderOptions['doctype']): string => {
  if (doctype === false) {
    return ''
  }

  if (doctype === 'xhtml-transitional') {
    return XHTML_TRANSITIONAL_DOCTYPE
  }

  return HTML5_DOCTYPE
}

const dispatchWarnings = (warnings: string[], onWarning: WarningHandler): void => {
  if (warnings.length === 0) {
    return
  }

  if (onWarning === 'silent') {
    return
  }

  if (onWarning === 'error') {
    throw new Error(
      `[hono-email] ${warnings.length} email warning(s):\n${warnings.map((warning) => `- ${warning}`).join('\n')}`,
    )
  }

  if (typeof onWarning === 'function') {
    for (const warning of warnings) {
      onWarning(warning)
    }
    return
  }

  for (const warning of warnings) {
    console.warn(`[hono-email] ${warning}`)
  }
}

const hasTagWithAttribute = (html: string, name: string): boolean => {
  if (!html.includes(name)) return false
  for (const token of tokenizeHtml(html)) {
    if (
      token.type === 'tag' &&
      !token.closing &&
      hasAttribute(html.slice(token.nameEnd, token.end), name)
    ) {
      return true
    }
  }
  return false
}

const renderHtml = async (
  jsx: Child,
  options: BaseRenderOptions = {},
): Promise<{ html: string; warnings: string[] }> => {
  const strict = options.strict ?? true
  const rootElement = wrapWithLocaleProvider(jsx, options.locale)
  let html = removeTailwindProcessedBoundaries(await renderFragmentToHtml(rootElement))
  html = relocateHeadStyles(relocatePreview(normalizeHtml(html)))
  html = relocateHeadStyles(await transformHonoCssOutput(html))

  const tailwindWarnings = extractTailwindWarnings(html)
  html = tailwindWarnings.html

  if (hasTagWithAttribute(html, MARKDOWN_TAILWIND_PARENT_REQUIRED_ATTRIBUTE_NAME)) {
    throw new Error(MARKDOWN_TAILWIND_PARENT_REQUIRED_ERROR_MESSAGE)
  }

  if (html.includes(`<${TAILWIND_ARTIFACT_REQUIRED_TAG_NAME}`)) {
    throw new Error(TAILWIND_ARTIFACT_REQUIRED_ERROR_MESSAGE)
  }

  const warnings = [
    ...tailwindWarnings.warnings,
    ...(strict ? validateHtml(html, options.warningClients ?? []) : []),
  ]

  html = ensureSixHex(html)

  if (options.widows) {
    html = preventWidows(html)
  }

  const doctype = resolveDoctype(options.doctype)

  if (doctype !== '') {
    html = `${doctype}${html}`
  }

  if (options.pretty) {
    html = prettyPrintHtml(html)
  } else if (options.minify !== false) {
    html = minifyHtml(html)
  }

  if (strict) {
    warnings.push(...validateHtmlSize(html))
  }

  const dedupedWarnings = Array.from(new Set(warnings))
  dispatchWarnings(dedupedWarnings, options.onWarning ?? 'warn')

  return { html, warnings: dedupedWarnings }
}

/**
 * Renders a `hono/jsx` email tree into HTML and plain text.
 *
 * @param jsx - Email JSX tree to render.
 * @param options - Render options.
 * @returns Rendered HTML and derived plain text.
 *
 * @example
 * ```tsx
 * const { html, text } = await render(
 *   <Html>
 *     <Body>
 *       <Text>Hello from hono-email.</Text>
 *     </Body>
 *   </Html>,
 * )
 * ```
 */
export async function render(jsx: Child, options: RenderOptions = {}): Promise<RenderResult> {
  const { html, warnings } = await renderHtml(jsx, options)

  return {
    html,
    text: renderPlainText(html, options.text),
    warnings,
  }
}

/**
 * Renders a JSX email draft and sends it through the provided adapter.
 *
 * @param options - Email draft and delivery adapter.
 * @returns Delivery receipt from the adapter.
 *
 * @example
 * ```tsx
 * const receipt = await sendEmail({
 *   adapter,
 *   from: 'sender@example.com',
 *   to: 'recipient@example.com',
 *   subject: 'Welcome',
 *   jsx: <Html><Body><Text>Hello</Text></Body></Html>,
 * })
 * ```
 */
export const sendEmail = async (options: SendEmailOptions): Promise<SendEmailReceipt> =>
  sendEmailWithRender(render, options)

setDefaultEmailRenderer(render)

/**
 * Creates a Mailer client instance with preconfigured defaults and hono-email's JSX renderer.
 *
 * @param options - Default options (adapter, from, replyTo, headers, render, retry).
 * @returns A Mailer instance with `send()` and `render()` methods.
 *
 * @example
 * ```tsx
 * const mailer = createMailer({
 *   adapter: ResendAdapter({ apiKey: 're_123' }),
 *   from: 'orders@example.com',
 *   headers: { 'X-App-Env': 'production' },
 * })
 *
 * await mailer.send(OrderConfirmationMail, {
 *   to: 'customer@example.com',
 *   data: { orderNumber: 1001, total: '$57.97' },
 * })
 * ```
 */
export const createMailer = (options: MailerOptions): Mailer =>
  createMailerInternal(options, render)
