import { describe, expect, test } from 'bun:test'

import { CloudflareEmailAdapter } from './cloudflare'
import { RESTConnector } from './cloudflare/rest'
import { FallbackAdapter } from './fallback'
import type { EmailAdapter, EmailMessage, SendEmailReceipt } from './index'
import { MailgunAdapter } from './mailgun'
import { PostmarkAdapter } from './postmark'
import { ResendAdapter } from './resend'

const message: EmailMessage = {
  from: 'sender@example.com',
  to: 'recipient@example.com',
  subject: 'Hi',
  html: '<p>Hi</p>',
  text: 'Hi',
}

const backup = (): { adapter: EmailAdapter; sends: () => number } => {
  let sends = 0
  return {
    sends: () => sends,
    adapter: {
      async send(): Promise<SendEmailReceipt> {
        sends += 1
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

describe('unconfirmed HTTP success', () => {
  test('does not fall back when a 2xx body does not prove rejection', async () => {
    const cases: Array<[string, EmailAdapter]> = [
      [
        'resend empty',
        ResendAdapter({
          apiKey: 'test',
          retry: false,
          fetch: async () => new Response('', { status: 200 }),
        }),
      ],
      [
        'resend html',
        ResendAdapter({
          apiKey: 'test',
          retry: false,
          fetch: async () => new Response('<html>ok</html>', { status: 200 }),
        }),
      ],
      [
        'mailgun empty',
        MailgunAdapter({
          apiKey: 'test',
          domain: 'example.com',
          retry: false,
          fetch: async () => new Response('', { status: 200 }),
        }),
      ],
      [
        'postmark empty',
        PostmarkAdapter({
          serverToken: 'test',
          retry: false,
          fetch: async () => new Response(' ', { status: 200 }),
        }),
      ],
      [
        'cloudflare invalid json',
        CloudflareEmailAdapter({
          connector: RESTConnector({
            accountId: 'account',
            apiToken: 'token',
            retry: false,
            fetch: async () => new Response('not-json', { status: 200 }),
          }),
        }),
      ],
      [
        'cloudflare success without a result',
        CloudflareEmailAdapter({
          connector: RESTConnector({
            accountId: 'account',
            apiToken: 'token',
            retry: false,
            fetch: async () =>
              new Response(
                JSON.stringify({ success: true, errors: [], messages: [], result: null }),
                { status: 200 },
              ),
          }),
        }),
      ],
    ]

    for (const [label, adapter] of cases) {
      const next = backup()
      const receipt = await FallbackAdapter([adapter, next.adapter]).send(message)
      expect(next.sends(), label).toBe(0)
      expect(receipt, label).toMatchObject({ successful: false, permanent: true })
    }
  })

  test('still falls back when the 2xx body is the provider error document', async () => {
    const cases: Array<[string, EmailAdapter]> = [
      [
        'resend',
        ResendAdapter({
          apiKey: 'test',
          retry: false,
          fetch: async () =>
            new Response(JSON.stringify({ name: 'invalid', message: 'bad' }), { status: 200 }),
        }),
      ],
      [
        'mailgun',
        MailgunAdapter({
          apiKey: 'test',
          domain: 'example.com',
          retry: false,
          fetch: async () =>
            new Response(JSON.stringify({ message: 'Forbidden' }), { status: 200 }),
        }),
      ],
      [
        'postmark',
        PostmarkAdapter({
          serverToken: 'test',
          retry: false,
          fetch: async () =>
            new Response(JSON.stringify({ ErrorCode: 406, Message: 'inactive' }), { status: 200 }),
        }),
      ],
      [
        'cloudflare',
        CloudflareEmailAdapter({
          connector: RESTConnector({
            accountId: 'account',
            apiToken: 'token',
            retry: false,
            fetch: async () =>
              new Response(
                JSON.stringify({
                  success: false,
                  errors: [{ message: 'nope' }],
                  messages: [],
                  result: null,
                }),
                { status: 200 },
              ),
          }),
        }),
      ],
    ]

    for (const [label, adapter] of cases) {
      const next = backup()
      const receipt = await FallbackAdapter([adapter, next.adapter]).send(message)
      expect(next.sends(), label).toBe(1)
      expect(receipt, label).toMatchObject({ successful: true, messageId: 'backup' })
    }
  })
})
