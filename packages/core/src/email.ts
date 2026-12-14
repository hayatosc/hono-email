import type { Child } from 'hono/jsx'

import { addressToPath, toAddressList } from './adapter/message'
import { EmailValidationError, type RequestRetryOptions } from './adapter/utils'
import type { RenderOptions } from './index'
import {
  dispatchMailEvent,
  extractMessageRecipients,
  type MailFailedEvent,
  type MailSentEvent,
  type MailTelemetryHooks,
} from './telemetry'

/**
 * Email address accepted by transport adapters.
 *
 * @property address - Email address path.
 * @property name - Optional display name.
 *
 * @example
 * ```ts
 * const from: EmailAddress = { address: 'sender@example.com', name: 'Sender' }
 * ```
 */
export type EmailAddress =
  | string
  | {
      address: string
      name?: string
    }

/**
 * Custom email header map passed to transport adapters.
 *
 * @example
 * ```ts
 * const headers: EmailHeaders = { 'X-Campaign-ID': 'welcome-2024' }
 * ```
 */
export type EmailHeaders = Record<string, string>

/**
 * In-memory attachment content accepted by adapters.
 *
 * @example
 * ```ts
 * const content: EmailAttachmentContent = new Uint8Array([0x25, 0x50, 0x44, 0x46])
 * ```
 */
export type EmailAttachmentContent = string | Uint8Array | ArrayBuffer | ReadableStream<Uint8Array>

/**
 * Encoding applied to string attachment content.
 *
 * @example
 * ```ts
 * const encoding: EmailAttachmentEncoding = 'base64'
 * ```
 */
export type EmailAttachmentEncoding = 'base64' | 'hex' | 'utf8'

/**
 * Content disposition for email attachments.
 *
 * @example
 * ```ts
 * const disposition: EmailAttachmentDisposition = 'inline'
 * ```
 */
export type EmailAttachmentDisposition = 'attachment' | 'inline'

/**
 * Attachment source and metadata for an email message.
 *
 * @property filename - Attachment filename.
 * @property content - In-memory attachment content.
 * @property path - Remote URL or data URI to resolve as attachment content. Local files must be
 * read by user code and passed as `content`.
 * @property href - Remote URL to fetch as attachment content.
 * @property contentType - MIME content type.
 * @property contentDisposition - Attachment disposition. Defaults to `attachment`.
 * @property cid - Content ID for inline attachments.
 * @property encoding - Encoding for string content.
 *
 * @example
 * ```ts
 * const attachment: EmailAttachment = {
 *   filename: 'invoice.txt',
 *   content: 'Invoice text',
 *   contentType: 'text/plain',
 * }
 * ```
 */
export type EmailAttachment = {
  filename?: string
  content?: EmailAttachmentContent
  path?: string
  href?: string
  httpHeaders?: EmailHeaders
  contentType?: string
  contentDisposition?: EmailAttachmentDisposition
  cid?: string
  encoding?: EmailAttachmentEncoding
  headers?: EmailHeaders
}

/**
 * Size limits applied to attachments during transport.
 *
 * @example
 * ```ts
 * const limits: EmailAttachmentLimits = { maxAttachmentSize: 10 * 1024 * 1024 }
 * ```
 */
export type EmailAttachmentLimits = {
  maxAttachmentSize?: number
}

/**
 * SMTP envelope override for bounce routing or envelope-sender divergence.
 *
 * @example
 * ```ts
 * const envelope: EmailEnvelope = { from: 'bounces@example.com' }
 * ```
 */
export type EmailEnvelope = {
  from?: EmailAddress
  to?: EmailAddress | EmailAddress[]
  cc?: EmailAddress | EmailAddress[]
  bcc?: EmailAddress | EmailAddress[]
}

/**
 * DKIM signing options applied locally by `SmtpTransport`.
 * HTTP provider adapters do not apply these options; configure DKIM with the provider.
 *
 * @property domainName - Signing domain.
 * @property keySelector - DKIM selector.
 * @property privateKey - PEM private key.
 * @property algorithm - Signing algorithm. Defaults to `'rsa-sha256'` or auto-detected from key format.
 * @property headerFieldNames - Header names to include in the signature.
 * @property skipFields - Header names to exclude from signing.
 *
 * @example
 * ```ts
 * const dkim: EmailDkimOptions = {
 *   domainName: 'example.com',
 *   keySelector: 'mail',
 *   privateKey,
 * }
 * ```
 */
export type EmailDkimOptions = {
  domainName: string
  keySelector: string
  privateKey: string
  algorithm?: 'rsa-sha256' | 'ed25519-sha256'
  headerFieldNames?: string[]
  skipFields?: string[]
}

/**
 * Fully rendered email message passed to an adapter.
 *
 * @property from - Visible sender address.
 * @property to - Visible recipient address or addresses.
 * @property subject - Message subject.
 * @property html - Rendered HTML body.
 * @property text - Plain-text body.
 * @property attachments - Optional message attachments.
 * @property headers - Optional custom headers.
 * @property envelope - Optional SMTP envelope override.
 *
 * @example
 * ```ts
 * const message: EmailMessage = {
 *   from: 'sender@example.com',
 *   to: 'recipient@example.com',
 *   subject: 'Welcome',
 *   html: '<p>Hello</p>',
 *   text: 'Hello',
 * }
 * ```
 */
export type EmailMessage = {
  from: EmailAddress
  to: EmailAddress | EmailAddress[]
  cc?: EmailAddress | EmailAddress[]
  bcc?: EmailAddress | EmailAddress[]
  replyTo?: EmailAddress | EmailAddress[]
  subject: string
  html: string
  text: string
  attachments?: EmailAttachment[]
  headers?: EmailHeaders
  messageId?: string
  /**
   * Idempotency key used to prevent duplicate deliveries on retries.
   * - In SMTP / raw MIME sends, derives a deterministic RFC 5322 `Message-ID` when `messageId` is omitted.
   * - In HTTP provider adapters (such as `ResendAdapter`), deduplication is handled via provider-specific
   *   mechanisms (e.g. the `Idempotency-Key` HTTP header) rather than `Message-ID`.
   */
  idempotencyKey?: string
  date?: Date
  envelope?: EmailEnvelope
  /**
   * Legacy SMTP-only DKIM override. Retained for backward compatibility.
   * HTTP provider adapters do not apply this field; signing is provider-side.
   *
   * @deprecated Use `SmtpTransport.send(message, { dkim })` or transport-level DKIM instead.
   */
  dkim?: EmailDkimOptions
  /**
   * RFC 8058 One-Click Unsubscribe options.
   * `sendEmail`, `renderEmailMessage` and Mailer turn these into `List-Unsubscribe` and
   * `List-Unsubscribe-Post` headers. Adapters do not read this field, so when calling
   * `adapter.send()` directly, pass the headers from `formatUnsubscribeHeaders` instead.
   */
  unsubscribe?: EmailUnsubscribeOptions | undefined
}

/**
 * RFC 8058 One-Click Unsubscribe options.
 *
 * Automatically generates `List-Unsubscribe` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`
 * headers for compliant email delivery (required by Google and Yahoo for bulk senders).
 *
 * @property url - Web unsubscribe HTTPS URL triggered via POST.
 * @property email - Optional mailto unsubscribe email address.
 *
 * @example
 * ```ts
 * const unsubscribe: EmailUnsubscribeOptions = {
 *   url: 'https://example.com/unsub?id=123',
 *   email: 'unsub@example.com',
 * }
 * ```
 */
export type EmailUnsubscribeOptions = {
  url: string
  email?: string | undefined
}

function containsControlOrNewline(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code < 32 || code === 127) {
      return true
    }
  }
  return false
}

/**
 * Merges header maps left to right. Header names are case-insensitive, so a later map replaces
 * an earlier entry even when the casing differs (the later spelling wins).
 *
 * @param headerMaps - Header maps in increasing order of precedence.
 * @returns Merged headers, or `undefined` when no map was provided.
 */
export const mergeEmailHeaders = (
  ...headerMaps: (EmailHeaders | undefined)[]
): EmailHeaders | undefined => {
  let merged: EmailHeaders | undefined
  for (const map of headerMaps) {
    if (map === undefined) {
      continue
    }
    merged ??= {}
    for (const [name, value] of Object.entries(map)) {
      const lowerName = name.toLowerCase()
      for (const existing of Object.keys(merged)) {
        if (existing.toLowerCase() === lowerName) {
          delete merged[existing]
        }
      }
      merged[name] = value
    }
  }
  return merged
}

/**
 * Formats RFC 8058 and RFC 2369 compliant List-Unsubscribe headers.
 *
 * Validates `url` and optional `email` to reject control characters, newlines (CRLF header injection),
 * and invalid formats.
 *
 * @param unsubscribe - Unsubscribe URL and optional mailto address.
 * @returns Headers containing `List-Unsubscribe` and `List-Unsubscribe-Post`.
 */
export const formatUnsubscribeHeaders = (
  unsubscribe: EmailUnsubscribeOptions,
): Record<string, string> => {
  if (typeof unsubscribe.url !== 'string' || unsubscribe.url.trim() === '') {
    throw new EmailValidationError('[hono-email] unsubscribe.url must be a non-empty string.')
  }
  if (
    containsControlOrNewline(unsubscribe.url) ||
    unsubscribe.url.includes('<') ||
    unsubscribe.url.includes('>')
  ) {
    throw new EmailValidationError(
      '[hono-email] unsubscribe.url must not contain control characters, newlines, or angle brackets (<, >).',
    )
  }
  if (!/^https?:\/\//i.test(unsubscribe.url)) {
    throw new EmailValidationError(
      `[hono-email] unsubscribe.url must use http:// or https:// protocol: "${unsubscribe.url}"`,
    )
  }

  if (unsubscribe.email !== undefined) {
    if (typeof unsubscribe.email !== 'string' || unsubscribe.email.trim() === '') {
      throw new EmailValidationError(
        '[hono-email] unsubscribe.email must be a non-empty string when provided.',
      )
    }
    if (
      containsControlOrNewline(unsubscribe.email) ||
      unsubscribe.email.includes('<') ||
      unsubscribe.email.includes('>')
    ) {
      throw new EmailValidationError(
        '[hono-email] unsubscribe.email must not contain control characters, newlines, or angle brackets (<, >).',
      )
    }
    if (!unsubscribe.email.includes('@')) {
      throw new EmailValidationError(
        `[hono-email] unsubscribe.email must be a valid email address: "${unsubscribe.email}"`,
      )
    }
  }

  const listUnsubscribe = unsubscribe.email
    ? `<mailto:${unsubscribe.email.trim()}>, <${unsubscribe.url.trim()}>`
    : `<${unsubscribe.url.trim()}>`

  return {
    'List-Unsubscribe': listUnsubscribe,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  }
}

/**
 * Email message draft that stores JSX before rendering.
 *
 * @property jsx - Email JSX tree to render.
 * @property render - Optional render options used before delivery.
 *
 * @example
 * ```tsx
 * const draft: EmailMessageDraft = {
 *   from: 'sender@example.com',
 *   to: 'recipient@example.com',
 *   subject: 'Welcome',
 *   jsx: <Html><Body><Text>Hello</Text></Body></Html>,
 * }
 * ```
 */
export type EmailMessageDraft = Omit<EmailMessage, 'html' | 'text'> & {
  jsx: Child
  render?: RenderOptions
}

/**
 * Receipt returned by an adapter after successful delivery.
 *
 * @example
 * ```ts
 * if (receipt.successful) {
 *   console.log('Delivered to:', receipt.accepted)
 * }
 * ```
 */
export type SuccessfulSendReceipt = {
  successful: true
  messageId: string
  accepted: string[]
  rejected: string[]
  queued?: boolean
  queuedRecipients?: string[]
  response: string
}

/**
 * Classification category for email delivery failures.
 */
export type EmailErrorCategory =
  | 'validation'
  | 'connection'
  | 'timeout'
  | 'smtp'
  | 'recipients_rejected'
  | 'provider'
  | 'unknown'

/**
 * Receipt returned by a built-in adapter when message validation or delivery fails.
 * The original failure is available as `cause` when supplied by the adapter.
 *
 * @example
 * ```ts
 * if (!receipt.successful) {
 *   console.error(receipt.errorMessages)
 * }
 * ```
 */
export type FailedSendReceipt = {
  successful: false
  accepted: string[]
  rejected: string[]
  errorMessages: string[]
  /**
   * `true` when the same message must not be sent again. A retry cannot succeed
   * (5xx SMTP replies, 4xx HTTP client/validation errors, malformed addresses,
   * header injections), or the outcome is unknown after the payload may already
   * have been accepted (an HTTP or SES request that timed out or was aborted in
   * flight, an SMTP timeout or abort after the message body was written).
   * `false` when the failure is transient and the message was not accepted
   * (4xx SMTP greylisting, 429/5xx HTTP responses, SMTP timeouts before `DATA`,
   * and connections that failed before a response).
   */
  permanent?: boolean
  /**
   * High-level error classification category.
   */
  category?: EmailErrorCategory
  /**
   * SMTP reply code (e.g. 550, 421) or HTTP response status (e.g. 429, 503).
   */
  code?: number | string
  /**
   * Enhanced status code reported by SMTP (e.g. "5.1.1").
   */
  enhancedCode?: string
  /**
   * Recommended retry delay in milliseconds, parsed from HTTP Retry-After headers.
   */
  retryAfterMs?: number
  response?: string
  cause?: unknown
}

/**
 * Union of {@link SuccessfulSendReceipt} and {@link FailedSendReceipt}. Narrow on `receipt.successful`.
 *
 * @example
 * ```ts
 * const receipt: SendEmailReceipt = await sendEmail({ ... })
 * if (!receipt.successful) {
 *   console.error(receipt.errorMessages)
 * }
 * ```
 */
export type SendEmailReceipt = SuccessfulSendReceipt | FailedSendReceipt

/**
 * Common per-send options accepted across delivery adapters.
 */
export type EmailSendOptions = {
  /**
   * AbortSignal to cancel sending and retry sleep.
   */
  signal?: AbortSignal
  /**
   * Override retry settings for this send (false to disable retries).
   */
  retry?: RequestRetryOptions | boolean
}

/**
 * Transport interface implemented by SMTP, Cloudflare Email Service, or custom adapters.
 *
 * @property send - Sends a fully rendered message and returns a receipt.
 * Built-in adapters return failed receipts for message validation and delivery failures.
 * Explicit lifecycle misuse, such as sending through a closed SMTP transport, rejects.
 * Rendering in `sendEmail()` can also reject before the adapter is called.
 * Custom adapters may reject; callers should handle both rejected operations and receipts.
 *
 * @example
 * ```ts
 * const adapter: EmailAdapter = {
 *   async send(message) {
 *     return deliver(message)
 *   },
 * }
 * ```
 */
export type EmailAdapter<TSendOptions extends EmailSendOptions = EmailSendOptions> = {
  send(message: EmailMessage, options?: TSendOptions): Promise<SendEmailReceipt>
}

/**
 * Alias for {@link EmailAdapter}. Use `EmailAdapter` in new code.
 *
 * @deprecated Use `EmailAdapter` instead.
 */
export type EmailTransport<TSendOptions extends EmailSendOptions = EmailSendOptions> =
  EmailAdapter<TSendOptions>

/**
 * Options accepted by {@link sendEmail}. Combines message draft options, delivery
 * transport adapter, send options (signal/retry), and telemetry hooks.
 *
 * @example
 * ```tsx
 * const receipt = await sendEmail({
 *   adapter: ResendAdapter({ apiKey: 're_123' }),
 *   from: 'sender@example.com',
 *   to: 'recipient@example.com',
 *   subject: 'Welcome',
 *   jsx: <Html><Body><Text>Hello</Text></Body></Html>,
 *   hooks: {
 *     onSent(event) {
 *       console.log(`Sent in ${event.durationMs}ms with ID: ${event.messageId}`)
 *     },
 *   },
 * })
 * ```
 */
export type SendEmailOptions = EmailMessageDraft &
  EmailSendOptions & {
    adapter: EmailAdapter
    hooks?: MailTelemetryHooks
  }

/**
 * Function signature for rendering a JSX email tree into HTML and text.
 */
export type EmailRenderer = (
  jsx: Child,
  options?: RenderOptions,
) => Promise<{
  html: string
  text: string
}>

/**
 * Renders an email message draft with a JSX renderer into a full EmailMessage with HTML and text.
 *
 * @param renderEmail - Renderer function to produce HTML/text from JSX.
 * @param draft - Draft containing JSX, headers, recipients, attachments, and metadata.
 * @returns Fully rendered EmailMessage ready for delivery.
 */
export const renderEmailMessage = async (
  renderEmail: EmailRenderer,
  draft: EmailMessageDraft,
): Promise<EmailMessage> => {
  const rendered = await renderEmail(draft.jsx, draft.render)
  const unsubscribeHeaders =
    draft.unsubscribe !== undefined ? formatUnsubscribeHeaders(draft.unsubscribe) : undefined
  const mergedHeaders = mergeEmailHeaders(unsubscribeHeaders, draft.headers)

  return {
    from: draft.from,
    ...(draft.attachments !== undefined ? { attachments: draft.attachments } : {}),
    html: rendered.html,
    subject: draft.subject,
    text: rendered.text,
    to: draft.to,
    ...(draft.bcc !== undefined ? { bcc: draft.bcc } : {}),
    ...(draft.cc !== undefined ? { cc: draft.cc } : {}),
    ...(draft.date !== undefined ? { date: draft.date } : {}),
    ...(draft.dkim !== undefined ? { dkim: draft.dkim } : {}),
    ...(draft.envelope !== undefined ? { envelope: draft.envelope } : {}),
    ...(mergedHeaders !== undefined ? { headers: mergedHeaders } : {}),
    ...(draft.idempotencyKey !== undefined ? { idempotencyKey: draft.idempotencyKey } : {}),
    ...(draft.messageId !== undefined ? { messageId: draft.messageId } : {}),
    ...(draft.replyTo !== undefined ? { replyTo: draft.replyTo } : {}),
    ...(draft.unsubscribe !== undefined ? { unsubscribe: draft.unsubscribe } : {}),
  }
}

/**
 * Renders a draft email and transmits it through the configured adapter with telemetry.
 *
 * @param renderEmail - Renderer function to produce HTML/text from JSX.
 * @param options - Send options including draft, adapter, signal/retry, and telemetry hooks.
 * @returns Receipt with delivery status, messageId, or error classification.
 */
export const sendEmail = async (
  renderEmail: EmailRenderer,
  options: SendEmailOptions,
): Promise<SendEmailReceipt> => {
  const startTime = performance.now()
  const message = await renderEmailMessage(renderEmail, options)
  // Reject unusable recipients before the adapter can deliver anything, rather than
  // failing afterwards while reporting telemetry for a message that already went out.
  const { envelope } = message
  for (const field of [
    message.to,
    message.cc,
    message.bcc,
    envelope?.to,
    envelope?.cc,
    envelope?.bcc,
  ]) {
    for (const address of toAddressList(field)) addressToPath(address)
  }
  const sendOptions: EmailSendOptions | undefined =
    options.signal !== undefined || options.retry !== undefined
      ? {
          ...(options.signal !== undefined ? { signal: options.signal } : {}),
          ...(options.retry !== undefined ? { retry: options.retry } : {}),
        }
      : undefined

  let receipt: SendEmailReceipt
  let caughtError: unknown
  try {
    receipt = await (sendOptions !== undefined
      ? options.adapter.send(message, sendOptions)
      : options.adapter.send(message))
  } catch (error) {
    caughtError = error
    receipt = {
      successful: false,
      accepted: [],
      rejected: extractMessageRecipients(message),
      errorMessages: [error instanceof Error ? error.message : String(error)],
      permanent: false,
      cause: error,
    }
  }

  const durationMs = Math.round(performance.now() - startTime)
  const recipients = extractMessageRecipients(message)

  if (receipt.successful) {
    const event: MailSentEvent = {
      type: 'sent',
      messageId: receipt.messageId,
      subject: message.subject,
      recipients,
      durationMs,
      receipt,
      message,
    }
    await dispatchMailEvent(event, options.hooks)
  } else {
    const event: MailFailedEvent = {
      type: 'failed',
      subject: message.subject,
      recipients,
      durationMs,
      permanent: receipt.permanent ?? false,
      receipt,
      message,
    }
    await dispatchMailEvent(event, options.hooks)
  }

  if (caughtError !== undefined) {
    throw caughtError
  }

  return receipt
}
