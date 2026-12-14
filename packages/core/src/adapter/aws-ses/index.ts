import { SendEmailCommand } from '@aws-sdk/client-sesv2'
import type { Attachment, SendEmailCommandInput } from '@aws-sdk/client-sesv2'

import { preserveOneShotStreams, resolveEmailAttachments } from '../attachment'
import type { EmailErrorCategory, EmailMessage, SendEmailReceipt } from '../index'
import {
  formatEmailAddress,
  toAddressList,
  validateEmailHeaders,
  resolveMessageHeaders,
} from '../message'
import { collectProviderRecipients, failedReceipt } from '../provider'
import {
  EmailValidationError,
  getAbortReasonMessage,
  isPermanentHttpStatus,
  isTimeoutError,
  isValidationError,
} from '../utils'
import type { SesAdapterOptions, SesEmailAdapter, SesSendOptions } from './types'

export { renderEmailMessage, sendEmail } from '../index'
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
  FailedSendReceipt,
  SendEmailOptions,
  SendEmailReceipt,
  SuccessfulSendReceipt,
} from '../index'
export type { SesAdapterOptions, SesClient, SesEmailAdapter, SesSendOptions } from './types'

const buildInput = async (
  message: EmailMessage,
  defaults: SesAdapterOptions,
  options: SesSendOptions,
): Promise<SendEmailCommandInput> => {
  const messageHeaders = resolveMessageHeaders(message)
  validateEmailHeaders(messageHeaders)
  const from = formatEmailAddress(message.from)
  const to = toAddressList(message.to).map(formatEmailAddress)
  const cc = toAddressList(message.cc).map(formatEmailAddress)
  const bcc = toAddressList(message.bcc).map(formatEmailAddress)
  const replyTo = toAddressList(message.replyTo).map(formatEmailAddress)
  const resolved = await resolveEmailAttachments(message.attachments, defaults.limits)
  const attachments = resolved.map((attachment): Attachment => {
    if (attachment.filename === undefined) {
      throw new EmailValidationError('SES attachments require a filename.')
    }
    return {
      FileName: attachment.filename,
      RawContent: attachment.content,
      ContentType: attachment.contentType,
      ContentDisposition: attachment.contentDisposition === 'inline' ? 'INLINE' : 'ATTACHMENT',
      ContentTransferEncoding: 'BASE64',
      ...(attachment.cid !== undefined ? { ContentId: attachment.cid } : {}),
    }
  })
  const configurationSetName = options.configurationSetName ?? defaults.configurationSetName
  const tags = Object.entries({ ...defaults.tags, ...options.tags }).map(([Name, Value]) => ({
    Name,
    Value,
  }))
  const headers = Object.entries(messageHeaders ?? {}).map(([Name, Value]) => ({ Name, Value }))

  return {
    FromEmailAddress: from,
    Destination: {
      ...(to.length > 0 ? { ToAddresses: to } : {}),
      ...(cc.length > 0 ? { CcAddresses: cc } : {}),
      ...(bcc.length > 0 ? { BccAddresses: bcc } : {}),
    },
    Content: {
      Simple: {
        Subject: { Data: message.subject, Charset: 'UTF-8' },
        Body: {
          Html: { Data: message.html, Charset: 'UTF-8' },
          Text: { Data: message.text, Charset: 'UTF-8' },
        },
        ...(headers.length > 0 ? { Headers: headers } : {}),
        ...(attachments.length > 0 ? { Attachments: attachments } : {}),
      },
    },
    ...(replyTo.length > 0 ? { ReplyToAddresses: replyTo } : {}),
    ...(configurationSetName !== undefined ? { ConfigurationSetName: configurationSetName } : {}),
    ...(tags.length > 0 ? { EmailTags: tags } : {}),
  }
}

const getAwsHttpStatusCode = (error: unknown): number | undefined => {
  if (typeof error !== 'object' || error === null || !('$metadata' in error)) {
    return undefined
  }
  const metadata = Reflect.get(error, '$metadata')
  if (typeof metadata !== 'object' || metadata === null || !('httpStatusCode' in metadata)) {
    return undefined
  }
  const status = Reflect.get(metadata, 'httpStatusCode')
  return typeof status === 'number' ? status : undefined
}

/**
 * Sends through a caller-owned AWS SDK v3 SESv2Client. The SDK owns authentication,
 * signing, networking, and retries. Reuse the adapter across Lambda invocations.
 */
export const SesAdapter = (defaults: SesAdapterOptions): SesEmailAdapter =>
  preserveOneShotStreams({
    async send(message: EmailMessage, options: SesSendOptions = {}): Promise<SendEmailReceipt> {
      const recipients = collectProviderRecipients(message)
      if (recipients.length === 0) {
        return failedReceipt(['Email message must include at least one recipient.'], {
          category: 'validation',
          permanent: true,
        })
      }

      const signal = options.signal ?? options.abortSignal
      if (signal?.aborted) {
        return failedReceipt([getAbortReasonMessage(signal)], {
          category: 'timeout',
          permanent: false,
          rejected: recipients,
        })
      }

      try {
        const input = await buildInput(message, defaults, options)
        const result = await defaults.client.send(
          new SendEmailCommand(input),
          signal === undefined ? undefined : { abortSignal: signal },
        )
        if (!result.MessageId) {
          // The SDK only resolves on a 2xx, so SES may have accepted the message. Like an
          // unconfirmed HTTP provider response, this must not trigger a fallback resend.
          return failedReceipt(['SES returned no message ID.'], {
            rejected: recipients,
            category: 'provider',
            permanent: true,
          })
        }

        return {
          successful: true,
          messageId: result.MessageId,
          accepted: recipients,
          rejected: [],
          response: `SES accepted email ${result.MessageId}.`,
        }
      } catch (error) {
        const isValidation = isValidationError(error)

        const httpStatus = getAwsHttpStatusCode(error)

        const category: EmailErrorCategory = isValidation
          ? 'validation'
          : httpStatus !== undefined
            ? 'provider'
            : isTimeoutError(error)
              ? 'timeout'
              : 'connection'

        // A request that timed out, or that the caller aborted while it was in flight, may
        // already have reached SES, so it must not be sent again.
        const timedOut =
          httpStatus === undefined &&
          (signal?.aborted === true ||
            (error instanceof Error && error.name !== 'AbortError' && isTimeoutError(error)))
        const permanent = isValidation
          ? true
          : httpStatus !== undefined
            ? isPermanentHttpStatus(httpStatus)
            : timedOut

        return failedReceipt([error instanceof Error ? error.message : String(error)], {
          cause: error,
          rejected: recipients,
          category,
          permanent,
          ...(httpStatus !== undefined ? { code: httpStatus } : {}),
        })
      }
    },
  })

export default SesAdapter
