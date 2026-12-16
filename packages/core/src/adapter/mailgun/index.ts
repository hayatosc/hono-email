import { preserveOneShotStreams, resolveEmailAttachments } from '../attachment'
import { sendHttpProviderEmail, type HttpProvider } from '../http-provider'
import type {
  EmailAdapter,
  EmailAddress,
  EmailAttachmentLimits,
  EmailHeaders,
  EmailMessage,
  EmailSendOptions,
  SendEmailReceipt,
} from '../index'
import {
  formatEmailAddress,
  toAddressList,
  validateEmailHeaders,
  resolveMessageHeaders,
} from '../message'
import { requireProviderRecipientError } from '../provider'
import { EmailValidationError, bytesToBase64 } from '../utils'
import type { RequestRetryOptions } from '../utils'

export type {
  EmailAddress,
  EmailAdapter,
  EmailAttachment,
  EmailAttachmentContent,
  EmailAttachmentDisposition,
  EmailAttachmentEncoding,
  EmailAttachmentLimits,
  EmailErrorCategory,
  EmailHeaders,
  EmailMessage,
  EmailMessageDraft,
  EmailSendOptions,
  EmailTransport,
  FailedSendReceipt,
  SendEmailOptions,
  SendEmailReceipt,
  SuccessfulSendReceipt,
} from '../index'

export type MailgunFetchInit = {
  body: FormData
  headers: Record<string, string>
  method: 'POST'
  signal?: AbortSignal
}

export type MailgunFetch = (input: string, init: MailgunFetchInit) => Promise<Response>

export type MailgunAdapterOptions = {
  apiBaseUrl?: string
  apiKey: string
  domain: string
  fetch?: MailgunFetch
  limits?: EmailAttachmentLimits
  userAgent?: string
  timeout?: number
  retry?: RequestRetryOptions | boolean
}

export type MailgunSuccessResponse = {
  id: string
  message: string
}

export type MailgunErrorResponse = {
  message?: string
}

const DEFAULT_API_BASE_URL = 'https://api.mailgun.net'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const isMailgunSuccessResponse = (value: unknown): value is MailgunSuccessResponse =>
  isRecord(value) && typeof value.id === 'string' && typeof value.message === 'string'

const asErrorMessage = (value: unknown, response: Response, body: string): string => {
  if (isRecord(value)) {
    const error = value as MailgunErrorResponse
    if (typeof error.message === 'string') {
      return error.message
    }
  }

  if (body !== '') {
    return body
  }

  return `Mailgun API returned ${response.status} ${response.statusText}.`
}

const appendAddressFields = (
  form: FormData,
  name: 'bcc' | 'cc' | 'to',
  addresses: EmailAddress | EmailAddress[] | undefined,
): void => {
  for (const address of toAddressList(addresses)) {
    form.append(name, formatEmailAddress(address))
  }
}

const appendCustomHeaders = (form: FormData, headers: EmailHeaders | undefined): void => {
  validateEmailHeaders(headers)

  for (const [name, value] of Object.entries(headers ?? {})) {
    form.append(`h:${name}`, value)
  }
}

const appendReplyTo = (
  form: FormData,
  replyTo: EmailAddress | EmailAddress[] | undefined,
): void => {
  const replyToHeader = toAddressList(replyTo).map(formatEmailAddress).join(', ')
  if (replyToHeader !== '') {
    form.append('h:Reply-To', replyToHeader)
  }
}

const assertFormDataSupport = (): void => {
  if (globalThis.FormData === undefined || globalThis.Blob === undefined) {
    throw new EmailValidationError(
      'MailgunAdapter requires FormData and Blob support for multipart requests.',
    )
  }
}

const buildFormData = async (
  message: EmailMessage,
  options: MailgunAdapterOptions,
): Promise<FormData> => {
  assertFormDataSupport()

  const recipients = toAddressList(message.to)
  if (recipients.length === 0) {
    throw new EmailValidationError(requireProviderRecipientError(message))
  }

  const form = new FormData()
  form.append('from', formatEmailAddress(message.from))
  appendAddressFields(form, 'to', message.to)
  appendAddressFields(form, 'cc', message.cc)
  appendAddressFields(form, 'bcc', message.bcc)
  form.append('subject', message.subject)
  form.append('text', message.text)
  form.append('html', message.html)
  appendCustomHeaders(form, resolveMessageHeaders(message))
  appendReplyTo(form, message.replyTo)

  const attachments = await resolveEmailAttachments(message.attachments, options.limits)
  for (const attachment of attachments) {
    if (attachment.filename === undefined) {
      throw new EmailValidationError('Mailgun attachments require a filename.')
    }

    const isInline = attachment.contentDisposition === 'inline' || attachment.cid !== undefined
    const fieldName = isInline ? 'inline' : 'attachment'
    const filename = isInline ? (attachment.cid ?? attachment.filename) : attachment.filename
    const contentBuffer = new ArrayBuffer(attachment.content.byteLength)
    new Uint8Array(contentBuffer).set(attachment.content)
    const blob = new Blob([contentBuffer], {
      type: attachment.contentType,
    })
    form.append(fieldName, blob, filename)
  }

  return form
}

const buildAuthorizationHeader = (apiKey: string): string =>
  `Basic ${bytesToBase64(new TextEncoder().encode(`api:${apiKey}`))}`

/**
 * Creates an adapter for the Mailgun Messages API.
 *
 * @param options - Mailgun adapter options.
 * @returns An email adapter that sends through Mailgun.
 *
 * @example
 * ```tsx
 * const adapter = MailgunAdapter({
 *   apiKey: process.env.MAILGUN_API_KEY!,
 *   domain: process.env.MAILGUN_DOMAIN!,
 * })
 * ```
 */
export const MailgunAdapter = (options: MailgunAdapterOptions): EmailAdapter => {
  const provider: HttpProvider<FormData> = {
    name: 'Mailgun',
    defaultApiBaseUrl: DEFAULT_API_BASE_URL,
    options,
    buildRequest: async (message) => ({
      path: `/v3/${encodeURIComponent(options.domain)}/messages`,
      body: await buildFormData(message, options),
      headers: { Authorization: buildAuthorizationHeader(options.apiKey) },
    }),
    readResponse: (response, data, body) => {
      if (response.ok && isMailgunSuccessResponse(data)) {
        return { accepted: true, messageId: data.id, response: data.message }
      }
      // Mailgun's error document is `{ message }` and does not include `id`. A 2xx body that
      // is neither that document nor `{ id, message }` may already have been accepted.
      const explicitError =
        isRecord(data) && typeof data.message === 'string' && typeof data.id !== 'string'
      return {
        accepted: false,
        errorMessages: [asErrorMessage(data, response, body)],
        unconfirmed: response.ok && !explicitError,
      }
    },
  }

  return preserveOneShotStreams({
    send: (message: EmailMessage, sendOptions?: EmailSendOptions): Promise<SendEmailReceipt> =>
      sendHttpProviderEmail(provider, message, sendOptions),
  })
}

export default MailgunAdapter
