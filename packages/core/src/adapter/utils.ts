import type { EmailErrorCategory } from '../email'

const EMAIL_VALIDATION_ERROR_BRAND = Symbol.for('hono-email.validation-error')

/**
 * Error thrown when an email message, attachment, header, or adapter configuration is invalid.
 * Built-in adapters classify instances as permanent `'validation'` failures without relying on
 * error-message regexes.
 */
export class EmailValidationError extends Error {
  readonly category: EmailErrorCategory = 'validation'
  readonly permanent: true = true

  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'EmailValidationError'
    Object.defineProperty(this, EMAIL_VALIDATION_ERROR_BRAND, { value: true })
  }
}

export const getAbortReasonMessage = (signal: AbortSignal): string => {
  const reason: unknown = signal.reason
  if (typeof reason === 'object' && reason !== null && 'message' in reason) {
    const message = reason.message
    if (typeof message === 'string') return message
  }
  return 'The operation was aborted.'
}

export const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

export const CRLF = '\r\n'

export const bytesToBase64 = (bytes: Uint8Array): string => {
  let output = ''
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0
    const second = bytes[index + 1] ?? 0
    const third = bytes[index + 2] ?? 0
    const combined = (first << 16) | (second << 8) | third

    output += BASE64_ALPHABET[(combined >> 18) & 0x3f]
    output += BASE64_ALPHABET[(combined >> 12) & 0x3f]
    output += index + 1 < bytes.length ? BASE64_ALPHABET[(combined >> 6) & 0x3f] : '='
    output += index + 2 < bytes.length ? BASE64_ALPHABET[combined & 0x3f] : '='
  }

  return output
}

export const base64ToBytes = (value: string, invalidDataErrorMessage: string): Uint8Array => {
  const sanitized = value.replace(/\s+/g, '')
  let bits = 0
  let bitCount = 0
  const output: number[] = []

  const padding = sanitized.indexOf('=')
  const data = padding < 0 ? sanitized : sanitized.slice(0, padding)
  // Data after the padding (two encodings joined together) would be dropped silently,
  // and one leftover character cannot encode a byte. Missing padding loses nothing.
  if ((padding >= 0 && !/^=+$/.test(sanitized.slice(padding))) || data.length % 4 === 1) {
    throw new EmailValidationError(invalidDataErrorMessage)
  }

  for (const character of data) {
    const index = BASE64_ALPHABET.indexOf(character)
    if (index < 0) {
      throw new EmailValidationError(invalidDataErrorMessage)
    }

    bits = (bits << 6) | index
    bitCount += 6

    if (bitCount >= 8) {
      bitCount -= 8
      output.push((bits >> bitCount) & 0xff)
    }
  }

  return Uint8Array.from(output)
}

export const normalizeLineEndings = (value: string): string => value.replace(/\r\n|\r|\n/g, CRLF)

// WHATWG `hostname` is `::1`. Node and Bun currently return `[::1]`.
const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

/**
 * Ensures an HTTP adapter's `apiBaseUrl` uses HTTPS (allowing plain HTTP only for loopback hosts).
 */
export const validateApiBaseUrl = (url: string, adapterName: string): void => {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch (error) {
    throw new EmailValidationError(
      `${adapterName} adapter requires HTTPS. API tokens must not be sent over plaintext. ${url} is not a valid URL.`,
      { cause: error },
    )
  }
  if (parsed.protocol === 'https:') {
    return
  }
  if (parsed.protocol === 'http:' && LOOPBACK_HOSTNAMES.has(parsed.hostname)) {
    return
  }
  throw new EmailValidationError(
    `${adapterName} adapter requires HTTPS. API tokens must not be sent over plaintext.`,
  )
}

export const resolveAdapterFetch = <TInit extends RequestInit>(
  fetchImplementation: ((input: string, init: TInit) => Promise<Response>) | undefined,
  adapterName: string,
): ((input: string, init: TInit) => Promise<Response>) => {
  const resolvedFetch = fetchImplementation ?? globalThis.fetch
  if (resolvedFetch === undefined) {
    throw new EmailValidationError(`${adapterName} requires a fetch implementation.`)
  }
  return resolvedFetch
}

export const readResponseBody = async (response: Response): Promise<string> => {
  try {
    return await response.text()
  } catch {
    return ''
  }
}

export const parseJsonBody = (body: string): unknown => {
  if (body === '') {
    return undefined
  }
  try {
    return JSON.parse(body) as unknown
  } catch {
    return undefined
  }
}

/**
 * Parses HTTP Retry-After header into a delay in milliseconds.
 * Supports both delay-seconds and HTTP-date formats.
 */
export const parseRetryAfterMs = (retryAfter: string | null | undefined): number | undefined => {
  if (retryAfter === null || retryAfter === undefined || retryAfter === '') {
    return undefined
  }

  const trimmed = retryAfter.trim()
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed)
    return Number.isSafeInteger(seconds) ? seconds * 1000 : undefined
  }

  // Reject signed or decimal numbers before Date.parse, which parses strings like "-5" as dates.
  if (/^[+-]?\d+(?:\.\d+)?$/.test(trimmed)) {
    return undefined
  }

  const dateMs = Date.parse(trimmed)
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, dateMs - Date.now())
  }

  return undefined
}

/**
 * Classifies whether an HTTP response status represents a permanent failure (cannot succeed on retry).
 * 408 (Request Timeout), 429 (Too Many Requests), and 5xx are transient (false).
 * 409 (Conflict) and other 4xx client errors (400, 401, 403, 404, 422, etc.) are permanent (true).
 */
export const isPermanentHttpStatus = (status: number): boolean => {
  if (status === 408 || status === 429 || status >= 500) {
    return false
  }

  return status >= 400 && status < 500
}

/**
 * Whether a provider response that was not a confirmed acceptance must not be sent again.
 *
 * An explicit HTTP error uses {@link isPermanentHttpStatus}. `unconfirmed` means the status
 * was 2xx but the body did not prove the provider rejected the message, so the payload may
 * already be queued. 408 is not `unconfirmed`: the server timed out waiting for the request,
 * and the retry loop still does not repeat that status.
 */
export const isPermanentProviderFailure = (status: number, unconfirmed: boolean): boolean =>
  unconfirmed || isPermanentHttpStatus(status)

/**
 * Node and Bun report a bad fetch URL as a TypeError. This package's own
 * validation throws EmailValidationError instead of matching message text.
 */
export const isInvalidUrlTypeError = (error: unknown): error is TypeError =>
  error instanceof TypeError && /^Invalid URL/i.test(error.message)

/**
 * Abort and runtime timeouts from fetch, SMTP, and SES. Call this instead of
 * matching `timed out` at the catch site.
 */
export const isTimeoutError = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'AbortError' || /timed out/i.test(error.message))

/**
 * Fetch rejects a header value that is not a ByteString. The wording differs
 * between Node and Bun.
 */
export const isInvalidFetchHeaderValue = (error: unknown): error is TypeError =>
  error instanceof TypeError &&
  (/ByteString/i.test(error.message) || /^Header ['"].+['"] has invalid value/i.test(error.message))

/**
 * Determines whether an error is a permanent message or configuration validation error.
 */
export const isValidationError = (error: unknown): boolean => {
  if (!(error instanceof Error)) {
    return false
  }

  if (
    error instanceof EmailValidationError ||
    Reflect.get(error, EMAIL_VALIDATION_ERROR_BRAND) === true
  ) {
    return true
  }

  if (error.name === 'ValidationException' || error.name === 'MessageRejected') {
    return true
  }

  return isInvalidUrlTypeError(error)
}

/**
 * A send request that reached its `timeout`. The provider may already have received the
 * payload, so the request is neither retried nor handed to a fallback adapter.
 */
export class HttpRequestTimeoutError extends Error {
  override name = 'TimeoutError'

  constructor(timeout: number, cause: unknown) {
    super(`HTTP request timed out after ${timeout} ms.`, { cause })
  }
}

/**
 * The caller's signal aborted a send request that was already in flight. Like a timeout,
 * the provider may have received it, so the receipt is permanent.
 */
export class HttpRequestAbortedError extends Error {
  override name = 'AbortError'

  constructor(signal: AbortSignal) {
    super(getAbortReasonMessage(signal), { cause: signal.reason })
  }
}

/**
 * Classifies an unknown fetch or network error into category and permanence.
 */
export const classifyFetchError = (
  error: unknown,
): { category: EmailErrorCategory; permanent: boolean } => {
  if (error instanceof Error) {
    if (isValidationError(error)) {
      return { category: 'validation', permanent: true }
    }

    if (error instanceof HttpRequestTimeoutError || error instanceof HttpRequestAbortedError) {
      return { category: 'timeout', permanent: true }
    }

    if (isTimeoutError(error)) {
      return { category: 'timeout', permanent: false }
    }
  }

  return { category: 'connection', permanent: false }
}

export type RequestRetryOptions = {
  maxAttempts?: number
  initialInterval?: number
  /** Longest wait between attempts. A longer `Retry-After` ends retrying and returns the response. */
  maxInterval?: number
  backoffFactor?: number
  /** 'full' (random between 0 and backoff delay) | 'none' (fixed backoff). Defaults to 'none'. */
  jitter?: 'full' | 'none'
}

const DEFAULT_TIMEOUT = 30000
const DEFAULT_MAX_ATTEMPTS = 3
const DEFAULT_INITIAL_INTERVAL = 1000
const DEFAULT_MAX_INTERVAL = 10000
const DEFAULT_BACKOFF_FACTOR = 2

/**
 * Sleeps for the specified milliseconds, or rejects immediately if the AbortSignal is aborted.
 */
export const sleepWithSignal = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const onAbort = () => {
      if (timer !== undefined) {
        clearTimeout(timer)
      }
      reject(signal?.reason ?? new DOMException('The operation was aborted.', 'AbortError'))
    }

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true })
      if (signal.aborted) {
        signal.removeEventListener('abort', onAbort)
        onAbort()
        return
      }
    }

    timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
  })

/**
 * Computes backoff delay with optional Full Jitter.
 */
export const computeBackoffDelay = (
  attempt: number,
  options: {
    initialInterval: number
    maxInterval: number
    backoffFactor: number
    jitter?: 'full' | 'none'
  },
): number => {
  const exponent = Math.max(0, attempt - 1)
  const exponential = Math.min(
    options.initialInterval * Math.pow(options.backoffFactor, exponent),
    options.maxInterval,
  )
  if (options.jitter === 'full') {
    return Math.floor(Math.random() * exponential)
  }
  return exponential
}

// A caller abort always wins. A timeout after a 2xx is reported as a timeout, since the
// provider may have accepted the message; after an error status the caller still
// classifies the failure by status.
const bodyReadFailure = (
  error: unknown,
  response: Response,
  timer: AbortSignal,
  callerSignal: AbortSignal | undefined,
  timeout: number,
): unknown => {
  if (callerSignal?.aborted) return new HttpRequestAbortedError(callerSignal)
  if (timer.aborted && response.ok) return new HttpRequestTimeoutError(timeout, error)
  return error
}

type FetchRetryOptions = {
  timeout?: number | undefined
  retry?: RequestRetryOptions | boolean | undefined
}

/**
 * Fetches with retries; the timeout covers only the response headers. Use
 * `fetchAndReadWithTimeoutAndRetry` when the body must be read within the timeout.
 */
export const fetchWithTimeoutAndRetry = async <T extends { signal?: AbortSignal }>(
  fetchFn: (input: string, init: T) => Promise<Response>,
  input: string,
  init: T,
  options: FetchRetryOptions,
): Promise<Response> =>
  (await fetchAndReadWithTimeoutAndRetry(fetchFn, input, init, options, async () => undefined))
    .response

/**
 * Fetches with retries and runs `read` on the final response while the timeout is still
 * armed, so a server that sends headers and then stalls cannot hang the send. The
 * response is the one `fetchFn` returned (its `url`, `redirected` and `type` intact).
 */
export const fetchAndReadWithTimeoutAndRetry = async <T extends { signal?: AbortSignal }, R>(
  fetchFn: (input: string, init: T) => Promise<Response>,
  input: string,
  init: T,
  options: FetchRetryOptions,
  read: (response: Response) => Promise<R>,
): Promise<{ response: Response; body: R }> => {
  const timeout = options.timeout ?? DEFAULT_TIMEOUT
  const retryOpts =
    typeof options.retry === 'boolean'
      ? options.retry
        ? {}
        : { maxAttempts: 1 }
      : (options.retry ?? {})

  const maxAttempts = retryOpts.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
  const initialInterval = retryOpts.initialInterval ?? DEFAULT_INITIAL_INTERVAL
  const maxInterval = retryOpts.maxInterval ?? DEFAULT_MAX_INTERVAL
  const backoffFactor = retryOpts.backoffFactor ?? DEFAULT_BACKOFF_FACTOR
  const jitter = retryOpts.jitter ?? 'none'

  let attempt = 0
  while (true) {
    attempt++
    const controller = new AbortController()
    let timeoutId: ReturnType<typeof setTimeout> | undefined

    const signal = init.signal
      ? AbortSignal.any([init.signal, controller.signal])
      : controller.signal

    const promise = fetchFn(input, {
      ...init,
      signal,
    })

    if (timeout > 0) {
      timeoutId = setTimeout(() => {
        controller.abort()
      }, timeout)
    }

    let response: Response
    try {
      response = await promise

      const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'))
      // Retrying before Retry-After violates the server's request, and sleeping past
      // maxInterval blocks send() unboundedly, so a longer Retry-After ends retrying.
      const shouldRetry =
        (response.status >= 500 || response.status === 429) &&
        attempt < maxAttempts &&
        (retryAfterMs === undefined || retryAfterMs <= maxInterval)
      if (shouldRetry) {
        if (timeoutId !== undefined) {
          clearTimeout(timeoutId)
        }
        if (response.body) {
          try {
            await response.body.cancel()
          } catch {
            // Ignore error during body cancellation
          }
        }

        const delay =
          retryAfterMs ??
          computeBackoffDelay(attempt, {
            initialInterval,
            maxInterval,
            backoffFactor,
            jitter,
          })
        await sleepWithSignal(delay, init.signal)
        continue
      }

      // Fall through with the timer still armed; the body is read below.
    } catch (error: unknown) {
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId)
      }

      if (init.signal?.aborted) {
        throw new HttpRequestAbortedError(init.signal)
      }

      // Only the timer aborts the inner controller.
      if (controller.signal.aborted) {
        throw new HttpRequestTimeoutError(timeout, error)
      }

      if (attempt < maxAttempts) {
        const delay = computeBackoffDelay(attempt, {
          initialInterval,
          maxInterval,
          backoffFactor,
          jitter,
        })
        await sleepWithSignal(delay, init.signal)
        continue
      }

      throw error
    }

    // Read failures are not retried: the request already reached the server.
    let body: R
    try {
      body = await read(response)
    } catch (readError: unknown) {
      if (timeoutId !== undefined) clearTimeout(timeoutId)
      throw bodyReadFailure(readError, response, controller.signal, init.signal, timeout)
    }
    if (timeoutId !== undefined) clearTimeout(timeoutId)
    // `read` may swallow the abort (an empty body is a valid answer to it).
    const swallowed = bodyReadFailure(undefined, response, controller.signal, init.signal, timeout)
    if (swallowed !== undefined) throw swallowed
    return { response, body }
  }
}
