import { describe, expect, test } from 'bun:test'

import { CloudflareEmailAdapter, RESTConnector } from '../cloudflare'
import type { EmailMessage, SendEmailReceipt } from '../index'
import { ResendAdapter, type ResendFetchInit } from '../resend'
import { FallbackAdapter } from './index'

const message: EmailMessage = {
  from: 'sender@example.com',
  to: 'recipient@example.com',
  subject: 'Hi',
  html: '<p>Hi</p>',
  text: 'Hi',
}

// Never answers, and rejects only when the request is aborted.
const hangUntilAborted = (signal: AbortSignal | undefined): Promise<Response> =>
  new Promise((_resolve, reject) => {
    signal?.addEventListener('abort', () => {
      reject(new DOMException('The operation was aborted.', 'AbortError'))
    })
  })

const countingBackup = () => {
  let sends = 0
  return {
    sends: () => sends,
    adapter: {
      async send(): Promise<SendEmailReceipt> {
        sends += 1
        return { successful: true, accepted: [], messageId: 'b', rejected: [], response: 'b' }
      },
    },
  }
}

describe('HTTP send timeouts', () => {
  test('Resend sends a timed-out request once and FallbackAdapter does not resend it', async () => {
    let requests = 0
    const backup = countingBackup()
    const receipt = await FallbackAdapter([
      ResendAdapter({
        apiKey: 'test',
        timeout: 10,
        retry: { maxAttempts: 3, initialInterval: 0 },
        fetch: (_input: string, init: ResendFetchInit) => {
          requests += 1
          return hangUntilAborted(init.signal)
        },
      }),
      backup.adapter,
    ]).send(message)

    expect(requests).toBe(1)
    expect(backup.sends()).toBe(0)
    expect(receipt).toMatchObject({ successful: false, category: 'timeout', permanent: true })
  })

  test('the Cloudflare REST connector reports a timed-out request as permanent', async () => {
    let requests = 0
    const receipt = await CloudflareEmailAdapter({
      connector: RESTConnector({
        accountId: 'account',
        apiToken: 'token',
        timeout: 10,
        retry: { maxAttempts: 3, initialInterval: 0 },
        fetch: (_input, init) => {
          requests += 1
          return hangUntilAborted(init.signal)
        },
      }),
    }).send(message)

    expect(requests).toBe(1)
    expect(receipt).toMatchObject({ successful: false, category: 'timeout', permanent: true })
  })

  test('a caller abort of a request in flight is permanent and stops the chain', async () => {
    const controller = new AbortController()
    const backup = countingBackup()
    const receipt = await FallbackAdapter([
      ResendAdapter({
        apiKey: 'test',
        retry: { maxAttempts: 3, initialInterval: 0 },
        fetch: (_input: string, init: ResendFetchInit) => {
          setTimeout(() => {
            controller.abort(new DOMException('Deadline passed', 'TimeoutError'))
          }, 5)
          return hangUntilAborted(init.signal)
        },
      }),
      backup.adapter,
    ]).send(message, { signal: controller.signal })

    expect(backup.sends()).toBe(0)
    expect(receipt).toMatchObject({
      successful: false,
      category: 'timeout',
      permanent: true,
      errorMessages: ['Deadline passed'],
    })
  })

  test('a connection failure without a timeout is still retried', async () => {
    let requests = 0
    const receipt = await ResendAdapter({
      apiKey: 'test',
      retry: { maxAttempts: 2, initialInterval: 0 },
      fetch: async () => {
        requests += 1
        if (requests === 1) throw new TypeError('fetch failed')
        return new Response(JSON.stringify({ id: 'email-id' }), { status: 200 })
      },
    }).send(message)

    expect(requests).toBe(2)
    expect(receipt.successful).toBe(true)
  })
})
