import { describe, expect, test } from 'bun:test'

import type { EmailAdapter, EmailMessage, SendEmailReceipt } from './index'
import { MailgunAdapter } from './mailgun'
import { PostmarkAdapter } from './postmark'
import { ResendAdapter } from './resend'
import { SendGridAdapter } from './sendgrid'

type Captured = {
  url: string
  init: {
    body: string | FormData
    headers: Record<string, string>
    method: string
    signal?: AbortSignal
  }
}
type Responder = (call: number, init: Captured['init']) => Response | Promise<Response>

type Shape = {
  to: string[]
  cc: string[]
  bcc: string[]
  replyTo: string[]
  header: string
  attachments: Array<{ filename: string; content: string; type: string }>
}

const textOf = (value: FormDataEntryValue): string =>
  typeof value === 'string' ? value : value.name
const json = (init: Captured['init']): unknown => {
  if (typeof init.body !== 'string') throw new Error('expected a JSON body')
  return JSON.parse(init.body)
}
const at = (value: unknown, key: string | number): unknown => {
  if (typeof value !== 'object' || value === null) return undefined
  const result: unknown = Reflect.get(value, key)
  return result
}
const str = (value: unknown): string => (typeof value === 'string' ? value : '')
const list = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : value === undefined ? [] : [value]
const toArray = (value: unknown): string[] =>
  list(value).flatMap((item) => (typeof item === 'string' ? item.split(/,\s*/) : []))
const files = (
  value: unknown,
  keys: [filename: string, content: string, type: string],
): Shape['attachments'] =>
  list(value).map((item) => ({
    filename: str(at(item, keys[0])),
    content: str(at(item, keys[1])),
    type: str(at(item, keys[2])),
  }))

const providers: Array<{
  name: string
  url: string
  auth: [string, string]
  success: () => Response
  create: (
    fetch: (url: string, init: Captured['init']) => Promise<Response>,
    extra?: object,
  ) => EmailAdapter
  shape: (init: Captured['init']) => Promise<Shape>
}> = [
  {
    name: 'Resend',
    url: 'https://api.resend.com/emails',
    auth: ['Authorization', 'Bearer key'],
    success: () => Response.json({ id: 're_1' }),
    create: (fetch, extra) => ResendAdapter({ apiKey: 'key', fetch, ...extra }),
    shape: async (init) => {
      const body = json(init)
      return {
        to: toArray(at(body, 'to')),
        cc: toArray(at(body, 'cc')),
        bcc: toArray(at(body, 'bcc')),
        replyTo: toArray(at(body, 'reply_to')),
        header: str(at(at(body, 'headers'), 'X-Campaign')),
        attachments: files(at(body, 'attachments'), ['filename', 'content', 'content_type']),
      }
    },
  },
  {
    name: 'SendGrid',
    url: 'https://api.sendgrid.com/v3/mail/send',
    auth: ['Authorization', 'Bearer key'],
    success: () => new Response(null, { status: 202, headers: { 'X-Message-Id': 'sg_1' } }),
    create: (fetch, extra) => SendGridAdapter({ apiKey: 'key', fetch, ...extra }),
    shape: async (init) => {
      const body = json(init)
      const p = at(at(body, 'personalizations'), 0)
      const emails = (value: unknown): string[] => list(value).map((a) => str(at(a, 'email')))
      return {
        to: emails(at(p, 'to')),
        cc: emails(at(p, 'cc')),
        bcc: emails(at(p, 'bcc')),
        replyTo: emails(at(body, 'reply_to_list') ?? at(body, 'reply_to')),
        header: str(at(at(p, 'headers'), 'X-Campaign')),
        attachments: files(at(body, 'attachments'), ['filename', 'content', 'type']),
      }
    },
  },
  {
    name: 'Postmark',
    url: 'https://api.postmarkapp.com/email',
    auth: ['X-Postmark-Server-Token', 'key'],
    success: () => Response.json({ ErrorCode: 0, Message: 'OK', MessageID: 'pm_1' }),
    create: (fetch, extra) => PostmarkAdapter({ serverToken: 'key', fetch, ...extra }),
    shape: async (init) => {
      const body = json(init)
      const header = list(at(body, 'Headers')).find((h) => at(h, 'Name') === 'X-Campaign')
      return {
        to: toArray(at(body, 'To')),
        cc: toArray(at(body, 'Cc')),
        bcc: toArray(at(body, 'Bcc')),
        replyTo: toArray(at(body, 'ReplyTo')),
        header: str(at(header, 'Value')),
        attachments: files(at(body, 'Attachments'), ['Name', 'Content', 'ContentType']),
      }
    },
  },
  {
    name: 'Mailgun',
    url: 'https://api.mailgun.net/v3/mg.example.com/messages',
    auth: ['Authorization', `Basic ${btoa('api:key')}`],
    success: () => Response.json({ id: '<mg_1@mg.example.com>', message: 'Queued. Thank you.' }),
    create: (fetch, extra) =>
      MailgunAdapter({ apiKey: 'key', domain: 'mg.example.com', fetch, ...extra }),
    shape: async (init) => {
      if (!(init.body instanceof FormData)) throw new Error('Mailgun must send FormData')
      const form = init.body
      const files = form.getAll('attachment')
      return {
        to: form.getAll('to').map(textOf),
        cc: form.getAll('cc').map(textOf),
        bcc: form.getAll('bcc').map(textOf),
        replyTo: toArray(form.get('h:Reply-To') ?? undefined),
        header: str(form.get('h:X-Campaign')),
        attachments: await Promise.all(
          files.map(async (file) => {
            if (typeof file === 'string') throw new Error('attachment must be a file')
            return {
              filename: file.name,
              content: btoa(await file.text()),
              type: file.type.split(';')[0] ?? '',
            }
          }),
        ),
      }
    },
  },
]

const message: EmailMessage = {
  from: { name: 'Sender', address: 'sender@example.com' },
  to: ['a@example.com', 'b@example.com'],
  cc: 'c@example.com',
  bcc: 'd@example.com',
  replyTo: 'reply@example.com',
  subject: 'Hello',
  html: '<p>Hi</p>',
  text: 'Hi',
  headers: { 'X-Campaign': 'spring' },
  attachments: [{ filename: 'note.txt', contentType: 'text/plain', content: 'hello' }],
}

const record = (respond: Responder) => {
  const calls: Captured[] = []
  const fetch = async (url: string, init: Captured['init']): Promise<Response> => {
    calls.push({ url, init })
    return respond(calls.length, init)
  }
  return { calls, fetch }
}

const failed = (receipt: SendEmailReceipt) => {
  if (receipt.successful) throw new Error(`expected a failure, got ${receipt.messageId}`)
  return receipt
}

const stalled = (status: number) => (_call: number, init: Captured['init']) =>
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

const unreadable = (status: number) => () =>
  new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new TypeError('connection reset'))
      },
    }),
    { status },
  )

const bareAddress = (value: string): string => value.match(/<([^>]+)>/)?.[1] ?? value

describe.each(providers)('$name request and error contract', (provider) => {
  test('sends recipients, reply-to, custom headers and attachments in the provider format', async () => {
    const { calls, fetch } = record(() => provider.success())
    const receipt = await provider.create(fetch).send(message)

    expect(receipt.successful).toBe(true)
    expect(receipt.accepted).toEqual([
      'a@example.com',
      'b@example.com',
      'c@example.com',
      'd@example.com',
    ])
    expect(calls).toHaveLength(1)
    const [call] = calls
    if (!call) throw new Error('no request')
    expect(call.url).toBe(provider.url)
    expect(call.init.method).toBe('POST')
    expect(call.init.headers[provider.auth[0]]).toBe(provider.auth[1])
    expect(call.init.headers['User-Agent']).toBe('hono-email')

    const shape = await provider.shape(call.init)
    expect(shape.to.map(bareAddress)).toEqual(['a@example.com', 'b@example.com'])
    expect(shape.cc.map(bareAddress)).toEqual(['c@example.com'])
    expect(shape.bcc.map(bareAddress)).toEqual(['d@example.com'])
    expect(shape.replyTo.map(bareAddress)).toEqual(['reply@example.com'])
    expect(shape.header).toBe('spring')
    expect(shape.attachments).toEqual([
      { filename: 'note.txt', content: btoa('hello'), type: 'text/plain' },
    ])
  })

  test('a 4xx is a permanent provider failure and is not retried', async () => {
    const { calls, fetch } = record(() =>
      Response.json(
        { message: 'bad request', ErrorCode: 300, errors: [{ message: 'bad request' }] },
        { status: 422 },
      ),
    )
    const receipt = failed(await provider.create(fetch).send(message))

    expect(calls).toHaveLength(1)
    expect(receipt).toMatchObject({ category: 'provider', code: 422, permanent: true })
    expect(receipt.rejected).toHaveLength(4)
    expect(receipt.errorMessages.join(' ')).toContain('bad request')
  })

  test('a 5xx is retried and then reported as transient', async () => {
    const { calls, fetch } = record(() => new Response('upstream down', { status: 503 }))
    const receipt = failed(
      await provider.create(fetch, { retry: { maxAttempts: 2, initialInterval: 1 } }).send(message),
    )

    expect(calls).toHaveLength(2)
    expect(receipt).toMatchObject({ category: 'provider', code: 503, permanent: false })
  })

  test('a 5xx followed by success sends once more and succeeds', async () => {
    const { calls, fetch } = record((call) =>
      call === 1 ? new Response('', { status: 500 }) : provider.success(),
    )
    const receipt = await provider
      .create(fetch, { retry: { maxAttempts: 3, initialInterval: 1 } })
      .send(message)

    expect(calls).toHaveLength(2)
    expect(receipt.successful).toBe(true)
  })

  test('a 429 with a long Retry-After returns at once with retryAfterMs', async () => {
    const { calls, fetch } = record(
      () => new Response('slow down', { status: 429, headers: { 'Retry-After': '120' } }),
    )
    const receipt = failed(await provider.create(fetch).send(message))

    expect(calls).toHaveLength(1)
    expect(receipt).toMatchObject({
      category: 'provider',
      code: 429,
      permanent: false,
      retryAfterMs: 120000,
    })
  })

  test('a 429 with a short Retry-After waits and retries', async () => {
    const { calls, fetch } = record((call) =>
      call === 1
        ? new Response('', { status: 429, headers: { 'Retry-After': '0' } })
        : provider.success(),
    )
    const receipt = await provider
      .create(fetch, { retry: { maxAttempts: 2, initialInterval: 1 } })
      .send(message)

    expect(calls).toHaveLength(2)
    expect(receipt.successful).toBe(true)
  })

  test('no response before the timeout is a permanent timeout (the request may have landed)', async () => {
    const fetch = (_url: string, init: Captured['init']) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'))
        })
      })
    const receipt = failed(
      await provider.create(fetch, { timeout: 20, retry: false }).send(message),
    )

    expect(receipt).toMatchObject({ category: 'timeout', permanent: true })
  })

  test('a 2xx body that stalls past the timeout is a permanent timeout', async () => {
    const { fetch } = record(stalled(200))
    const receipt = failed(
      await provider.create(fetch, { timeout: 20, retry: false }).send(message),
    )

    expect(receipt).toMatchObject({ category: 'timeout', permanent: true })
  })

  test('an error-status body that stalls past the timeout keeps the status', async () => {
    const { fetch } = record(stalled(503))
    const receipt = failed(
      await provider.create(fetch, { timeout: 20, retry: false }).send(message),
    )

    expect(receipt).toMatchObject({ category: 'provider', code: 503, permanent: false })
  })

  test('an unreadable error-status body keeps the status and a fallback message', async () => {
    const { fetch } = record(unreadable(400))
    const receipt = failed(await provider.create(fetch, { retry: false }).send(message))

    expect(receipt).toMatchObject({ category: 'provider', code: 400, permanent: true })
    expect(receipt.errorMessages[0]).toContain('400')
  })

  test('a caller abort before sending makes no request', async () => {
    const { calls, fetch } = record(() => provider.success())
    const controller = new AbortController()
    controller.abort(new Error('stop'))
    const receipt = failed(
      await provider.create(fetch).send(message, { signal: controller.signal }),
    )

    expect(calls).toHaveLength(0)
    expect(receipt).toMatchObject({ category: 'timeout', permanent: false })
  })
})

describe.each(providers.filter((p) => p.name !== 'SendGrid'))(
  '$name unconfirmed 2xx',
  (provider) => {
    test('an unreadable 2xx body is permanent, since the provider may have accepted it', async () => {
      const { fetch } = record(unreadable(200))
      const receipt = failed(await provider.create(fetch, { retry: false }).send(message))

      expect(receipt).toMatchObject({ code: 200, permanent: true })
    })
  },
)
