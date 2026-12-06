import {
  encodeAttachmentContentBase64,
  type ResolvedEmailAttachment,
  resolveEmailAttachments,
} from '../attachment'
import type {
  EmailAddress,
  EmailAttachmentLimits,
  EmailErrorCategory,
  EmailHeaders,
  EmailMessage,
  FailedSendReceipt,
} from '../index'
import { addressToPath, formatEmailAddress, toAddressList, validateEmailHeaders } from '../message'
import { EmailValidationError } from '../utils'

export type {
  EmailAdapter,
  EmailAddress,
  EmailAttachment,
  EmailAttachmentContent,
  EmailAttachmentDisposition,
  EmailAttachmentEncoding,
  EmailAttachmentLimits,
  EmailErrorCategory,
  EmailHeaders,
  EmailMessage,
  EmailMessageDraft,
  EmailTransport,
  FailedSendReceipt,
  SendEmailOptions,
  SendEmailReceipt,
  SuccessfulSendReceipt,
} from '../index'

export type ProviderEmailAddressField = string | string[]

export type ProviderEmailAttachment = {
  content: string
  contentType: string
  filename: string
  contentId?: string
}

export type ProviderEmailPayload = {
  attachments?: ProviderEmailAttachment[]
  bcc?: ProviderEmailAddressField
  cc?: ProviderEmailAddressField
  from: string
  headers?: EmailHeaders
  html: string
  replyTo?: ProviderEmailAddressField
  subject: string
  text: string
  to: ProviderEmailAddressField
}

export type BuildProviderEmailPayloadOptions = {
  limits?: EmailAttachmentLimits
}

export const asProviderEmailAddressField = (
  addresses: EmailAddress | EmailAddress[] | undefined,
): ProviderEmailAddressField | undefined => {
  const formatted = toAddressList(addresses).map(formatEmailAddress)
  if (formatted.length === 0) {
    return undefined
  }

  return formatted.length === 1 ? formatted[0] : formatted
}

export const collectProviderRecipients = (message: EmailMessage): string[] => {
  const recipients: EmailAddress[] = [
    ...toAddressList(message.to),
    ...toAddressList(message.cc),
    ...toAddressList(message.bcc),
  ]

  return [
    ...new Set(
      recipients
        .map((recipient) => {
          try {
            return addressToPath(recipient)
          } catch {
            if (typeof recipient === 'string') {
              return recipient
            }
            if (
              typeof recipient === 'object' &&
              recipient !== null &&
              typeof recipient.address === 'string'
            ) {
              return recipient.address
            }
            return ''
          }
        })
        .filter((addr) => addr !== ''),
    ),
  ]
}

/**
 * Returns the provider-specific recipient error for a message that cannot be sent.
 *
 * @param message - Email message to validate.
 * @param recipients - Collected envelope recipients, when already available.
 * @returns An error message when the message has no usable provider recipient fields.
 */
export const getProviderRecipientError = (
  message: EmailMessage,
  recipients: string[] = collectProviderRecipients(message),
): string | undefined => {
  if (recipients.length === 0) {
    return 'Email message must include at least one recipient.'
  }

  if (toAddressList(message.to).length === 0) {
    return 'This provider requires at least one `to` recipient; only cc/bcc were supplied.'
  }

  return undefined
}

/**
 * Returns the provider recipient error for a message that reached a payload
 * builder without a `to` recipient, which is always an error condition.
 *
 * @param message - Email message to validate.
 * @returns An error message describing the missing recipient.
 */
export const requireProviderRecipientError = (message: EmailMessage): string =>
  getProviderRecipientError(message) ?? 'Email message must include at least one recipient.'

const buildProviderAttachment = (attachment: ResolvedEmailAttachment): ProviderEmailAttachment => {
  if (attachment.filename === undefined) {
    throw new EmailValidationError('Provider email attachments require a filename.')
  }

  return {
    content: encodeAttachmentContentBase64(attachment.content),
    contentType: attachment.contentType,
    filename: attachment.filename,
    ...(attachment.cid !== undefined ? { contentId: attachment.cid } : {}),
  }
}

export const buildProviderEmailPayload = async (
  message: EmailMessage,
  options: BuildProviderEmailPayloadOptions = {},
): Promise<ProviderEmailPayload> => {
  validateEmailHeaders(message.headers)

  const attachments = await resolveEmailAttachments(message.attachments, options.limits)
  const providerAttachments = attachments.map(buildProviderAttachment)
  const to = asProviderEmailAddressField(message.to)
  if (to === undefined) {
    throw new EmailValidationError(requireProviderRecipientError(message))
  }

  const cc = asProviderEmailAddressField(message.cc)
  const bcc = asProviderEmailAddressField(message.bcc)
  const replyTo = asProviderEmailAddressField(message.replyTo)

  return {
    from: formatEmailAddress(message.from),
    html: message.html,
    subject: message.subject,
    text: message.text,
    to,
    ...(providerAttachments.length > 0 ? { attachments: providerAttachments } : {}),
    ...(bcc !== undefined ? { bcc } : {}),
    ...(cc !== undefined ? { cc } : {}),
    ...(message.headers !== undefined ? { headers: message.headers } : {}),
    ...(replyTo !== undefined ? { replyTo } : {}),
  }
}

export const failedReceipt = (
  errorMessages: string[],
  options: {
    accepted?: string[]
    cause?: unknown
    rejected?: string[]
    response?: string
    permanent?: boolean
    category?: EmailErrorCategory
    code?: number | string
    enhancedCode?: string
    retryAfterMs?: number
  } = {},
): FailedSendReceipt => ({
  successful: false,
  accepted: options.accepted ?? [],
  rejected: options.rejected ?? [],
  errorMessages,
  ...(options.permanent !== undefined ? { permanent: options.permanent } : {}),
  ...(options.category !== undefined ? { category: options.category } : {}),
  ...(options.code !== undefined ? { code: options.code } : {}),
  ...(options.enhancedCode !== undefined ? { enhancedCode: options.enhancedCode } : {}),
  ...(options.retryAfterMs !== undefined ? { retryAfterMs: options.retryAfterMs } : {}),
  ...(options.response !== undefined ? { response: options.response } : {}),
  ...(options.cause !== undefined ? { cause: options.cause } : {}),
})
