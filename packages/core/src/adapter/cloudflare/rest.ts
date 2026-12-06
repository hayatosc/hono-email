import type { EmailSendOptions } from '../index'
import { EmailValidationError, fetchWithTimeoutAndRetry, parseRetryAfterMs } from '../utils'
import type {
  CloudflareEmailConnector,
  CloudflareEmailConnectorRequest,
  CloudflareEmailConnectorResult,
  CloudflareEmailRestConnectorOptions,
} from './types'
import { CloudflareEmailConnectorError } from './types'

export type {
  CloudflareEmailConnector,
  CloudflareEmailConnectorRequest,
  CloudflareEmailConnectorResult,
  CloudflareEmailFetch,
  CloudflareEmailFetchInit,
  CloudflareEmailRestAttachment,
  CloudflareEmailNameAddress,
  CloudflareEmailRecipientField,
  CloudflareEmailRestConnectorOptions,
  CloudflareEmailRestPayload,
} from './types'

const DEFAULT_API_BASE_URL = 'https://api.cloudflare.com/client/v4'

const validateApiBaseUrl = (url: string): void => {
  if (!url.startsWith('http://')) {
    return
  }
  const { hostname } = new URL(url)
  if (hostname === 'localhost' || hostname === '127.0.0.1') {
    return
  }
  throw new EmailValidationError(
    'Cloudflare REST adapter requires HTTPS. API tokens must not be sent over plaintext.',
  )
}

export type CloudflareApiMessage = {
  code?: number
  message: string
}

type CloudflareRestResult = {
  delivered: string[]
  permanent_bounces: string[]
  queued: string[]
}

type CloudflareRestResponse = {
  errors: CloudflareApiMessage[]
  messages: CloudflareApiMessage[]
  result: CloudflareRestResult | null
  success: boolean
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')

const isCloudflareApiMessage = (value: unknown): value is CloudflareApiMessage => {
  if (!isRecord(value) || typeof value.message !== 'string') {
    return false
  }

  return value.code === undefined || typeof value.code === 'number'
}

const isCloudflareRestResult = (value: unknown): value is CloudflareRestResult =>
  isRecord(value) &&
  isStringArray(value.delivered) &&
  isStringArray(value.permanent_bounces) &&
  isStringArray(value.queued)

const isCloudflareRestResponse = (value: unknown): value is CloudflareRestResponse =>
  isRecord(value) &&
  typeof value.success === 'boolean' &&
  Array.isArray(value.errors) &&
  value.errors.every(isCloudflareApiMessage) &&
  Array.isArray(value.messages) &&
  value.messages.every(isCloudflareApiMessage) &&
  (value.result === null || isCloudflareRestResult(value.result))

const formatApiMessage = (message: CloudflareApiMessage): string =>
  message.code === undefined ? message.message : `${message.code}: ${message.message}`

const readJsonResponse = async (response: Response): Promise<unknown> => {
  const text = await response.text()
  if (text === '') {
    return undefined
  }

  try {
    return JSON.parse(text) as unknown
  } catch (error) {
    const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'))
    throw new CloudflareEmailConnectorError(['Cloudflare Email REST API returned invalid JSON.'], {
      cause: error,
      status: response.status,
      ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    })
  }
}

const buildResponseText = (result: CloudflareRestResult): string =>
  `Cloudflare Email Service delivered ${result.delivered.length}, queued ${result.queued.length}, bounced ${result.permanent_bounces.length}.`

const createMissingFetchError = (): Error =>
  new EmailValidationError('Cloudflare REST connector requires a fetch implementation.')

/**
 * Creates a Cloudflare Email REST API connector.
 *
 * @param options - REST API account, token, and optional fetch settings.
 * @returns A Cloudflare Email connector.
 *
 * @example
 * ```ts
 * const connector = RESTConnector({
 *   accountId: 'account-id',
 *   apiToken: 'api-token',
 * })
 * ```
 */
export const RESTConnector = (
  options: CloudflareEmailRestConnectorOptions,
): CloudflareEmailConnector => {
  const fetchImplementation = options.fetch ?? globalThis.fetch
  if (fetchImplementation === undefined) {
    throw createMissingFetchError()
  }

  return {
    kind: 'rest' as const,
    async send(
      request: CloudflareEmailConnectorRequest,
      sendOptions?: EmailSendOptions,
    ): Promise<CloudflareEmailConnectorResult> {
      const apiBaseUrl = options.apiBaseUrl ?? DEFAULT_API_BASE_URL
      validateApiBaseUrl(apiBaseUrl)
      const retry =
        sendOptions?.retry !== undefined
          ? sendOptions.retry
          : options.retry !== undefined
            ? options.retry
            : false
      const timeout = options.timeout ?? 0
      const signal = sendOptions?.signal
      const response = await fetchWithTimeoutAndRetry(
        fetchImplementation,
        `${apiBaseUrl}/accounts/${encodeURIComponent(options.accountId)}/email/sending/send`,
        {
          body: JSON.stringify(request.restPayload),
          headers: {
            Authorization: `Bearer ${options.apiToken}`,
            'Content-Type': 'application/json',
          },
          method: 'POST' as const,
          ...(signal !== undefined ? { signal } : {}),
        },
        {
          timeout,
          retry,
        },
      )
      const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'))
      const json = await readJsonResponse(response)
      if (!isCloudflareRestResponse(json)) {
        throw new CloudflareEmailConnectorError(
          ['Cloudflare Email REST API returned an unexpected response.'],
          {
            status: response.status,
            ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
          },
        )
      }

      if (!response.ok || !json.success || json.result === null) {
        const errorMessages = json.errors.map(formatApiMessage)
        throw new CloudflareEmailConnectorError(
          errorMessages.length > 0
            ? errorMessages
            : ['Cloudflare Email REST API rejected the email.'],
          {
            rejected: request.recipients,
            response: JSON.stringify(json),
            status: response.status,
            ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
          },
        )
      }

      return {
        delivered: json.result.delivered,
        permanentBounces: json.result.permanent_bounces,
        queued: json.result.queued,
        response: buildResponseText(json.result),
      }
    },
  }
}

export default RESTConnector
