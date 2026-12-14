import {
  encodeAttachmentContentBase64,
  preserveOneShotStreams,
  type ResolvedEmailAttachment,
  resolveEmailAttachments,
} from '../attachment'
import type {
  EmailAdapter,
  EmailAddress,
  EmailMessage,
  EmailSendOptions,
  SendEmailReceipt,
} from '../index'
import {
  addressToPath,
  assertValidEmailAddress,
  parseSingleEmailAddress,
  toAddressList,
  validateEmailHeaders,
  resolveMessageHeaders,
} from '../message'
import {
  collectProviderRecipients as collectRecipients,
  failedReceipt,
  getProviderRecipientError,
  requireProviderRecipientError,
} from '../provider'
import {
  EmailValidationError,
  classifyFetchError,
  getAbortReasonMessage,
  isPermanentProviderFailure,
  isValidationError,
} from '../utils'
import {
  asCloudflareEmailRecipientField,
  CloudflareEmailConnectorError,
  type CloudflareEmailAdapterOptions,
  type CloudflareEmailConnectorRequest,
  type CloudflareEmailRestAttachment,
  type CloudflareEmailNameAddress,
  type CloudflareEmailRestPayload,
  type CloudflareEmailWorkerAttachment,
  type CloudflareEmailWorkerNameAddress,
  type CloudflareEmailWorkerPayload,
} from './types'

const REST_MESSAGE_ID_PREFIX = 'cloudflare-rest'

const asSingleAddressPath = (
  addresses: EmailAddress | EmailAddress[] | undefined,
  fieldName: string,
): string | undefined => {
  const paths = toAddressList(addresses).map((address) => {
    assertValidEmailAddress(address)
    return addressToPath(address)
  })
  if (paths.length === 0) {
    return undefined
  }

  if (paths.length > 1) {
    throw new EmailValidationError(
      `Cloudflare Email Service supports at most one ${fieldName} address.`,
    )
  }

  return paths[0]
}

const asRestNameAddress = (address: EmailAddress): string | CloudflareEmailNameAddress => {
  assertValidEmailAddress(address)
  // A string such as 'Shop <shop@example.com>' is split so the API gets a bare address.
  const parsed = parseSingleEmailAddress(address)
  return parsed.name === undefined ? parsed.address : { address: parsed.address, name: parsed.name }
}

const asWorkerNameAddress = (address: EmailAddress): string | CloudflareEmailWorkerNameAddress => {
  assertValidEmailAddress(address)
  // A string such as 'Shop <shop@example.com>' is split so the API gets a bare address.
  const parsed = parseSingleEmailAddress(address)
  return parsed.name === undefined ? parsed.address : { email: parsed.address, name: parsed.name }
}

const asWorkerReplyTo = (
  address: EmailAddress | EmailAddress[] | undefined,
): string | CloudflareEmailWorkerNameAddress | undefined => {
  const addresses = toAddressList(address)
  if (addresses.length === 0) {
    return undefined
  }

  if (addresses.length > 1) {
    throw new EmailValidationError('Cloudflare Email Service supports at most one replyTo address.')
  }

  const firstAddress = addresses[0]
  if (firstAddress === undefined) {
    return undefined
  }

  return asWorkerNameAddress(firstAddress)
}

const buildRestAttachment = (
  attachment: ResolvedEmailAttachment,
): CloudflareEmailRestAttachment => {
  if (attachment.filename === undefined) {
    throw new EmailValidationError('Cloudflare Email Service attachments require a filename.')
  }

  return {
    content: encodeAttachmentContentBase64(attachment.content),
    disposition: attachment.contentDisposition,
    filename: attachment.filename,
    type: attachment.contentType,
    ...(attachment.cid !== undefined ? { content_id: attachment.cid } : {}),
  }
}

const buildWorkerAttachment = (
  attachment: ResolvedEmailAttachment,
): CloudflareEmailWorkerAttachment => {
  if (attachment.filename === undefined) {
    throw new EmailValidationError('Cloudflare Email Service attachments require a filename.')
  }

  return {
    content: encodeAttachmentContentBase64(attachment.content),
    disposition: attachment.contentDisposition,
    filename: attachment.filename,
    type: attachment.contentType,
    ...(attachment.cid !== undefined ? { contentId: attachment.cid } : {}),
  }
}

const buildRestPayload = (
  message: EmailMessage,
  attachments: ResolvedEmailAttachment[],
): CloudflareEmailRestPayload => {
  const cc = asCloudflareEmailRecipientField(toAddressList(message.cc))
  const bcc = asCloudflareEmailRecipientField(toAddressList(message.bcc))
  const replyTo = asSingleAddressPath(message.replyTo, 'replyTo')
  const to = asCloudflareEmailRecipientField(toAddressList(message.to))
  if (to === undefined) {
    throw new EmailValidationError(requireProviderRecipientError(message))
  }
  const restAttachments = attachments.map(buildRestAttachment)
  const messageHeaders = resolveMessageHeaders(message)
  validateEmailHeaders(messageHeaders)

  return {
    from: asRestNameAddress(message.from),
    html: message.html,
    subject: message.subject,
    text: message.text,
    to,
    ...(restAttachments.length > 0 ? { attachments: restAttachments } : {}),
    ...(bcc !== undefined ? { bcc } : {}),
    ...(cc !== undefined ? { cc } : {}),
    ...(messageHeaders !== undefined ? { headers: messageHeaders } : {}),
    ...(replyTo !== undefined ? { reply_to: replyTo } : {}),
  }
}

const buildWorkersPayload = (
  message: EmailMessage,
  attachments: ResolvedEmailAttachment[],
): CloudflareEmailWorkerPayload => {
  const cc = asCloudflareEmailRecipientField(toAddressList(message.cc))
  const bcc = asCloudflareEmailRecipientField(toAddressList(message.bcc))
  const replyTo = asWorkerReplyTo(message.replyTo)
  const to = asCloudflareEmailRecipientField(toAddressList(message.to))
  if (to === undefined) {
    throw new EmailValidationError(requireProviderRecipientError(message))
  }
  const workerAttachments = attachments.map(buildWorkerAttachment)
  const messageHeaders = resolveMessageHeaders(message)
  validateEmailHeaders(messageHeaders)

  return {
    from: asWorkerNameAddress(message.from),
    html: message.html,
    subject: message.subject,
    text: message.text,
    to,
    ...(workerAttachments.length > 0 ? { attachments: workerAttachments } : {}),
    ...(bcc !== undefined ? { bcc } : {}),
    ...(cc !== undefined ? { cc } : {}),
    ...(messageHeaders !== undefined ? { headers: messageHeaders } : {}),
    ...(replyTo !== undefined ? { replyTo } : {}),
  }
}

const buildRestMessageId = (message: EmailMessage): string => {
  if (message.messageId !== undefined) {
    return message.messageId
  }

  const randomId =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}.${Math.random().toString(36).slice(2)}`
  return `${REST_MESSAGE_ID_PREFIX}:${randomId}`
}

/**
 * Creates an adapter for Cloudflare Email Service.
 *
 * @param options - Cloudflare Email adapter options.
 * @returns An email adapter that sends through Cloudflare Email Service.
 *
 * @example
 * ```tsx
 * const adapter = CloudflareEmailAdapter({
 *   connector: RESTConnector({ accountId, apiToken }),
 * })
 *
 * await sendEmail({
 *   adapter,
 *   from: 'sender@example.com',
 *   to: 'recipient@example.com',
 *   subject: 'Welcome',
 *   jsx: <Html><Body><Text>Hello</Text></Body></Html>,
 * })
 * ```
 */
export const CloudflareEmailAdapter = (options: CloudflareEmailAdapterOptions): EmailAdapter =>
  preserveOneShotStreams({
    async send(message: EmailMessage, sendOptions?: EmailSendOptions): Promise<SendEmailReceipt> {
      const connector = options.connector
      const recipients = collectRecipients(message)
      const recipientError = getProviderRecipientError(message, recipients)
      if (recipientError !== undefined) {
        return failedReceipt([recipientError], {
          category: 'validation',
          permanent: true,
        })
      }

      if (sendOptions?.signal?.aborted) {
        return failedReceipt([getAbortReasonMessage(sendOptions.signal)], {
          category: 'timeout',
          permanent: false,
          rejected: recipients,
        })
      }

      try {
        const attachments = await resolveEmailAttachments(message.attachments, options.limits)

        let request: CloudflareEmailConnectorRequest
        if (connector.kind === 'rest') {
          request = {
            recipients,
            restPayload: buildRestPayload(message, attachments),
          }
        } else if (connector.kind === 'workers') {
          request = {
            recipients,
            workersPayload: buildWorkersPayload(message, attachments),
          }
        } else {
          request = {
            recipients,
            restPayload: buildRestPayload(message, attachments),
            workersPayload: buildWorkersPayload(message, attachments),
          }
        }

        const result = await connector.send(request, sendOptions)
        const accepted = [...result.delivered, ...result.queued]
        const queuedRecipients = result.queued.length > 0 ? result.queued : undefined

        if (accepted.length === 0) {
          const permanent = result.permanentBounces.length > 0
          return {
            successful: false,
            accepted,
            rejected: result.permanentBounces,
            errorMessages: [result.response],
            response: result.response,
            category: permanent ? 'recipients_rejected' : 'provider',
            permanent,
          }
        }

        return {
          successful: true,
          messageId: result.messageId ?? buildRestMessageId(message),
          accepted,
          rejected: result.permanentBounces,
          response: result.response,
          ...(queuedRecipients !== undefined ? { queued: true, queuedRecipients } : {}),
        }
      } catch (error) {
        if (error instanceof CloudflareEmailConnectorError) {
          const isValidation = isValidationError(error.cause)
          const permanent =
            error.status !== undefined
              ? isPermanentProviderFailure(error.status, error.unconfirmed)
              : error.unconfirmed || isValidation
          return failedReceipt(error.errorMessages, {
            rejected: error.rejected ?? recipients,
            cause: error.cause,
            category: isValidation ? 'validation' : 'provider',
            permanent,
            ...(error.status !== undefined ? { code: error.status } : {}),
            ...(error.retryAfterMs !== undefined ? { retryAfterMs: error.retryAfterMs } : {}),
            ...(error.response !== undefined ? { response: error.response } : {}),
          })
        }

        return failedReceipt([error instanceof Error ? error.message : String(error)], {
          rejected: recipients,
          cause: error,
          ...classifyFetchError(error),
        })
      }
    },
  })
