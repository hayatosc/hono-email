import type { EmailAdapter, EmailMessage, EmailSendOptions, SendEmailReceipt } from '../index'
import {
  buildProviderEmailPayload,
  collectProviderRecipients,
  failedReceipt,
  getProviderRecipientError,
} from '../provider'
import {
  EmailValidationError,
  classifyFetchError,
  getAbortReasonMessage,
  fetchWithTimeoutAndRetry,
  isPermanentHttpStatus,
  parseRetryAfterMs,
} from '../utils'
import type {
  ResendAdapterOptions,
  ResendAttachment,
  ResendErrorResponse,
  ResendFetch,
  ResendPayload,
  ResendSuccessResponse,
} from './types'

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
  EmailTransport,
  FailedSendReceipt,
  SendEmailOptions,
  SendEmailReceipt,
  SuccessfulSendReceipt,
} from '../index'
export type {
  ResendAdapterOptions,
  ResendAttachment,
  ResendErrorResponse,
  ResendFetch,
  ResendFetchInit,
  ResendPayload,
  ResendSuccessResponse,
} from './types'

const DEFAULT_API_BASE_URL = 'https://api.resend.com'
const DEFAULT_USER_AGENT = 'hono-email'
const MAX_IDEMPOTENCY_KEY_LENGTH = 256

const hasNonLatin1 = (value: string): boolean => {
  for (let index = 0; index < value.length; index++) {
    if (value.charCodeAt(index) > 0xff) {
      return true
    }
  }
  return false
}

const validateApiBaseUrl = (url: string): void => {
  if (!url.startsWith('http://')) {
    return
  }
  const { hostname } = new URL(url)
  if (hostname === 'localhost' || hostname === '127.0.0.1') {
    return
  }
  throw new EmailValidationError(
    'Resend adapter requires HTTPS. API tokens must not be sent over plaintext.',
  )
}

const getFetch = (fetchImplementation: ResendFetch | undefined): ResendFetch => {
  const resolvedFetch = fetchImplementation ?? globalThis.fetch
  if (resolvedFetch === undefined) {
    throw new EmailValidationError('ResendAdapter requires a fetch implementation.')
  }

  return resolvedFetch
}

const readResponseBody = async (response: Response): Promise<string> => {
  try {
    return await response.text()
  } catch {
    return ''
  }
}

const parseJson = (body: string): unknown => {
  if (body === '') {
    return undefined
  }

  try {
    return JSON.parse(body) as unknown
  } catch {
    return undefined
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const isResendSuccessResponse = (value: unknown): value is ResendSuccessResponse =>
  isRecord(value) && typeof value.id === 'string'

const asErrorMessage = (value: unknown, response: Response, body: string): string => {
  if (isRecord(value)) {
    const error = value as ResendErrorResponse
    const message = typeof error.message === 'string' ? error.message : undefined
    const name = typeof error.name === 'string' ? error.name : undefined

    if (name !== undefined && message !== undefined) {
      return `${name}: ${message}`
    }

    if (message !== undefined) {
      return message
    }
  }

  if (body !== '') {
    return body
  }

  return `Resend API returned ${response.status} ${response.statusText}.`
}

const buildResendPayload = async (
  message: EmailMessage,
  options: ResendAdapterOptions,
): Promise<ResendPayload> => {
  const providerPayload = await buildProviderEmailPayload(
    message,
    options.limits === undefined ? {} : { limits: options.limits },
  )
  const { replyTo, attachments, ...rest } = providerPayload

  const resendAttachments = attachments?.map(
    ({ contentId, contentType, ...attachment }): ResendAttachment => ({
      ...attachment,
      content_type: contentType,
      ...(contentId !== undefined ? { content_id: contentId } : {}),
    }),
  )

  return {
    ...rest,
    ...(resendAttachments !== undefined && resendAttachments.length > 0
      ? { attachments: resendAttachments }
      : {}),
    ...(replyTo !== undefined ? { reply_to: replyTo } : {}),
  }
}

/**
 * Creates an adapter for the Resend Email API.
 *
 * @param options - Resend adapter options.
 * @returns An email adapter that sends through Resend.
 *
 * @example
 * ```tsx
 * const adapter = ResendAdapter({ apiKey: 're_xxxxxxxxx' })
 * ```
 */
export const ResendAdapter = (options: ResendAdapterOptions): EmailAdapter => ({
  async send(message: EmailMessage, sendOptions?: EmailSendOptions): Promise<SendEmailReceipt> {
    const recipients = collectProviderRecipients(message)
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

    if (message.idempotencyKey !== undefined && message.idempotencyKey !== '') {
      if (/[\r\n]/.test(message.idempotencyKey)) {
        return failedReceipt(['idempotencyKey must not contain line breaks.'], {
          rejected: recipients,
          permanent: true,
          category: 'validation',
        })
      }
      if (hasNonLatin1(message.idempotencyKey)) {
        return failedReceipt(['idempotencyKey must not contain characters above U+00FF.'], {
          rejected: recipients,
          permanent: true,
          category: 'validation',
        })
      }
      if (message.idempotencyKey.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
        return failedReceipt(
          [`idempotencyKey must not exceed ${MAX_IDEMPOTENCY_KEY_LENGTH} characters.`],
          {
            rejected: recipients,
            permanent: true,
            category: 'validation',
          },
        )
      }
    }

    let payload: ResendPayload
    try {
      payload = await buildResendPayload(message, options)
    } catch (error) {
      return failedReceipt([error instanceof Error ? error.message : String(error)], {
        cause: error,
        rejected: recipients,
        ...classifyFetchError(error),
      })
    }

    try {
      const fetchImplementation = getFetch(options.fetch)
      const apiBaseUrl = options.apiBaseUrl ?? DEFAULT_API_BASE_URL
      validateApiBaseUrl(apiBaseUrl)
      const retry = sendOptions?.retry !== undefined ? sendOptions.retry : options.retry
      const signal = sendOptions?.signal
      const response = await fetchWithTimeoutAndRetry(
        fetchImplementation,
        `${apiBaseUrl.replace(/\/$/u, '')}/emails`,
        {
          body: JSON.stringify(payload),
          headers: {
            Authorization: `Bearer ${options.apiKey}`,
            'Content-Type': 'application/json',
            'User-Agent': options.userAgent ?? DEFAULT_USER_AGENT,
            ...(message.idempotencyKey !== undefined && message.idempotencyKey !== ''
              ? { 'Idempotency-Key': message.idempotencyKey }
              : {}),
          },
          method: 'POST',
          ...(signal !== undefined ? { signal } : {}),
        },
        {
          ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
          ...(retry !== undefined ? { retry } : {}),
        },
      )
      const body = await readResponseBody(response)
      const data = parseJson(body)

      if (!response.ok || !isResendSuccessResponse(data)) {
        const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'))
        return failedReceipt([asErrorMessage(data, response, body)], {
          category: 'provider',
          code: response.status,
          permanent: isPermanentHttpStatus(response.status),
          rejected: recipients,
          response: body,
          ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
        })
      }

      return {
        successful: true,
        accepted: recipients,
        messageId: data.id,
        rejected: [],
        response: `Resend accepted email ${data.id}.`,
      }
    } catch (error) {
      return failedReceipt([error instanceof Error ? error.message : String(error)], {
        cause: error,
        rejected: recipients,
        ...classifyFetchError(error),
      })
    }
  },
})

export default ResendAdapter
