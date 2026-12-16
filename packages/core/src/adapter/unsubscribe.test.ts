import { describe, expect, test } from 'bun:test'

import type { EmailAdapter, EmailMessage } from '../index'
import { SesAdapter } from './aws-ses/index'
import { CloudflareEmailAdapter } from './cloudflare/index'
import MailgunAdapter from './mailgun/index'
import { buildRawEmailMessage } from './message'
import PostmarkAdapter from './postmark/index'
import ResendAdapter from './resend/index'
import SendGridAdapter from './sendgrid/index'
import VoidEmailAdapter from './void/index'

const message: EmailMessage = {
  from: 'sender@example.com',
  to: 'recipient@example.com',
  subject: 'Hi',
  html: '<p>Hi</p>',
  text: 'Hi',
  unsubscribe: { url: 'https://example.com/u/1', email: 'unsub@example.com' },
}

const LIST_UNSUBSCRIBE = '<mailto:unsub@example.com>, <https://example.com/u/1>'

const serialize = (value: unknown): string => {
  if (value instanceof FormData) {
    return JSON.stringify([...value.entries()])
  }
  return typeof value === 'string' ? value : JSON.stringify(value)
}

const httpAdapter = (
  create: (fetch: (input: string, init: { body?: unknown }) => Promise<Response>) => EmailAdapter,
  response: unknown,
): { adapter: EmailAdapter; sent: () => string } => {
  const bodies: string[] = []
  const adapter = create(async (_input, init) => {
    bodies.push(serialize(init.body))
    return new Response(JSON.stringify(response), { status: 200 })
  })
  return { adapter, sent: () => bodies.join('') }
}

const recording = (): { record: (value: unknown) => void; sent: () => string } => {
  const values: string[] = []
  return { record: (value) => values.push(serialize(value)), sent: () => values.join('') }
}

const cases: [string, () => { adapter: EmailAdapter; sent: () => string }][] = [
  ['Resend', () => httpAdapter((fetch) => ResendAdapter({ apiKey: 'k', fetch }), { id: 'id' })],
  ['SendGrid', () => httpAdapter((fetch) => SendGridAdapter({ apiKey: 'SG.k', fetch }), {})],
  [
    'Postmark',
    () =>
      httpAdapter((fetch) => PostmarkAdapter({ serverToken: 't', fetch }), {
        ErrorCode: 0,
        MessageID: 'id',
      }),
  ],
  [
    'Mailgun',
    () =>
      httpAdapter((fetch) => MailgunAdapter({ apiKey: 'k', domain: 'mg.example.com', fetch }), {
        id: '<id@mg.example.com>',
        message: 'Queued. Thank you.',
      }),
  ],
  [
    'SES',
    () => {
      const r = recording()
      const adapter = SesAdapter({
        client: {
          send: async (command) => {
            r.record(command.input)
            return { $metadata: {}, MessageId: 'id' }
          },
        },
      })
      return { adapter, sent: r.sent }
    },
  ],
  [
    'Cloudflare',
    () => {
      const r = recording()
      const adapter = CloudflareEmailAdapter({
        connector: {
          kind: 'rest',
          send(request) {
            r.record(request)
            return {
              delivered: ['recipient@example.com'],
              permanentBounces: [],
              queued: [],
              response: 'ok',
            }
          },
        },
      })
      return { adapter, sent: r.sent }
    },
  ],
  [
    'Void',
    () => {
      const r = recording()
      const adapter = VoidEmailAdapter({
        sendEmail: async (input) => {
          r.record(input)
          return { ok: true, ids: [{ recipient: 'recipient@example.com', messageId: 'id' }] }
        },
      })
      return { adapter, sent: r.sent }
    },
  ],
]

describe('EmailMessage.unsubscribe on adapter.send()', () => {
  test.each(cases)('%s sends the List-Unsubscribe headers', async (_name, setup) => {
    const { adapter, sent } = setup()
    const receipt = await adapter.send(message)

    expect(receipt.successful).toBe(true)
    expect(sent()).toContain(JSON.stringify(LIST_UNSUBSCRIBE).slice(1, -1))
    expect(sent()).toContain('List-Unsubscribe=One-Click')
  })

  test('raw MIME (SMTP) includes the List-Unsubscribe headers', () => {
    const { raw } = buildRawEmailMessage(message)

    expect(raw).toContain(`List-Unsubscribe: ${LIST_UNSUBSCRIBE}`)
    expect(raw).toContain('List-Unsubscribe-Post: List-Unsubscribe=One-Click')
  })

  test('message.headers override the generated List-Unsubscribe header', () => {
    const { raw } = buildRawEmailMessage({
      ...message,
      headers: { 'list-unsubscribe': '<https://example.com/custom>' },
    })

    expect(raw).toContain('list-unsubscribe: <https://example.com/custom>')
    expect(raw).not.toContain(LIST_UNSUBSCRIBE)
  })
})

describe('non-ASCII unsubscribe targets', () => {
  const headerLine = (unsubscribe: EmailMessage['unsubscribe']): string => {
    const { raw } = buildRawEmailMessage({ ...message, unsubscribe, messageId: '<m@example.com>' })
    const lines = raw.slice(0, raw.indexOf('\r\n\r\n')).split('\r\n')
    const start = lines.findIndex((line) => line.startsWith('List-Unsubscribe:'))
    let value = lines[start] ?? ''
    for (let index = start + 1; /^[ \t]/.test(lines[index] ?? ''); index += 1) {
      value += lines[index]
    }
    return value
  }

  test.each([
    [
      { url: 'https://bücher.example/u?t=1' },
      'List-Unsubscribe: <https://xn--bcher-kva.example/u?t=1>',
    ],
    [
      { url: 'https://example.com/ü?t=ä' },
      'List-Unsubscribe: <https://example.com/%C3%BC?t=%C3%A4>',
    ],
    [
      { url: 'https://example.com/u', email: 'unsub@bücher.example' },
      'List-Unsubscribe: <mailto:unsub@xn--bcher-kva.example>, <https://example.com/u>',
    ],
    [
      { url: 'https://example.com/u', email: 'désabonner@example.com' },
      'List-Unsubscribe: <mailto:d%C3%A9sabonner@example.com>, <https://example.com/u>',
    ],
  ])('writes %p as ASCII URLs, not an encoded-word', (unsubscribe, expected) => {
    const line = headerLine(unsubscribe)
    expect(line).toBe(expected)
    expect(line).not.toContain('=?UTF-8?')
  })

  test('keeps ASCII URLs exactly as given', () => {
    expect(headerLine({ url: 'https://example.com' })).toBe(
      'List-Unsubscribe: <https://example.com>',
    )
  })
})
