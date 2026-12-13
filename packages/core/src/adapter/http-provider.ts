import type { EmailMessage, EmailSendOptions, SendEmailReceipt } from '../index'
import { collectProviderRecipients, failedReceipt, getProviderRecipientError } from './provider'
import {
  classifyFetchError,
  fetchWithTimeoutAndRetry,
  getAbortReasonMessage,
  isPermanentProviderFailure,
  parseJsonBody,
  parseRetryAfterMs,
  readResponseBody,
  resolveAdapterFetch,
  validateApiBaseUrl,
  type RequestRetryOptions,
} from './utils'

export type HttpProviderBody = string | FormData

export type HttpProviderFetchInit<TBody extends HttpProviderBody> = {
  body: TBody
  headers: Record<string, string>
  method: 'POST'
  signal?: AbortSignal
}

export type HttpProviderOptions<TBody extends HttpProviderBody> = {
  apiBaseUrl?: string
  fetch?: (input: string, init: HttpProviderFetchInit<TBody>) => Promise<Response>
  retry?: RequestRetryOptions | boolean
  timeout?: number
  userAgent?: string
}

/**
 * What a provider read from its response. `unconfirmed` marks a failure where the
 * provider may still have accepted the message, which makes the receipt permanent.
 */
export type HttpProviderOutcome =
  | { accepted: true; messageId: string; response: string }
  | { accepted: false; errorMessages: string[]; unconfirmed: boolean }

export type HttpProvider<TBody extends HttpProviderBody> = {
  /** Provider name used in error messages, such as `Resend`. */
  name: string
  defaultApiBaseUrl: string
  options: HttpProviderOptions<TBody>
  /** Message checks that run after the abort check and before the request is built. */
  validate?: (message: EmailMessage) => string | undefined
  buildRequest: (
    message: EmailMessage,
  ) => Promise<{ path: string; body: TBody; headers: Record<string, string> }>
  readResponse: (
    response: Response,
    data: unknown,
    body: string,
    message: EmailMessage,
  ) => HttpProviderOutcome
}

const DEFAULT_USER_AGENT = 'hono-email'

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/**
 * Sends one message through a JSON or form HTTP email API and turns every outcome
 * into a receipt; it never throws.
 */
export const sendHttpProviderEmail = async <TBody extends HttpProviderBody>(
  provider: HttpProvider<TBody>,
  message: EmailMessage,
  sendOptions?: EmailSendOptions,
): Promise<SendEmailReceipt> => {
  const recipients = collectProviderRecipients(message)
  const recipientError = getProviderRecipientError(message, recipients)
  if (recipientError !== undefined) {
    return failedReceipt([recipientError], { category: 'validation', permanent: true })
  }

  if (sendOptions?.signal?.aborted) {
    return failedReceipt([getAbortReasonMessage(sendOptions.signal)], {
      category: 'timeout',
      permanent: false,
      rejected: recipients,
    })
  }

  const validationError = provider.validate?.(message)
  if (validationError !== undefined) {
    return failedReceipt([validationError], {
      category: 'validation',
      permanent: true,
      rejected: recipients,
    })
  }

  let request: Awaited<ReturnType<HttpProvider<TBody>['buildRequest']>>
  try {
    request = await provider.buildRequest(message)
  } catch (error) {
    return failedReceipt([errorMessage(error)], {
      cause: error,
      rejected: recipients,
      ...classifyFetchError(error),
    })
  }

  const { options } = provider
  try {
    const fetchImplementation = resolveAdapterFetch<HttpProviderFetchInit<TBody>>(
      options.fetch,
      `${provider.name}Adapter`,
    )
    const apiBaseUrl = options.apiBaseUrl ?? provider.defaultApiBaseUrl
    validateApiBaseUrl(apiBaseUrl, provider.name)
    const retry = sendOptions?.retry !== undefined ? sendOptions.retry : options.retry
    const signal = sendOptions?.signal
    const init: HttpProviderFetchInit<TBody> = {
      body: request.body,
      headers: { 'User-Agent': options.userAgent ?? DEFAULT_USER_AGENT, ...request.headers },
      method: 'POST',
      ...(signal !== undefined ? { signal } : {}),
    }
    const response = await fetchWithTimeoutAndRetry(
      fetchImplementation,
      `${apiBaseUrl.replace(/\/$/u, '')}${request.path}`,
      init,
      {
        ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
        ...(retry !== undefined ? { retry } : {}),
      },
    )
    const body = await readResponseBody(response)
    const outcome = provider.readResponse(response, parseJsonBody(body), body, message)

    if (!outcome.accepted) {
      const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'))
      return failedReceipt(outcome.errorMessages, {
        category: 'provider',
        code: response.status,
        permanent: isPermanentProviderFailure(response.status, outcome.unconfirmed),
        rejected: recipients,
        response: body,
        ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      })
    }

    return {
      successful: true,
      accepted: recipients,
      messageId: outcome.messageId,
      rejected: [],
      response: outcome.response,
    }
  } catch (error) {
    return failedReceipt([errorMessage(error)], {
      cause: error,
      rejected: recipients,
      ...classifyFetchError(error),
    })
  }
}
