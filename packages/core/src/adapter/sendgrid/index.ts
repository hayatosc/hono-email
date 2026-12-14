import {
  encodeAttachmentContentBase64,
  preserveOneShotStreams,
  resolveEmailAttachments,
} from '../attachment'
import { sendHttpProviderEmail, type HttpProvider } from '../http-provider'
import type {
  EmailAdapter,
  EmailAddress,
  EmailMessage,
  EmailSendOptions,
  SendEmailReceipt,
} from '../index'
import {
  normalizeAddressDomain,
  parseSingleEmailAddress,
  toAddressList,
  validateEmailHeaders,
  resolveMessageHeaders,
} from '../message'
import { requireProviderRecipientError } from '../provider'
import { EmailValidationError } from '../utils'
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

export type SendGridFetchInit = {
  body: string
  headers: Record<string, string>
  method: 'POST'
  signal?: AbortSignal
}

export type SendGridFetch = (input: string, init: SendGridFetchInit) => Promise<Response>

export type SendGridMailAddress = {
  email: string
  name?: string
}

export type SendGridAttachment = {
  content: string
  filename: string
  type: string
  disposition?: 'attachment' | 'inline'
  content_id?: string
}

export type SendGridPayload = {
  personalizations: [
    {
      to: SendGridMailAddress[]
      cc?: SendGridMailAddress[]
      bcc?: SendGridMailAddress[]
      subject?: string
      headers?: Record<string, string>
    },
  ]
  from: SendGridMailAddress
  subject: string
  content: { type: 'text/plain' | 'text/html'; value: string }[]
  attachments?: SendGridAttachment[]
  reply_to?: SendGridMailAddress
  reply_to_list?: SendGridMailAddress[]
}

export type SendGridAdapterOptions = {
  apiBaseUrl?: string
  apiKey: string
  fetch?: SendGridFetch
  limits?: {
    maxAttachmentSize?: number
  }
  userAgent?: string
  timeout?: number
  retry?: RequestRetryOptions | boolean
}

export type SendGridErrorResponse = {
  errors?: Array<{
    message?: string
    field?: string
    help?: string
  }>
}

const DEFAULT_API_BASE_URL = 'https://api.sendgrid.com'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const asErrorMessages = (value: unknown, response: Response, body: string): string[] => {
  if (isRecord(value) && Array.isArray((value as SendGridErrorResponse).errors)) {
    const messages = (value as SendGridErrorResponse).errors
      ?.map((error) => {
        const parts = [
          error.message,
          error.field === undefined ? undefined : `field: ${error.field}`,
        ].filter((part): part is string => part !== undefined && part !== '')
        return parts.join(' (') + (parts.length > 1 ? ')' : '')
      })
      .filter((message) => message !== '')

    if (messages !== undefined && messages.length > 0) {
      return messages
    }
  }

  if (body !== '') {
    return [body]
  }

  return [`SendGrid API returned ${response.status} ${response.statusText}.`]
}

const asMailAddress = (address: EmailAddress): SendGridMailAddress => {
  const parsed = parseSingleEmailAddress(address)
  return {
    email: normalizeAddressDomain(parsed.address),
    ...(parsed.name !== undefined && parsed.name !== '' ? { name: parsed.name } : {}),
  }
}

const addressKey = (address: SendGridMailAddress): string => address.email.toLowerCase()

const asMailAddressList = (
  addresses: EmailAddress | EmailAddress[] | undefined,
): SendGridMailAddress[] => toAddressList(addresses).map(asMailAddress)

const buildPayload = async (
  message: EmailMessage,
  options: SendGridAdapterOptions,
): Promise<SendGridPayload> => {
  const messageHeaders = resolveMessageHeaders(message)
  validateEmailHeaders(messageHeaders)

  const to = asMailAddressList(message.to).filter(
    (address, index, list) =>
      list.findIndex((other) => addressKey(other) === addressKey(address)) === index,
  )
  if (to.length === 0) {
    throw new EmailValidationError(requireProviderRecipientError(message))
  }

  // SendGrid rejects a personalization that lists the same address twice across to, cc
  // and bcc (compared case-insensitively), so later duplicates are dropped.
  const seen = new Set(to.map(addressKey))
  const unseen = (address: SendGridMailAddress): boolean => {
    const key = addressKey(address)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }
  const cc = asMailAddressList(message.cc).filter(unseen)
  const bcc = asMailAddressList(message.bcc).filter(unseen)
  const replyTo = asMailAddressList(message.replyTo)
  const attachments = await resolveEmailAttachments(message.attachments, options.limits)
  const sendGridAttachments = attachments.map((attachment): SendGridAttachment => {
    if (attachment.filename === undefined) {
      throw new EmailValidationError('SendGrid attachments require a filename.')
    }

    return {
      content: encodeAttachmentContentBase64(attachment.content),
      filename: attachment.filename,
      type: attachment.contentType,
      disposition: attachment.contentDisposition,
      ...(attachment.cid !== undefined ? { content_id: attachment.cid } : {}),
    }
  })

  return {
    personalizations: [
      {
        to,
        ...(cc.length > 0 ? { cc } : {}),
        ...(bcc.length > 0 ? { bcc } : {}),
        ...(messageHeaders !== undefined ? { headers: messageHeaders } : {}),
      },
    ],
    from: asMailAddress(message.from),
    subject: message.subject,
    // SendGrid requires every content value to be non-empty.
    content: [
      ...(message.text !== '' ? [{ type: 'text/plain' as const, value: message.text }] : []),
      { type: 'text/html', value: message.html },
    ],
    ...(sendGridAttachments.length > 0 ? { attachments: sendGridAttachments } : {}),
    ...(replyTo.length === 1 ? { reply_to: replyTo[0] } : {}),
    ...(replyTo.length > 1 ? { reply_to_list: replyTo } : {}),
  }
}

const buildFallbackMessageId = (): string => {
  const randomId =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}.${Math.random().toString(36).slice(2)}`
  return `sendgrid:${randomId}`
}

/**
 * Creates an adapter for the Twilio SendGrid Mail Send API.
 *
 * @param options - SendGrid adapter options.
 * @returns An email adapter that sends through SendGrid.
 *
 * @example
 * ```tsx
 * const adapter = SendGridAdapter({ apiKey: process.env.SENDGRID_API_KEY! })
 * ```
 */
export const SendGridAdapter = (options: SendGridAdapterOptions): EmailAdapter => {
  const provider: HttpProvider<string> = {
    name: 'SendGrid',
    defaultApiBaseUrl: DEFAULT_API_BASE_URL,
    options,
    buildRequest: async (message) => ({
      path: '/v3/mail/send',
      body: JSON.stringify(await buildPayload(message, options)),
      headers: {
        Authorization: `Bearer ${options.apiKey}`,
        'Content-Type': 'application/json',
      },
    }),
    readResponse: (response, data, body, message) => {
      if (!response.ok) {
        return {
          accepted: false,
          errorMessages: asErrorMessages(data, response, body),
          unconfirmed: false,
        }
      }
      // SendGrid answers 202 with an empty body; the status itself is the acceptance.
      const messageId =
        response.headers.get('x-message-id') ?? message.messageId ?? buildFallbackMessageId()
      return { accepted: true, messageId, response: `SendGrid accepted email ${messageId}.` }
    },
  }

  return preserveOneShotStreams({
    send: (message: EmailMessage, sendOptions?: EmailSendOptions): Promise<SendEmailReceipt> =>
      sendHttpProviderEmail(provider, message, sendOptions),
  })
}

export default SendGridAdapter
