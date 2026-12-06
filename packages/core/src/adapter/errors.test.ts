import { describe, expect, test } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'

import { SesAdapter } from './aws-ses'
import { CloudflareEmailAdapter } from './cloudflare'
import { RESTConnector } from './cloudflare/rest'
import type { EmailAdapter, EmailMessage } from './index'
import { MailgunAdapter } from './mailgun'
import { PostmarkAdapter } from './postmark'
import { ResendAdapter } from './resend'
import { SendGridAdapter } from './sendgrid'
import { SmtpTransport } from './smtp'
import { VoidEmailAdapter } from './void'

const message: EmailMessage = {
  from: 'sender@example.com',
  to: 'recipient@example.com',
  subject: 'Welcome',
  html: '<p>Hello</p>',
  text: 'Hello',
}

const adapters: Array<[string, (failure: Error) => EmailAdapter]> = [
  [
    'SMTP',
    (failure) =>
      new SmtpTransport({
        hostname: 'smtp.example.com',
        port: 465,
        secure: true,
        connector: {
          connect() {
            throw failure
          },
        },
      }),
  ],
  [
    'Resend',
    (failure) =>
      ResendAdapter({
        apiKey: 'test',
        retry: false,
        fetch: async () => {
          throw failure
        },
      }),
  ],
  [
    'SendGrid',
    (failure) =>
      SendGridAdapter({
        apiKey: 'test',
        retry: false,
        fetch: async () => {
          throw failure
        },
      }),
  ],
  [
    'Postmark',
    (failure) =>
      PostmarkAdapter({
        serverToken: 'test',
        retry: false,
        fetch: async () => {
          throw failure
        },
      }),
  ],
  [
    'Mailgun',
    (failure) =>
      MailgunAdapter({
        apiKey: 'test',
        domain: 'example.com',
        retry: false,
        fetch: async () => {
          throw failure
        },
      }),
  ],
  [
    'Cloudflare',
    (failure) =>
      CloudflareEmailAdapter({
        connector: {
          kind: 'rest',
          async send() {
            throw failure
          },
        },
      }),
  ],
  [
    'AWS SES',
    (failure) =>
      SesAdapter({
        client: {
          async send() {
            throw failure
          },
        },
      }),
  ],
]

const allAdapters: Array<[string, (failure: Error) => EmailAdapter]> = [
  ...adapters,
  [
    'Void',
    (failure) =>
      VoidEmailAdapter({
        async sendEmail() {
          throw failure
        },
      }),
  ],
]

describe('built-in adapter error contract', () => {
  test.each(adapters)('%s reports delivery failures as receipts', async (_name, create) => {
    const failure = new Error('Delivery unavailable')
    const adapter = create(failure)
    try {
      const receipt = await adapter.send(message)
      expect(receipt).toMatchObject({
        successful: false,
        accepted: [],
        errorMessages: ['Delivery unavailable'],
        cause: failure,
        category: 'connection',
        permanent: false,
      })
    } finally {
      if (adapter instanceof SmtpTransport) await adapter.close()
    }
  })

  test.each(allAdapters)(
    '%s reports invalid message headers as receipts before delivery',
    async (_name, create) => {
      const adapter = create(new Error('Delivery must not be attempted'))
      try {
        const receipt = await adapter.send({
          ...message,
          headers: { 'X-Test': 'value\r\nInjected: yes' },
        })
        expect(receipt).toMatchObject({
          successful: false,
          accepted: [],
          errorMessages: ['X-Test must not contain line breaks.'],
          category: 'validation',
          permanent: true,
        })
      } finally {
        if (adapter instanceof SmtpTransport) await adapter.close()
      }
    },
  )

  test.each(allAdapters)(
    '%s classifies attachments without content, path, or href as permanent validation',
    async (_name, create) => {
      const adapter = create(new Error('Delivery must not be attempted'))
      try {
        const receipt = await adapter.send({
          ...message,
          attachments: [{ filename: 'empty.txt' }],
        })
        expect(receipt).toMatchObject({
          successful: false,
          accepted: [],
          errorMessages: ['Email attachment requires content, path, or href.'],
          category: 'validation',
          permanent: true,
        })
      } finally {
        if (adapter instanceof SmtpTransport) await adapter.close()
      }
    },
  )

  test.each(allAdapters)(
    '%s classifies comma-injected addresses as permanent validation',
    async (_name, create) => {
      const adapter = create(new Error('Delivery must not be attempted'))
      try {
        const receipt = await adapter.send({
          ...message,
          to: 'first@example.com,second@example.com',
        })
        expect(receipt).toMatchObject({
          successful: false,
          accepted: [],
          category: 'validation',
          permanent: true,
        })
      } finally {
        if (adapter instanceof SmtpTransport) await adapter.close()
      }
    },
  )

  test.each(allAdapters)(
    '%s classifies transient attachment URL fetch errors as non-permanent connection failures',
    async (_name, create) => {
      const originalFetch = globalThis.fetch
      globalThis.fetch = Object.assign(
        async () => {
          throw new TypeError('fetch failed')
        },
        { preconnect: originalFetch.preconnect },
      )

      const adapter = create(new Error('Delivery must not be attempted'))
      try {
        const receipt = await adapter.send({
          ...message,
          attachments: [{ filename: 'remote.txt', href: 'https://files.example.com/remote.txt' }],
        })
        expect(receipt).toMatchObject({
          successful: false,
          accepted: [],
          errorMessages: ['fetch failed'],
          category: 'connection',
          permanent: false,
        })
      } finally {
        globalThis.fetch = originalFetch
        if (adapter instanceof SmtpTransport) await adapter.close()
      }
    },
  )

  test('SMTP classifies mismatched DKIM algorithm and key type as permanent validation', async () => {
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    })
    const smtp = new SmtpTransport({
      hostname: 'smtp.example.com',
      port: 465,
      secure: true,
      dkim: {
        domainName: 'example.com',
        keySelector: 'mail',
        privateKey,
        algorithm: 'ed25519-sha256',
      },
      connector: {
        connect() {
          throw new Error('Delivery must not be attempted')
        },
      },
    })
    try {
      const receipt = await smtp.send(message)
      expect(receipt).toMatchObject({
        successful: false,
        accepted: [],
        category: 'validation',
        permanent: true,
      })
    } finally {
      await smtp.close()
    }
  })

  test('does not confuse a connector error message with SMTP transport closure', async () => {
    const failure = new Error('SMTP transport is closed.')
    const smtp = new SmtpTransport({
      hostname: 'smtp.example.com',
      port: 465,
      secure: true,
      connector: {
        connect() {
          throw failure
        },
      },
    })
    try {
      expect(await smtp.send(message)).toMatchObject({
        successful: false,
        accepted: [],
        rejected: [],
        errorMessages: ['SMTP transport is closed.'],
        cause: failure,
        category: 'connection',
        permanent: false,
      })
    } finally {
      await smtp.close()
    }
  })

  test('HTTP adapter classifies 4xx permanent vs 429 transient with retryAfterMs', async () => {
    const resend422 = ResendAdapter({
      apiKey: 'test',
      retry: false,
      fetch: async () =>
        new Response(JSON.stringify({ message: 'Validation failed' }), {
          status: 422,
          headers: { 'content-type': 'application/json' },
        }),
    })

    const receipt422 = await resend422.send(message)
    expect(receipt422).toMatchObject({
      successful: false,
      category: 'provider',
      code: 422,
      permanent: true,
    })

    const resend429 = ResendAdapter({
      apiKey: 'test',
      retry: false,
      fetch: async () =>
        new Response(JSON.stringify({ message: 'Rate limit exceeded' }), {
          status: 429,
          headers: {
            'content-type': 'application/json',
            'retry-after': '5',
          },
        }),
    })

    const receipt429 = await resend429.send(message)
    expect(receipt429).toMatchObject({
      successful: false,
      category: 'provider',
      code: 429,
      permanent: false,
      retryAfterMs: 5000,
    })
  })
})

describe('HTTP adapter apiBaseUrl HTTPS contract', () => {
  const createHttpAdapters = (
    apiBaseUrl: string,
    fetch: (input: string, init: RequestInit) => Promise<Response>,
  ): Array<[string, EmailAdapter]> => [
    [
      'Resend',
      ResendAdapter({
        apiKey: 'test',
        apiBaseUrl,
        retry: false,
        fetch,
      }),
    ],
    [
      'SendGrid',
      SendGridAdapter({
        apiKey: 'test',
        apiBaseUrl,
        retry: false,
        fetch,
      }),
    ],
    [
      'Postmark',
      PostmarkAdapter({
        serverToken: 'test',
        apiBaseUrl,
        retry: false,
        fetch,
      }),
    ],
    [
      'Mailgun',
      MailgunAdapter({
        apiKey: 'test',
        domain: 'example.com',
        apiBaseUrl,
        retry: false,
        fetch,
      }),
    ],
    [
      'Cloudflare REST',
      CloudflareEmailAdapter({
        connector: RESTConnector({
          accountId: 'acc-1',
          apiToken: 'tok-1',
          apiBaseUrl,
          retry: false,
          fetch,
        }),
      }),
    ],
  ]

  const disallowedUrls = [
    'http://api.example.com',
    'HTTP://api.example.com',
    'ftp://api.example.com',
    'file:///etc/passwd',
    'not-a-valid-url',
  ]

  for (const url of disallowedUrls) {
    test(`rejects disallowed apiBaseUrl "${url}" across all HTTP adapters before calling fetch`, async () => {
      let fetchCalled = false
      const fetch = async () => {
        fetchCalled = true
        return new Response('{}', { status: 200 })
      }

      for (const [name, adapter] of createHttpAdapters(url, fetch)) {
        const receipt = await adapter.send(message)
        expect(receipt, `${name} with ${url}`).toMatchObject({
          successful: false,
          category: 'validation',
          permanent: true,
        })
        if (!receipt.successful) {
          expect(receipt.errorMessages[0], `${name} with ${url}`).toContain(`${name} adapter`)
        }
      }
      expect(fetchCalled).toBe(false)
    })
  }

  for (const url of [
    'http://localhost:8080',
    'http://127.0.0.1:8080',
    'http://[::1]:8080',
    'https://api.example.com',
  ]) {
    test(`allows "${url}" across all HTTP adapters`, async () => {
      const seenUrls: string[] = []
      const fetch = async (input: string) => {
        seenUrls.push(input)
        return new Response(
          JSON.stringify({
            id: '<msg-1@example.com>',
            message: 'Queued. Thank you.',
            ErrorCode: 0,
            MessageID: 'msg-1',
            success: true,
            result: {
              delivered: ['recipient@example.com'],
              permanent_bounces: [],
              queued: [],
            },
            errors: [],
            messages: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }

      for (const [name, adapter] of createHttpAdapters(url, fetch)) {
        const receipt = await adapter.send(message)
        expect(receipt.successful, `${name} with ${url}`).toBe(true)
      }
      expect(seenUrls).toHaveLength(5)
    })
  }
})
