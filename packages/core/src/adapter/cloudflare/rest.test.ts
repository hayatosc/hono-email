import { describe, expect, test } from 'bun:test'

import { EmailValidationError } from '../utils'
import { CloudflareEmailAdapter } from './adapter'
import { RESTConnector, type CloudflareEmailFetch } from './rest'

const message = {
  from: 'sender@example.com',
  html: '<p>Hello</p>',
  subject: 'Hello',
  text: 'Hello',
  to: 'to@example.com',
}

const sendWith = (fetch: CloudflareEmailFetch) =>
  CloudflareEmailAdapter({
    connector: RESTConnector({ accountId: 'account', apiToken: 'token', fetch }),
  }).send(message)

const bodyThatBreaks = (status: number) =>
  new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"succ'))
        controller.error(new TypeError('socket hang up'))
      },
    }),
    { status },
  )

describe('RESTConnector', () => {
  test('treats a 2xx whose body cannot be read as permanent, since Cloudflare may have accepted', async () => {
    const receipt = await sendWith(async () => bodyThatBreaks(200))

    expect(receipt).toMatchObject({ successful: false, permanent: true, code: 200 })
  })

  test('keeps an unreadable 503 body transient', async () => {
    const receipt = await sendWith(async () => bodyThatBreaks(503))

    expect(receipt).toMatchObject({ successful: false, permanent: false, code: 503 })
  })

  test('treats invalid JSON after a 2xx as permanent', async () => {
    const receipt = await sendWith(async () => new Response('<html>', { status: 200 }))

    expect(receipt).toMatchObject({ successful: false, permanent: true })
  })

  const ok = (result: { delivered: string[]; permanent_bounces: string[]; queued: string[] }) =>
    Response.json({ errors: [], messages: [], result, success: true })

  const sendWithOptions = (
    fetch: CloudflareEmailFetch,
    options: {
      timeout?: number
      retry?: boolean | { maxAttempts: number; initialInterval: number }
    },
    signal?: AbortSignal,
  ) =>
    CloudflareEmailAdapter({
      connector: RESTConnector({ accountId: 'account', apiToken: 'token', fetch, ...options }),
    }).send(message, signal === undefined ? undefined : { signal })

  test('does not retry a 5xx by default', async () => {
    let calls = 0
    const receipt = await sendWith(async () => {
      calls += 1
      return new Response('bad gateway', { status: 502 })
    })

    expect(calls).toBe(1)
    expect(receipt).toMatchObject({ successful: false, permanent: false, code: 502 })
  })

  test('retries a 5xx when retry is enabled, then succeeds', async () => {
    let calls = 0
    const receipt = await sendWithOptions(
      async () => {
        calls += 1
        return calls === 1
          ? new Response('', { status: 503 })
          : ok({ delivered: ['to@example.com'], permanent_bounces: [], queued: [] })
      },
      { retry: { maxAttempts: 2, initialInterval: 1 } },
    )

    expect(calls).toBe(2)
    expect(receipt.successful).toBe(true)
  })

  test('an HTML error page keeps the status and stays transient for 5xx', async () => {
    const receipt = await sendWith(
      async () => new Response('<html>502 Bad Gateway</html>', { status: 502 }),
    )

    expect(receipt).toMatchObject({ successful: false, permanent: false, code: 502 })
  })

  test('no response before the timeout is a permanent timeout', async () => {
    const receipt = await sendWithOptions(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            reject(new DOMException('aborted', 'AbortError'))
          })
        }),
      { timeout: 20 },
    )

    expect(receipt).toMatchObject({ successful: false, category: 'timeout', permanent: true })
  })

  test('a 2xx body that stalls past the timeout is a permanent timeout', async () => {
    const receipt = await sendWithOptions(
      async (_input, init) =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              init.signal?.addEventListener('abort', () => {
                controller.error(new DOMException('aborted', 'AbortError'))
              })
            },
          }),
          { status: 200 },
        ),
      { timeout: 20 },
    )

    expect(receipt).toMatchObject({ successful: false, category: 'timeout', permanent: true })
  })

  test('a caller abort before sending makes no request', async () => {
    let calls = 0
    const controller = new AbortController()
    controller.abort(new Error('stop'))
    const receipt = await sendWithOptions(
      async () => {
        calls += 1
        return ok({ delivered: [], permanent_bounces: [], queued: [] })
      },
      {},
      controller.signal,
    )

    expect(calls).toBe(0)
    expect(receipt).toMatchObject({ successful: false, permanent: false })
  })

  test('reports permanently bounced recipients as rejected', async () => {
    const receipt = await CloudflareEmailAdapter({
      connector: RESTConnector({
        accountId: 'account',
        apiToken: 'token',
        fetch: async () =>
          ok({ delivered: ['a@example.com'], permanent_bounces: ['b@example.com'], queued: [] }),
      }),
    }).send({ ...message, to: ['a@example.com', 'b@example.com'] })

    expect(receipt.accepted).toEqual(['a@example.com'])
    expect(receipt.rejected).toEqual(['b@example.com'])
  })
})

describe('workers-kind connector errors', () => {
  const workers = (send: () => Promise<never>) =>
    CloudflareEmailAdapter({
      connector: { kind: 'workers', send },
    }).send({ ...message, to: ['a@example.com', 'b@example.com'] })

  test('a binding error is a transient failure that rejects every recipient', async () => {
    const receipt = await workers(() => Promise.reject(new Error('binding unavailable')))

    expect(receipt).toMatchObject({
      successful: false,
      permanent: false,
      rejected: ['a@example.com', 'b@example.com'],
      errorMessages: ['binding unavailable'],
    })
  })

  test('a validation error from the connector is permanent', async () => {
    const receipt = await workers(() => Promise.reject(new EmailValidationError('bad sender')))

    expect(receipt).toMatchObject({ successful: false, category: 'validation', permanent: true })
  })
})
