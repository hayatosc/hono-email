import {
  encodeAttachmentContentBase64,
  preserveOneShotStreams,
  resolveEmailAttachments,
} from '../attachment'
import { sendHttpProviderEmail, type HttpProvider } from '../http-provider'
import type {
  EmailAdapter,
  EmailAddress,
  EmailAttachmentLimits,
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

export type PostmarkFetchInit = {
  body: string
  headers: Record<string, string>
  method: 'POST'
  signal?: AbortSignal
}

export type PostmarkFetch = (input: string, init: PostmarkFetchInit) => Promise<Response>

export type PostmarkHeader = {
  Name: string
  Value: string
}

export type PostmarkAttachment = {
  Name: string
  Content: string
  ContentType: string
  ContentID?: string
}

export type PostmarkPayload = {
  From: string
  To: string
  Subject: string
  HtmlBody: string
  TextBody: string
  Attachments?: PostmarkAttachment[]
  Bcc?: string
  Cc?: string
  Headers?: PostmarkHeader[]
  MessageStream?: string
  ReplyTo?: string
  Tag?: string
  TrackLinks?: 'HtmlAndText' | 'HtmlOnly' | 'None' | 'TextOnly'
  TrackOpens?: boolean
}

export type PostmarkAdapterOptions = {
  apiBaseUrl?: string
  fetch?: PostmarkFetch
  limits?: EmailAttachmentLimits
  messageStream?: string
  serverToken: string
  tag?: string
  trackLinks?: 'HtmlAndText' | 'HtmlOnly' | 'None' | 'TextOnly'
  trackOpens?: boolean
  userAgent?: string
  timeout?: number
  retry?: RequestRetryOptions | boolean
}

export type PostmarkSuccessResponse = {
  ErrorCode: number
  Message: string
  MessageID: string
  SubmittedAt?: string
  To?: string
}

export type PostmarkErrorResponse = {
  ErrorCode?: number
  Message?: string
}

const DEFAULT_API_BASE_URL = 'https://api.postmarkapp.com'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const isPostmarkSuccessResponse = (value: unknown): value is PostmarkSuccessResponse =>
  isRecord(value) &&
  typeof value.MessageID === 'string' &&
  typeof value.ErrorCode === 'number' &&
  value.ErrorCode === 0

const asErrorMessage = (value: unknown, response: Response, body: string): string => {
  if (isRecord(value)) {
    const error = value as PostmarkErrorResponse
    if (typeof error.Message === 'string' && typeof error.ErrorCode === 'number') {
      return `Postmark error ${error.ErrorCode}: ${error.Message}`
    }

    if (typeof error.Message === 'string') {
      return error.Message
    }
  }

  if (body !== '') {
    return body
  }

  return `Postmark API returned ${response.status} ${response.statusText}.`
}

const asAddressField = (
  addresses: EmailAddress | EmailAddress[] | undefined,
): string | undefined => {
  const formatted = toAddressList(addresses).map(formatEmailAddress)
  if (formatted.length === 0) {
    return undefined
  }

  return formatted.join(', ')
}

const buildHeaders = (message: EmailMessage): PostmarkHeader[] | undefined => {
  const messageHeaders = resolveMessageHeaders(message)
  validateEmailHeaders(messageHeaders)

  const headers = Object.entries(messageHeaders ?? {}).map(([Name, Value]) => ({ Name, Value }))
  return headers.length === 0 ? undefined : headers
}

const buildPayload = async (
  message: EmailMessage,
  options: PostmarkAdapterOptions,
): Promise<PostmarkPayload> => {
  const to = asAddressField(message.to)
  if (to === undefined) {
    throw new EmailValidationError(requireProviderRecipientError(message))
  }

  const replyTo = asAddressField(message.replyTo)
  const attachments = await resolveEmailAttachments(message.attachments, options.limits)
  const postmarkAttachments = attachments.map((attachment): PostmarkAttachment => {
    if (attachment.filename === undefined) {
      throw new EmailValidationError('Postmark attachments require a filename.')
    }

    return {
      Name: attachment.filename,
      Content: encodeAttachmentContentBase64(attachment.content),
      ContentType: attachment.contentType,
      ...(attachment.cid !== undefined ? { ContentID: `cid:${attachment.cid}` } : {}),
    }
  })

  const cc = asAddressField(message.cc)
  const bcc = asAddressField(message.bcc)
  const headers = buildHeaders(message)

  return {
    From: formatEmailAddress(message.from),
    To: to,
    Subject: message.subject,
    HtmlBody: message.html,
    TextBody: message.text,
    ...(postmarkAttachments.length > 0 ? { Attachments: postmarkAttachments } : {}),
    ...(bcc !== undefined ? { Bcc: bcc } : {}),
    ...(cc !== undefined ? { Cc: cc } : {}),
    ...(headers !== undefined ? { Headers: headers } : {}),
    ...(options.messageStream !== undefined ? { MessageStream: options.messageStream } : {}),
    ...(replyTo !== undefined ? { ReplyTo: replyTo } : {}),
    ...(options.tag !== undefined ? { Tag: options.tag } : {}),
    ...(options.trackLinks !== undefined ? { TrackLinks: options.trackLinks } : {}),
    ...(options.trackOpens !== undefined ? { TrackOpens: options.trackOpens } : {}),
  }
}

/**
 * Creates an adapter for the Postmark Email API.
 *
 * @param options - Postmark adapter options.
 * @returns An email adapter that sends through Postmark.
 *
 * @example
 * ```tsx
 * const adapter = PostmarkAdapter({ serverToken: process.env.POSTMARK_SERVER_TOKEN! })
 * ```
 */
export const PostmarkAdapter = (options: PostmarkAdapterOptions): EmailAdapter => {
  const provider: HttpProvider<string> = {
    name: 'Postmark',
    defaultApiBaseUrl: DEFAULT_API_BASE_URL,
    options,
    buildRequest: async (message) => ({
      path: '/email',
      body: JSON.stringify(await buildPayload(message, options)),
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Postmark-Server-Token': options.serverToken,
      },
    }),
    readResponse: (response, data, body) => {
      if (response.ok && isPostmarkSuccessResponse(data)) {
        return { accepted: true, messageId: data.MessageID, response: data.Message }
      }
      // ErrorCode other than 0 is Postmark's rejection. A 2xx body without that field does not say
      // whether the message was accepted.
      const explicitError =
        isRecord(data) && typeof data.ErrorCode === 'number' && data.ErrorCode !== 0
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

export default PostmarkAdapter
