import { describe, expect, test } from 'bun:test'

import { rejection, throwingRejection } from '../../../../test-utils/promise'
import {
  EmailValidationError,
  HttpRequestAbortedError,
  HttpRequestTimeoutError,
  classifyFetchError,
  computeBackoffDelay,
  fetchAndReadWithTimeoutAndRetry,
  fetchWithTimeoutAndRetry,
  getAbortReasonMessage,
  isPermanentHttpStatus,
  isValidationError,
  parseRetryAfterMs,
  sleepWithSignal,
} from './utils'

describe('getAbortReasonMessage', () => {
  test('preserves a custom Error message', () => {
    expect(getAbortReasonMessage(AbortSignal.abort(new Error('Cancelled')))).toBe('Cancelled')
  })

  test('uses the default when the reason has no string message', () => {
    expect(getAbortReasonMessage(AbortSignal.abort({ message: 42 }))).toBe(
      'The operation was aborted.',
    )
  })
})

describe('fetchWithTimeoutAndRetry', () => {
  test('returns successful response directly', async () => {
    const fetchFn = async (_input: string, _init?: { signal?: AbortSignal }) =>
      new Response('ok', { status: 200 })
    const res = await fetchWithTimeoutAndRetry(fetchFn, 'http://example.com', {}, { timeout: 1000 })
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('ok')
  })

  test('retries on 5xx status codes', async () => {
    let attempts = 0
    const fetchFn = async (_input: string, _init?: { signal?: AbortSignal }) => {
      attempts++
      if (attempts < 3) {
        return new Response('error', { status: 500 })
      }
      return new Response('ok', { status: 200 })
    }

    const res = await fetchWithTimeoutAndRetry(
      fetchFn,
      'http://example.com',
      {},
      {
        timeout: 1000,
        retry: {
          maxAttempts: 3,
          initialInterval: 1,
          maxInterval: 10,
          backoffFactor: 2,
        },
      },
    )

    expect(res.status).toBe(200)
    expect(attempts).toBe(3)
  })

  test('gives up retrying after maxAttempts', async () => {
    let attempts = 0
    const fetchFn = async (_input: string, _init?: { signal?: AbortSignal }) => {
      attempts++
      return new Response('error', { status: 502 })
    }

    const res = await fetchWithTimeoutAndRetry(
      fetchFn,
      'http://example.com',
      {},
      {
        timeout: 1000,
        retry: {
          maxAttempts: 2,
          initialInterval: 1,
          maxInterval: 10,
        },
      },
    )

    expect(res.status).toBe(502)
    expect(attempts).toBe(2)
  })

  test('does not retry a request that timed out, since the provider may have received it', async () => {
    let attempts = 0
    const fetchFn = async (_input: string, init?: { signal?: AbortSignal }) => {
      attempts++
      await new Promise<void>((resolve, reject) => {
        const timeoutId = setTimeout(() => {
          resolve()
        }, 50)
        init?.signal?.addEventListener('abort', () => {
          clearTimeout(timeoutId)
          reject(new DOMException('The operation was aborted.', 'AbortError'))
        })
      })
      return new Response('ok', { status: 200 })
    }

    const error = await rejection(
      fetchWithTimeoutAndRetry(
        fetchFn,
        'http://example.com',
        {},
        { timeout: 10, retry: { maxAttempts: 3, initialInterval: 1 } },
      ),
    )

    expect(attempts).toBe(1)
    expect(error).toBeInstanceOf(HttpRequestTimeoutError)
    expect(classifyFetchError(error)).toEqual({ category: 'timeout', permanent: true })
  })

  test('retries on network error throw', async () => {
    let attempts = 0
    const fetchFn = async (_input: string, _init?: { signal?: AbortSignal }) => {
      attempts++
      if (attempts < 3) {
        throw new TypeError('Failed to fetch')
      }
      return new Response('ok', { status: 200 })
    }

    const res = await fetchWithTimeoutAndRetry(
      fetchFn,
      'http://example.com',
      {},
      {
        timeout: 1000,
        retry: {
          maxAttempts: 3,
          initialInterval: 1,
        },
      },
    )

    expect(res.status).toBe(200)
    expect(attempts).toBe(3)
  })

  test('does not retry when retry option is false', async () => {
    let attempts = 0
    const fetchFn = async (_input: string, _init?: { signal?: AbortSignal }) => {
      attempts++
      return new Response('error', { status: 500 })
    }

    const res = await fetchWithTimeoutAndRetry(
      fetchFn,
      'http://example.com',
      {},
      {
        timeout: 1000,
        retry: false,
      },
    )

    expect(res.status).toBe(500)
    expect(attempts).toBe(1)
  })

  test('retries with default settings when retry option is true', async () => {
    let attempts = 0
    const fetchFn = async (_input: string, _init?: { signal?: AbortSignal }) => {
      attempts++
      if (attempts < 2) {
        return new Response('error', { status: 503 })
      }
      return new Response('ok', { status: 200 })
    }

    const res = await fetchWithTimeoutAndRetry(
      fetchFn,
      'http://example.com',
      {},
      {
        timeout: 1000,
        retry: true,
      },
    )

    expect(res.status).toBe(200)
    expect(attempts).toBe(2)
  })

  test('retries on HTTP 429 and respects Retry-After header', async () => {
    let attempts = 0
    const fetchFn = async (_input: string, _init?: { signal?: AbortSignal }) => {
      attempts++
      if (attempts === 1) {
        return new Response('rate limit', {
          status: 429,
          headers: { 'Retry-After': '1' },
        })
      }
      return new Response('ok', { status: 200 })
    }

    const start = Date.now()
    const res = await fetchWithTimeoutAndRetry(
      fetchFn,
      'http://example.com',
      {},
      {
        timeout: 2000,
        retry: {
          maxAttempts: 2,
          initialInterval: 10,
        },
      },
    )
    const duration = Date.now() - start

    expect(res.status).toBe(200)
    expect(attempts).toBe(2)
    expect(duration).toBeGreaterThanOrEqual(900)
  })

  test('immediately throws and does not retry if caller aborts via custom signal', async () => {
    let attempts = 0
    const fetchFn = async (_input: string, init?: { signal?: AbortSignal }) => {
      attempts++
      if (init?.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError')
      }
      throw new TypeError('Network error')
    }

    const controller = new AbortController()
    controller.abort()

    expect(
      await throwingRejection(
        fetchWithTimeoutAndRetry(
          fetchFn,
          'http://example.com',
          { signal: controller.signal },
          {
            timeout: 1000,
            retry: {
              maxAttempts: 3,
              initialInterval: 1,
            },
          },
        ),
      ),
    ).toThrow()

    expect(attempts).toBe(1)
  })
})

describe('parseRetryAfterMs', () => {
  test('returns undefined for empty, null, or undefined values', () => {
    expect(parseRetryAfterMs(undefined)).toBeUndefined()
    expect(parseRetryAfterMs(null)).toBeUndefined()
    expect(parseRetryAfterMs('')).toBeUndefined()
  })

  test('parses integer seconds into milliseconds', () => {
    expect(parseRetryAfterMs('0')).toBe(0)
    expect(parseRetryAfterMs('5')).toBe(5000)
    expect(parseRetryAfterMs('120')).toBe(120000)
  })

  test('parses HTTP date strings into milliseconds from now', () => {
    const futureDate = new Date(Date.now() + 60000).toUTCString()
    const ms = parseRetryAfterMs(futureDate)
    expect(ms).toBeDefined()
    expect(ms).toBeGreaterThanOrEqual(50000)
    expect(ms).toBeLessThanOrEqual(61000)
  })

  test('returns undefined for invalid format', () => {
    expect(parseRetryAfterMs('not-a-number-or-date')).toBeUndefined()
    expect(parseRetryAfterMs('-5')).toBeUndefined()
    expect(parseRetryAfterMs('1.5')).toBeUndefined()
    expect(parseRetryAfterMs('0abc')).toBeUndefined()
  })
})

describe('isPermanentHttpStatus', () => {
  test('marks client errors as permanent by default', () => {
    expect(isPermanentHttpStatus(400)).toBe(true)
    expect(isPermanentHttpStatus(401)).toBe(true)
    expect(isPermanentHttpStatus(403)).toBe(true)
    expect(isPermanentHttpStatus(404)).toBe(true)
    expect(isPermanentHttpStatus(409)).toBe(true)
    expect(isPermanentHttpStatus(422)).toBe(true)
  })

  test('marks transient 4xx status codes as non-permanent', () => {
    expect(isPermanentHttpStatus(408)).toBe(false)
    expect(isPermanentHttpStatus(429)).toBe(false)
  })

  test('marks 5xx server errors as non-permanent', () => {
    expect(isPermanentHttpStatus(500)).toBe(false)
    expect(isPermanentHttpStatus(502)).toBe(false)
    expect(isPermanentHttpStatus(503)).toBe(false)
    expect(isPermanentHttpStatus(504)).toBe(false)
  })
})

describe('isValidationError', () => {
  test('identifies EmailValidationError instances and external validation errors', () => {
    const validationError = new EmailValidationError('Invalid email address')
    expect(validationError).toBeInstanceOf(Error)
    expect(validationError.name).toBe('EmailValidationError')
    expect(validationError.category).toBe('validation')
    expect(validationError.permanent).toBe(true)
    expect(isValidationError(validationError)).toBe(true)

    const brandedError = Object.assign(new Error('Cross-bundle validation failure'), {
      [Symbol.for('hono-email.validation-error')]: true,
    })
    expect(isValidationError(brandedError)).toBe(true)

    expect(
      isValidationError(Object.assign(new Error('Rejected'), { name: 'ValidationException' })),
    ).toBe(true)
    expect(
      isValidationError(Object.assign(new Error('Rejected'), { name: 'MessageRejected' })),
    ).toBe(true)
    expect(isValidationError(new TypeError('Invalid URL'))).toBe(true)
  })

  test('does not classify plain untyped errors by message wording', () => {
    expect(
      isValidationError(new Error('Provider says recipient must contain a single address')),
    ).toBe(false)
    expect(isValidationError(new Error('Invalid email address'))).toBe(false)
    expect(isValidationError(new Error('Invalid SMTP response: 550 Mailbox unavailable'))).toBe(
      false,
    )
    expect(isValidationError(new Error('Failed to fetch'))).toBe(false)
    expect(isValidationError(new Error('Connection reset by peer'))).toBe(false)
    expect(isValidationError(undefined)).toBe(false)
    expect(isValidationError('string error')).toBe(false)
  })
})

describe('classifyFetchError', () => {
  test('classifies timeout and abort errors', () => {
    const abortError = new DOMException('The operation was aborted.', 'AbortError')
    expect(classifyFetchError(abortError)).toEqual({ category: 'timeout', permanent: false })

    const timeoutError = new Error('Request timed out after 30000ms.')
    expect(classifyFetchError(timeoutError)).toEqual({ category: 'timeout', permanent: false })

    const timedOutValidation = new EmailValidationError('The "timed out" template is invalid.')
    expect(classifyFetchError(timedOutValidation)).toEqual({
      category: 'validation',
      permanent: true,
    })
  })

  test('classifies EmailValidationError and invalid URL TypeErrors', () => {
    const invalidEmail = new EmailValidationError('Invalid email address')
    expect(classifyFetchError(invalidEmail)).toEqual({ category: 'validation', permanent: true })

    const invalidUrl = new TypeError('Invalid URL')
    expect(classifyFetchError(invalidUrl)).toEqual({ category: 'validation', permanent: true })
  })

  test('classifies generic network/connection errors', () => {
    const connError = new TypeError('Failed to fetch')
    expect(classifyFetchError(connError)).toEqual({ category: 'connection', permanent: false })
  })
})

describe('computeBackoffDelay', () => {
  test('computes deterministic exponential backoff when jitter is none', () => {
    const options = {
      initialInterval: 1000,
      maxInterval: 5000,
      backoffFactor: 2,
      jitter: 'none' as const,
    }

    expect(computeBackoffDelay(1, options)).toBe(1000)
    expect(computeBackoffDelay(2, options)).toBe(2000)
    expect(computeBackoffDelay(3, options)).toBe(4000)
    expect(computeBackoffDelay(4, options)).toBe(5000) // capped at maxInterval
  })

  test('computes full jitter within [0, exponentialDelay] range', () => {
    const options = {
      initialInterval: 1000,
      maxInterval: 5000,
      backoffFactor: 2,
      jitter: 'full' as const,
    }

    for (let i = 0; i < 50; i++) {
      const delay = computeBackoffDelay(2, options)
      expect(delay).toBeGreaterThanOrEqual(0)
      expect(delay).toBeLessThan(2000)
      expect(Number.isInteger(delay)).toBe(true)
    }
  })
})

describe('sleepWithSignal', () => {
  test('resolves after specified milliseconds', async () => {
    const start = Date.now()
    await sleepWithSignal(20)
    const elapsed = Date.now() - start
    expect(elapsed).toBeGreaterThanOrEqual(15)
  })

  test('rejects immediately if signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort(new DOMException('Custom abort reason', 'AbortError'))

    expect(await throwingRejection(sleepWithSignal(1000, controller.signal))).toThrow(
      'Custom abort reason',
    )
  })

  test('rejects immediately when signal aborts during sleep', async () => {
    const controller = new AbortController()
    const start = Date.now()
    const sleepPromise = sleepWithSignal(2000, controller.signal)

    setTimeout(() => {
      controller.abort()
    }, 20)

    expect(await throwingRejection(sleepPromise)).toThrow()
    const elapsed = Date.now() - start
    expect(elapsed).toBeLessThan(500)
  })
})

describe('fetchWithTimeoutAndRetry signal and retry options', () => {
  test('aborts immediately during retry sleep if signal is aborted', async () => {
    const controller = new AbortController()
    let attempts = 0
    const fetchFn = async (_input: string, _init?: { signal?: AbortSignal }) => {
      attempts++
      return new Response('rate limited', { status: 429 })
    }

    const start = Date.now()
    const promise = fetchWithTimeoutAndRetry(
      fetchFn,
      'http://example.com',
      { signal: controller.signal },
      {
        retry: {
          maxAttempts: 3,
          initialInterval: 5000,
          maxInterval: 10000,
        },
      },
    )

    setTimeout(() => {
      controller.abort()
    }, 30)

    expect(await throwingRejection(promise)).toThrow()
    const elapsed = Date.now() - start
    expect(elapsed).toBeLessThan(500)
    expect(attempts).toBe(1)
  })

  test('disables retries when retry is false', async () => {
    let attempts = 0
    const fetchFn = async () => {
      attempts++
      return new Response('server error', { status: 500 })
    }

    const response = await fetchWithTimeoutAndRetry(
      fetchFn,
      'http://example.com',
      {},
      {
        retry: false,
      },
    )

    expect(response.status).toBe(500)
    expect(attempts).toBe(1)
  })

  test('stops retrying when Retry-After exceeds maxInterval', async () => {
    let attempts = 0
    const fetchFn = async () => {
      attempts++
      return new Response('too many requests', {
        status: 429,
        headers: { 'retry-after': '60' },
      })
    }

    const start = Date.now()
    const response = await fetchWithTimeoutAndRetry(
      fetchFn,
      'http://example.com',
      {},
      { retry: { maxAttempts: 3, maxInterval: 50 } },
    )

    expect(response.status).toBe(429)
    expect(attempts).toBe(1)
    expect(Date.now() - start).toBeLessThan(500)
  })

  test('honors Retry-After header with 0 second delay', async () => {
    let attempts = 0
    const fetchFn = async () => {
      attempts++
      if (attempts === 1) {
        return new Response('too many requests', {
          status: 429,
          headers: { 'retry-after': '0' },
        })
      }
      return new Response('ok', { status: 200 })
    }

    const response = await fetchWithTimeoutAndRetry(
      fetchFn,
      'http://example.com',
      {},
      {
        retry: {
          maxAttempts: 2,
        },
      },
    )

    expect(response.status).toBe(200)
    expect(attempts).toBe(2)
  })

  test('ignores malformed or negative Retry-After values and falls back to backoff', async () => {
    for (const malformedHeader of ['-5', '0abc']) {
      let attempts = 0
      const start = Date.now()
      const fetchFn = async () => {
        attempts++
        if (attempts === 1) {
          return new Response('too many requests', {
            status: 429,
            headers: { 'retry-after': malformedHeader },
          })
        }
        return new Response('ok', { status: 200 })
      }

      const response = await fetchWithTimeoutAndRetry(
        fetchFn,
        'https://example.com',
        {},
        {
          retry: {
            maxAttempts: 2,
            initialInterval: 40,
            maxInterval: 40,
            jitter: 'none',
          },
        },
      )

      const elapsed = Date.now() - start
      expect(response.status).toBe(200)
      expect(attempts).toBe(2)
      expect(elapsed, `malformed Retry-After "${malformedHeader}"`).toBeGreaterThanOrEqual(30)
    }
  })
})

describe('fetchWithTimeoutAndRetry body timeout', () => {
  test('times out a response whose body stalls after the headers', async () => {
    const fetchFn = async (_input: string, init: { signal?: AbortSignal }) =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"id":'))
            init.signal?.addEventListener('abort', () => {
              controller.error(new DOMException('aborted', 'AbortError'))
            })
          },
        }),
        { status: 200 },
      )

    const error = await rejection(
      fetchAndReadWithTimeoutAndRetry(
        fetchFn,
        'https://example.com',
        {},
        { timeout: 20, retry: false },
        (response) => response.text(),
      ),
    )
    expect(error).toBeInstanceOf(HttpRequestTimeoutError)
  })

  const stalledBody = (status: number) => async (_input: string, init: { signal?: AbortSignal }) =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          init.signal?.addEventListener('abort', () => {
            controller.error(new DOMException('aborted', 'AbortError'))
          })
        },
      }),
      { status },
    )

  test('reports a 2xx timeout even when read swallows the body error', async () => {
    const error = await rejection(
      fetchAndReadWithTimeoutAndRetry(
        stalledBody(200),
        'https://example.com',
        {},
        { timeout: 20, retry: false },
        async (response) => response.text().catch(() => ''),
      ),
    )
    expect(error).toBeInstanceOf(HttpRequestTimeoutError)
  })

  test('leaves a stalled error-status body to the caller', async () => {
    const { response, body } = await fetchAndReadWithTimeoutAndRetry(
      stalledBody(400),
      'https://example.com',
      {},
      { timeout: 20, retry: false },
      async (response) => response.text().catch(() => 'unreadable'),
    )
    expect(response.status).toBe(400)
    expect(body).toBe('unreadable')
  })

  test('does not retry when read throws, and rethrows its error', async () => {
    let attempts = 0
    const readError = new Error('bad body')
    const error = await rejection(
      fetchAndReadWithTimeoutAndRetry(
        async () => {
          attempts += 1
          return new Response('x')
        },
        'https://example.com',
        {},
        { timeout: 1000, retry: { maxAttempts: 3, initialInterval: 1 } },
        () => Promise.reject(readError),
      ),
    )
    expect(error).toBe(readError)
    expect(attempts).toBe(1)
  })

  test('reports a caller abort during the body read as an abort', async () => {
    const caller = new AbortController()
    const promise = fetchAndReadWithTimeoutAndRetry(
      stalledBody(200),
      'https://example.com',
      { signal: caller.signal },
      { timeout: 1000, retry: false },
      (response) => response.text(),
    )
    setTimeout(() => caller.abort(new Error('stop')), 10)
    const error = await rejection(promise)
    expect(error).toBeInstanceOf(HttpRequestAbortedError)
  })

  test('returns the fetched Response itself, keeping url, redirected and type', async () => {
    const server = Bun.serve({
      port: 0,
      fetch(request) {
        const url = new URL(request.url)
        return url.pathname === '/start'
          ? Response.redirect(new URL('/final', url).href, 302)
          : Response.json({ ok: true })
      },
    })
    try {
      const fetched: Response[] = []
      const { response, body } = await fetchAndReadWithTimeoutAndRetry(
        async (input, init: { signal?: AbortSignal }) => {
          const result = await fetch(input, init)
          fetched.push(result)
          return result
        },
        new URL('/start', server.url).href,
        {},
        { timeout: 1000, retry: false },
        async (response): Promise<unknown> => response.json(),
      )
      expect(fetched).toEqual([response])
      expect(fetched[0]).toBe(response)
      expect(response.redirected).toBe(true)
      expect(response.url).toBe(new URL('/final', server.url).href)
      expect(body).toEqual({ ok: true })

      const plain = await fetchWithTimeoutAndRetry(
        (input, init: { signal?: AbortSignal }) => fetch(input, init),
        new URL('/start', server.url).href,
        {},
        { timeout: 1000, retry: false },
      )
      expect(plain.redirected).toBe(true)
      expect(plain.url).toBe(new URL('/final', server.url).href)
      expect(await plain.json()).toEqual({ ok: true })
    } finally {
      await server.stop(true)
    }
  })

  test('returns the body of a 204 response without failing', async () => {
    const response = await fetchWithTimeoutAndRetry(
      async () => new Response(null, { status: 204 }),
      'https://example.com',
      {},
      { timeout: 1000 },
    )
    expect(response.status).toBe(204)
    expect(await response.text()).toBe('')
  })
})
