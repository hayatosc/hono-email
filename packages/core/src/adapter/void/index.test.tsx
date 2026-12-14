import { describe, expect, mock, test } from 'bun:test'

import VoidEmailAdapter, {
  type EmailMessage,
  sendEmail,
  type VoidEmailSendInput,
  type VoidEmailSendResult,
} from '.'
import { Body, Html, Text } from '../../index'
import { FallbackAdapter } from '../index'

const message: EmailMessage = {
  from: 'Sender <sender@example.com>',
  to: 'recipient@example.com',
  subject: 'Welcome',
  html: '<p>Hello</p>',
  text: 'Hello',
}

const acceptedResult: VoidEmailSendResult = {
  ok: true,
  ids: [{ recipient: 'recipient@example.com', messageId: 'message-1' }],
}

const createSender = (result: VoidEmailSendResult = acceptedResult) =>
  mock(async (_input: VoidEmailSendInput): Promise<VoidEmailSendResult> => result)

const createFallback = () =>
  mock(async () => ({
    successful: true as const,
    messageId: 'fallback-1',
    accepted: ['recipient@example.com'],
    rejected: [],
    response: 'Accepted by fallback.',
  }))

describe('Void Framework adapter', () => {
  test('sends rendered JSX, named addresses, headers, and resolved attachments', async () => {
    const sender = createSender({
      ok: true,
      ids: [
        { recipient: 'recipient@example.com', messageId: 'message-1' },
        { recipient: 'cc@xn--wgv71a.jp', messageId: 'message-2' },
        { recipient: 'bcc@example.com', messageId: 'message-3' },
      ],
      operationId: 'operation-1',
    })
    const receipt = await sendEmail({
      adapter: VoidEmailAdapter({ sendEmail: sender }),
      from: message.from,
      to: message.to,
      cc: { address: 'cc@日本.jp', name: '宛先' },
      bcc: 'bcc@example.com',
      replyTo: ['Reply <reply@example.com>'],
      subject: message.subject,
      headers: { 'X-Campaign': 'signup' },
      idempotencyKey: 'signup-1',
      attachments: [
        { filename: 'hello.txt', content: 'SGVsbG8=', encoding: 'base64' },
        { filename: 'logo.png', content: new Uint8Array([1, 2, 3]), cid: 'logo' },
      ],
      jsx: (
        <Html>
          <Body>
            <Text>Hello</Text>
          </Body>
        </Html>
      ),
    })

    expect(sender.mock.calls).toHaveLength(1)
    expect(sender.mock.calls[0]?.[0]).toMatchObject({
      from: { email: 'sender@example.com', name: 'Sender' },
      to: [{ email: 'recipient@example.com' }],
      cc: [{ email: 'cc@xn--wgv71a.jp', name: '宛先' }],
      bcc: [{ email: 'bcc@example.com' }],
      replyTo: { email: 'reply@example.com', name: 'Reply' },
      subject: 'Welcome',
      text: 'Hello',
      headers: { 'X-Campaign': 'signup' },
      idempotencyKey: 'signup-1',
      attachments: [
        {
          filename: 'hello.txt',
          content: new TextEncoder().encode('Hello'),
          contentType: 'text/plain',
          disposition: 'attachment',
        },
        {
          filename: 'logo.png',
          content: new Uint8Array([1, 2, 3]),
          contentType: 'image/png',
          disposition: 'inline',
          contentId: 'logo',
        },
      ],
    })
    expect(sender.mock.calls[0]?.[0].html).toContain('Hello')
    expect(receipt).toEqual({
      successful: true,
      messageId: 'message-1',
      accepted: ['recipient@example.com', 'cc@xn--wgv71a.jp', 'bcc@example.com'],
      rejected: [],
      response: 'Void accepted email message-1 (operation operation-1).',
    })
  })

  test.each([
    [{ to: [], cc: 'cc@example.com' }, 'at least one `to` recipient'],
    [{ replyTo: ['first@example.com', 'second@example.com'] }, 'at most one Reply-To address'],
    [{ headers: { 'X-Example': 'line\nbreak' } }, 'must not contain line breaks'],
    [{ attachments: [{ content: 'file' }] }, 'attachments require a filename'],
    [
      { attachments: [{ filename: 'large.txt', content: 'too large' }] },
      'exceeds maxAttachmentSize',
    ],
  ] satisfies [Partial<EmailMessage>, string][])(
    'rejects invalid input %p before calling the SDK',
    async (patch, error) => {
      const sender = createSender()
      const receipt = await VoidEmailAdapter({
        sendEmail: sender,
        limits: { maxAttachmentSize: 4 },
      }).send({ ...message, ...patch })

      expect(receipt).toMatchObject({ successful: false, category: 'validation', permanent: true })
      if (!receipt.successful) expect(receipt.errorMessages[0]).toContain(error)
      expect(sender).not.toHaveBeenCalled()
    },
  )

  test('reconciles recipients case-insensitively and accepts SDK deduplication', async () => {
    const receipt = await VoidEmailAdapter({ sendEmail: createSender() }).send({
      ...message,
      to: 'Recipient <Recipient@EXAMPLE.COM>',
      cc: 'recipient@example.com',
    })

    expect(receipt).toMatchObject({ successful: true, accepted: ['recipient@example.com'] })
  })

  test.each([
    acceptedResult,
    {
      ok: true,
      ids: [
        { recipient: 'recipient@example.com', messageId: 'message-1' },
        { recipient: 'Recipient@example.com', messageId: 'message-2' },
      ],
    },
    {
      ok: true,
      ids: [
        { recipient: 'recipient@example.com', messageId: 'message-1' },
        { recipient: 'unexpected@example.com', messageId: 'message-2' },
      ],
    },
    {
      ok: true,
      ids: [
        { recipient: 'recipient@example.com', messageId: 'message-1' },
        { recipient: 'cc@example.com', messageId: '' },
      ],
    },
    {
      ok: false,
      deliveries: [
        {
          ok: false,
          recipient: 'recipient@example.com',
          error: { code: 'UPSTREAM_ERROR', message: 'Cancelled before submission' },
          state: 'cancelled',
        },
      ],
    },
  ] satisfies VoidEmailSendResult[])(
    'treats an incomplete or inconsistent recipient list as uncertain: %#',
    async (result) => {
      const fallback = createFallback()
      const receipt = await FallbackAdapter([
        VoidEmailAdapter({ sendEmail: createSender(result) }),
        { send: fallback },
      ]).send({ ...message, cc: 'cc@example.com' })

      expect(receipt).toMatchObject({
        successful: false,
        accepted: [],
        rejected: [],
        permanent: true,
        code: 'OUTCOME_UNKNOWN',
        cause: result,
      })
      expect(fallback).not.toHaveBeenCalled()
    },
  )

  test('reports a request-level validation failure with its original context', async () => {
    const result = {
      ok: false,
      error: { code: 'INVALID_FROM', message: 'Invalid sender' },
      operationId: 'operation-2',
    } satisfies VoidEmailSendResult
    const receipt = await VoidEmailAdapter({ sendEmail: createSender(result) }).send(message)

    expect(receipt).toEqual({
      successful: false,
      accepted: [],
      rejected: ['recipient@example.com'],
      errorMessages: ['Invalid sender'],
      category: 'validation',
      permanent: true,
      code: 'INVALID_FROM',
      cause: result,
    })
  })

  test('keeps per-recipient outcomes without falling back after partial acceptance', async () => {
    const result = {
      ok: false,
      deliveries: [
        { ok: true, recipient: 'recipient@example.com', messageId: 'message-1' },
        {
          ok: false,
          recipient: 'cc@example.com',
          error: { code: 'QUOTA_EXCEEDED', message: 'Quota exceeded' },
          state: 'failed',
        },
      ],
    } satisfies VoidEmailSendResult
    const sender = createSender(result)
    const fallback = createFallback()
    const adapter = FallbackAdapter([VoidEmailAdapter({ sendEmail: sender }), { send: fallback }])
    const receipt = await adapter.send({ ...message, cc: 'cc@example.com' }, { retry: true })

    expect(receipt).toEqual({
      successful: false,
      accepted: ['recipient@example.com'],
      rejected: ['cc@example.com'],
      errorMessages: ['cc@example.com: Quota exceeded'],
      category: 'provider',
      permanent: true,
      code: 'QUOTA_EXCEEDED',
      cause: result,
    })
    expect(sender).toHaveBeenCalledTimes(1)
    expect(fallback).not.toHaveBeenCalled()
  })

  test.each([
    { ok: false, error: { code: 'OUTCOME_UNKNOWN', message: 'Unresolved request' } },
    {
      ok: false,
      deliveries: [
        {
          ok: false,
          recipient: 'recipient@example.com',
          error: { code: 'UPSTREAM_ERROR', message: 'Unresolved recipient' },
          state: 'attempt_started',
        },
      ],
    },
    {
      ok: false,
      deliveries: [
        {
          ok: false,
          recipient: 'recipient@example.com',
          error: { code: 'UPSTREAM_ERROR', message: 'Unresolved recipient' },
          state: 'awaiting_provider_confirmation',
        },
      ],
    },
    {
      ok: false,
      deliveries: [
        {
          ok: false,
          recipient: 'recipient@example.com',
          error: { code: 'UPSTREAM_ERROR', message: 'No delivery state' },
        },
      ],
    },
  ] satisfies VoidEmailSendResult[])(
    'does not fall back or report rejection for unknown outcomes',
    async (result) => {
      const fallback = createFallback()
      const receipt = await FallbackAdapter([
        VoidEmailAdapter({ sendEmail: createSender(result) }),
        { send: fallback },
      ]).send(message)

      expect(receipt).toMatchObject({
        successful: false,
        accepted: [],
        rejected: [],
        permanent: true,
        code: 'OUTCOME_UNKNOWN',
        cause: result,
      })
      expect(fallback).not.toHaveBeenCalled()
    },
  )

  test('does not fall back when the SDK throws after invocation', async () => {
    const error = new Error('SDK failed without reporting delivery state')
    const fallback = createFallback()
    const receipt = await FallbackAdapter([
      VoidEmailAdapter({
        sendEmail: async () => {
          throw error
        },
      }),
      { send: fallback },
    ]).send(message)

    expect(receipt).toMatchObject({
      successful: false,
      rejected: [],
      code: 'OUTCOME_UNKNOWN',
      permanent: true,
      cause: error,
    })
    expect(fallback).not.toHaveBeenCalled()
  })

  test('allows fallback after a definite transient rejection of all recipients', async () => {
    const fallback = createFallback()
    const receipt = await FallbackAdapter([
      VoidEmailAdapter({
        sendEmail: createSender({
          ok: false,
          deliveries: [
            {
              ok: false,
              recipient: 'recipient@example.com',
              error: { code: 'UPSTREAM_ERROR', message: 'Cancelled before submission' },
              state: 'cancelled',
            },
          ],
        }),
      }),
      { send: fallback },
    ]).send(message)

    expect(receipt).toMatchObject({ successful: true, messageId: 'fallback-1' })
    expect(fallback).toHaveBeenCalledTimes(1)
  })

  test('does not fall back after a one-shot attachment stream was read', async () => {
    const fallback = createFallback()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]))
        controller.close()
      },
    })
    const receipt = await FallbackAdapter([
      VoidEmailAdapter({ sendEmail: createSender() }),
      { send: fallback },
    ]).send({
      ...message,
      attachments: [
        { filename: 'file.bin', content: stream },
        { filename: 'remote.txt', href: 'http://127.0.0.1:1/missing' },
      ],
    })

    expect(receipt).toMatchObject({ successful: false, permanent: true })
    expect(fallback).not.toHaveBeenCalled()
  })

  test('falls back when an attachment URL fails and no stream was consumed', async () => {
    const fallback = createFallback()
    const receipt = await FallbackAdapter([
      VoidEmailAdapter({ sendEmail: createSender() }),
      { send: fallback },
    ]).send({
      ...message,
      attachments: [{ filename: 'remote.txt', href: 'http://127.0.0.1:1/missing' }],
    })

    expect(receipt).toMatchObject({ successful: true, messageId: 'fallback-1' })
    expect(fallback).toHaveBeenCalledTimes(1)
  })

  test('checks for cancellation before and after asynchronous preparation', async () => {
    const sender = createSender()
    const adapter = VoidEmailAdapter({ sendEmail: sender })
    const controller = new AbortController()
    const attachment = new ReadableStream<Uint8Array>({
      pull(stream) {
        controller.abort(new Error('Cancelled while preparing attachments'))
        stream.enqueue(new Uint8Array([1]))
        stream.close()
      },
    })
    const receipt = await adapter.send(
      {
        ...message,
        attachments: [{ filename: 'file.bin', content: attachment }],
      },
      { signal: controller.signal },
    )
    expect(receipt).toMatchObject({
      successful: false,
      rejected: ['recipient@example.com'],
      category: 'timeout',
      permanent: false,
      errorMessages: ['Cancelled while preparing attachments'],
    })

    const alreadyAborted = await adapter.send(message, {
      signal: AbortSignal.abort(new Error('Already cancelled')),
    })
    expect(alreadyAborted).toMatchObject({
      successful: false,
      category: 'timeout',
      errorMessages: ['Already cancelled'],
    })
    expect(sender).not.toHaveBeenCalled()
  })
})

describe('Void error contract', () => {
  const two = { ...message, to: ['a@example.com', 'b@example.com'] }

  test.each([
    ['INVALID_FROM', 'validation', true],
    ['INVALID_TO', 'validation', true],
    ['MIME_ERROR', 'validation', true],
    ['IDEMPOTENCY_CONFLICT', 'validation', true],
    ['UNVERIFIED_DESTINATION', 'recipients_rejected', true],
    ['BINDING_MISSING', 'provider', false],
    ['QUOTA_EXCEEDED', 'provider', false],
    ['UPSTREAM_ERROR', 'provider', false],
    ['SOMETHING_NEW', 'provider', true],
  ])('a request-level %s is %s, permanent: %p', async (code, category, permanent) => {
    const receipt = await VoidEmailAdapter({
      sendEmail: createSender({ ok: false, error: { code, message: `${code} happened` } }),
    }).send(two)

    expect(receipt).toMatchObject({
      successful: false,
      code,
      category,
      permanent,
      accepted: [],
      rejected: ['a@example.com', 'b@example.com'],
      errorMessages: [`${code} happened`],
    })
  })

  test('a request-level OUTCOME_UNKNOWN is permanent and rejects no one', async () => {
    const receipt = await VoidEmailAdapter({
      sendEmail: createSender({ ok: false, error: { code: 'OUTCOME_UNKNOWN', message: 'lost' } }),
    }).send(two)

    expect(receipt).toMatchObject({
      successful: false,
      code: 'OUTCOME_UNKNOWN',
      permanent: true,
      rejected: [],
    })
  })

  test.each([
    ['no ids', []],
    ['a missing recipient', [{ recipient: 'a@example.com', messageId: 'm-1' }]],
    [
      'an extra recipient',
      [
        { recipient: 'a@example.com', messageId: 'm-1' },
        { recipient: 'b@example.com', messageId: 'm-2' },
        { recipient: 'c@example.com', messageId: 'm-3' },
      ],
    ],
    [
      'a blank message ID',
      [
        { recipient: 'a@example.com', messageId: 'm-1' },
        { recipient: 'b@example.com', messageId: ' ' },
      ],
    ],
  ])('success with %s is an unknown outcome', async (_name, ids) => {
    const receipt = await VoidEmailAdapter({ sendEmail: createSender({ ok: true, ids }) }).send(two)

    expect(receipt).toMatchObject({ successful: false, code: 'OUTCOME_UNKNOWN', permanent: true })
  })

  test('mixed per-recipient codes leave the code out and are transient if any code is, like SMTP', async () => {
    const receipt = await VoidEmailAdapter({
      sendEmail: createSender({
        ok: false,
        deliveries: [
          {
            ok: false,
            recipient: 'a@example.com',
            error: { code: 'QUOTA_EXCEEDED', message: 'quota' },
            state: 'rejected',
          },
          {
            ok: false,
            recipient: 'b@example.com',
            error: { code: 'INVALID_TO', message: 'bad' },
            state: 'rejected',
          },
        ],
      }),
    }).send(two)

    expect(receipt).toMatchObject({
      successful: false,
      category: 'provider',
      permanent: false,
      accepted: [],
      rejected: ['a@example.com', 'b@example.com'],
      errorMessages: ['a@example.com: quota', 'b@example.com: bad'],
    })
    expect(receipt).not.toHaveProperty('code')
  })

  test('a recipient still queued is uncertain and not listed as rejected', async () => {
    const receipt = await VoidEmailAdapter({
      sendEmail: createSender({
        ok: false,
        deliveries: [
          { ok: true, recipient: 'a@example.com', messageId: 'm-1' },
          {
            ok: false,
            recipient: 'b@example.com',
            error: { code: 'UPSTREAM_ERROR', message: 'pending' },
            state: 'queued',
          },
        ],
      }),
    }).send(two)

    expect(receipt).toMatchObject({
      successful: false,
      code: 'OUTCOME_UNKNOWN',
      permanent: true,
      accepted: ['a@example.com'],
      rejected: [],
    })
  })

  test('more than one Reply-To is a validation error before calling Void', async () => {
    const sendEmail = createSender()
    const receipt = await VoidEmailAdapter({ sendEmail }).send({
      ...message,
      replyTo: ['r1@example.com', 'r2@example.com'],
    })

    expect(sendEmail).not.toHaveBeenCalled()
    expect(receipt).toMatchObject({ successful: false, category: 'validation', permanent: true })
  })

  test('forwards cc, bcc, reply-to and idempotencyKey in the SDK shape', async () => {
    const sendEmail = createSender({
      ok: true,
      ids: ['a@example.com', 'c@example.com', 'd@example.com'].map((recipient, i) => ({
        recipient,
        messageId: `m-${i}`,
      })),
    })
    const receipt = await VoidEmailAdapter({ sendEmail }).send({
      ...message,
      to: 'a@example.com',
      cc: 'C <c@example.com>',
      bcc: 'd@example.com',
      replyTo: 'Reply <reply@example.com>',
      idempotencyKey: 'order-42',
    })

    expect(receipt.successful).toBe(true)
    expect(sendEmail.mock.calls[0]?.[0]).toMatchObject({
      from: { email: 'sender@example.com', name: 'Sender' },
      to: [{ email: 'a@example.com' }],
      cc: [{ email: 'c@example.com', name: 'C' }],
      bcc: [{ email: 'd@example.com' }],
      replyTo: { email: 'reply@example.com', name: 'Reply' },
      idempotencyKey: 'order-42',
    })
  })
})
