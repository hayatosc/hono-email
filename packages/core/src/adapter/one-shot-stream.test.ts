import { describe, expect, test } from 'bun:test'

import { preserveOneShotStreams, resolveEmailAttachments } from './attachment'
import { FallbackAdapter } from './fallback'
import type { EmailAdapter, EmailMessage, SendEmailReceipt } from './index'
import { ResendAdapter } from './resend'
import { VoidEmailAdapter } from './void'

const message = (stream: ReadableStream<Uint8Array> | undefined): EmailMessage => ({
  from: 'sender@example.com',
  to: 'recipient@example.com',
  subject: 'Hi',
  html: '<p>Hi</p>',
  text: 'Hi',
  ...(stream !== undefined ? { attachments: [{ filename: 'file.bin', content: stream }] } : {}),
})

const bytes = (): ReadableStream<Uint8Array> =>
  new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array([1, 2, 3]))
      controller.close()
    },
  })

const backup = (): { adapter: EmailAdapter; sends: () => number; bytes: () => Promise<number> } => {
  let sends = 0
  let seen = 0
  return {
    sends: () => sends,
    bytes: async () => seen,
    adapter: {
      async send(delivered): Promise<SendEmailReceipt> {
        sends += 1
        const content = delivered.attachments?.[0]?.content
        if (content instanceof ReadableStream) {
          const reader = content.getReader()
          while (true) {
            const chunk = await reader.read()
            if (chunk.done) {
              break
            }
            seen += chunk.value.byteLength
          }
        }
        return {
          successful: true,
          accepted: ['recipient@example.com'],
          messageId: 'backup',
          rejected: [],
          response: 'backup',
        }
      },
    },
  }
}

describe('one-shot attachment streams', () => {
  test('does not fall back after Resend read the stream and the provider failed', async () => {
    const next = backup()
    const receipt = await FallbackAdapter([
      ResendAdapter({
        apiKey: 'test',
        fetch: async () => new Response('no', { status: 500 }),
        retry: { maxAttempts: 1, initialInterval: 0, maxInterval: 0 },
      }),
      next.adapter,
    ]).send(message(bytes()))

    expect(receipt.successful).toBe(false)
    if (!receipt.successful) {
      expect(receipt.permanent).toBe(true)
    }
    expect(next.sends()).toBe(0)
  })

  test('still falls back when the failed send did not read a stream', async () => {
    const next = backup()
    const receipt = await FallbackAdapter([
      ResendAdapter({
        apiKey: 'test',
        fetch: async () => new Response('no', { status: 500 }),
        retry: { maxAttempts: 1, initialInterval: 0, maxInterval: 0 },
      }),
      next.adapter,
    ]).send(message(undefined))

    expect(receipt).toMatchObject({ successful: true, messageId: 'backup' })
    expect(next.sends()).toBe(1)
  })

  test('does not fall back after Void read the stream and reported a transient rejection', async () => {
    const next = backup()
    const receipt = await FallbackAdapter([
      VoidEmailAdapter({
        sendEmail: async () => ({
          ok: false,
          deliveries: [
            {
              ok: false,
              recipient: 'recipient@example.com',
              error: { code: 'QUOTA_EXCEEDED', message: 'quota' },
              state: 'failed',
            },
          ],
        }),
      }),
      next.adapter,
    ]).send(message(bytes()))

    expect(receipt.successful).toBe(false)
    if (!receipt.successful) {
      expect(receipt.permanent).toBe(true)
    }
    expect(next.sends()).toBe(0)
    expect(await next.bytes()).toBe(0)
  })

  test('a non-extensible error after the stream is read still stops fallback', async () => {
    const next = backup()
    const frozen = Object.freeze(new Error('frozen'))
    const adapter = preserveOneShotStreams({
      async send(delivered) {
        await resolveEmailAttachments(delivered.attachments)
        throw frozen
      },
    })

    let thrown: unknown
    try {
      await FallbackAdapter([adapter, next.adapter]).send(message(bytes()))
    } catch (error) {
      thrown = error
    }
    expect(thrown).toMatchObject({ message: 'frozen', permanent: true, cause: frozen })
    expect(next.sends()).toBe(0)
  })
})
