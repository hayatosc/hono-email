import { describe, expect, test } from 'bun:test'

import type { SendEmailCommand } from '@aws-sdk/client-sesv2'

import { SesAdapter } from './index'
import type { SesClient } from './types'

const createMessage = () => ({
  from: 'sender@example.com',
  to: 'recipient@example.com',
  subject: 'Test Subject',
  text: 'Hello SES',
  html: '<p>Hello SES</p>',
})

describe('SesAdapter error classification', () => {
  test('returns validation error receipt when recipients are empty', async () => {
    const client: SesClient = {
      send: async () => ({ MessageId: 'msg-1', $metadata: { httpStatusCode: 200 } }),
    }
    const adapter = SesAdapter({ client })
    const receipt = await adapter.send({ ...createMessage(), to: [] })

    expect(receipt).toMatchObject({
      successful: false,
      category: 'validation',
      permanent: true,
      errorMessages: ['Email message must include at least one recipient.'],
    })
  })

  test('classifies ValidationException from SES as permanent validation failure', async () => {
    const error = Object.assign(new Error('Invalid email address format'), {
      name: 'ValidationException',
      $metadata: { httpStatusCode: 400 },
    })
    const client: SesClient = {
      send: async () => {
        throw error
      },
    }
    const adapter = SesAdapter({ client })
    const receipt = await adapter.send(createMessage())

    expect(receipt).toMatchObject({
      successful: false,
      category: 'validation',
      permanent: true,
      code: 400,
    })
  })

  test('classifies MessageRejected from SES as permanent validation failure', async () => {
    const error = Object.assign(new Error('Email address is blacklisted'), {
      name: 'MessageRejected',
      $metadata: { httpStatusCode: 400 },
    })
    const client: SesClient = {
      send: async () => {
        throw error
      },
    }
    const adapter = SesAdapter({ client })
    const receipt = await adapter.send(createMessage())

    expect(receipt).toMatchObject({
      successful: false,
      category: 'validation',
      permanent: true,
      code: 400,
    })
  })

  test('classifies HTTP 429 rate limit error as transient provider failure', async () => {
    const error = Object.assign(new Error('Too many requests'), {
      name: 'ThrottlingException',
      $metadata: { httpStatusCode: 429 },
    })
    const client: SesClient = {
      send: async () => {
        throw error
      },
    }
    const adapter = SesAdapter({ client })
    const receipt = await adapter.send(createMessage())

    expect(receipt).toMatchObject({
      successful: false,
      category: 'provider',
      permanent: false,
      code: 429,
    })
  })

  test('classifies HTTP 500 server error as transient provider failure', async () => {
    const error = Object.assign(new Error('Internal service error'), {
      name: 'InternalServiceErrorException',
      $metadata: { httpStatusCode: 500 },
    })
    const client: SesClient = {
      send: async () => {
        throw error
      },
    }
    const adapter = SesAdapter({ client })
    const receipt = await adapter.send(createMessage())

    expect(receipt).toMatchObject({
      successful: false,
      category: 'provider',
      permanent: false,
      code: 500,
    })
  })

  test('treats a 2xx without a MessageId as permanent so fallback does not resend', async () => {
    const client: SesClient = { send: async () => ({ $metadata: { httpStatusCode: 200 } }) }
    const receipt = await SesAdapter({ client }).send(createMessage())

    expect(receipt).toMatchObject({
      successful: false,
      category: 'provider',
      permanent: true,
      errorMessages: ['SES returned no message ID.'],
    })
  })

  test('classifies AbortError as transient timeout failure', async () => {
    const error = new DOMException('The operation was aborted', 'AbortError')
    const client: SesClient = {
      send: async () => {
        throw error
      },
    }
    const adapter = SesAdapter({ client })
    const receipt = await adapter.send(createMessage())

    expect(receipt).toMatchObject({
      successful: false,
      category: 'timeout',
      permanent: false,
    })
  })

  test('classifies an SDK request timeout as permanent so fallback does not resend', async () => {
    const error = Object.assign(new Error('Connection timed out after 1000 ms'), {
      name: 'TimeoutError',
    })
    const client: SesClient = {
      send: async () => {
        throw error
      },
    }
    const receipt = await SesAdapter({ client }).send(createMessage())

    expect(receipt).toMatchObject({ successful: false, category: 'timeout', permanent: true })
  })

  test('reports a caller abort during the SDK request as permanent', async () => {
    const controller = new AbortController()
    const client: SesClient = {
      send: async () => {
        controller.abort(new Error('caller gave up'))
        throw new DOMException('The operation was aborted', 'AbortError')
      },
    }
    const receipt = await SesAdapter({ client }).send(createMessage(), {
      signal: controller.signal,
    })

    expect(receipt).toMatchObject({ successful: false, category: 'timeout', permanent: true })
  })

  test('immediately fails when signal is already aborted', async () => {
    let sendCalled = false
    const client: SesClient = {
      send: async () => {
        sendCalled = true
        return { $metadata: {}, MessageId: 'msg-1' }
      },
    }
    const adapter = SesAdapter({ client })
    const controller = new AbortController()
    controller.abort()

    const receipt = await adapter.send(createMessage(), { signal: controller.signal })

    expect(sendCalled).toBe(false)
    expect(receipt).toMatchObject({
      successful: false,
      category: 'timeout',
      permanent: false,
    })
  })

  test('passes signal as abortSignal to SesClient', async () => {
    let capturedOptions: unknown
    const controller = new AbortController()
    const client: SesClient = {
      send: async (_cmd, options) => {
        capturedOptions = options
        return { $metadata: {}, MessageId: 'msg-1' }
      },
    }
    const adapter = SesAdapter({ client })
    const receipt = await adapter.send(createMessage(), { signal: controller.signal })

    expect(receipt.successful).toBe(true)
    expect(capturedOptions).toEqual({ abortSignal: controller.signal })
  })

  test('sends without the idempotencyKey, which SendEmail cannot carry', async () => {
    let input: unknown
    const client: SesClient = {
      send: async (command) => {
        input = command.input
        return { $metadata: {}, MessageId: 'msg-1' }
      },
    }
    const receipt = await SesAdapter({ client }).send({
      ...createMessage(),
      idempotencyKey: 'order-42',
    })

    expect(receipt.successful).toBe(true)
    // SES rejects a Message-ID in Simple headers and overwrites it otherwise.
    expect(JSON.stringify(input)).not.toContain('order-42')
    expect(JSON.stringify(input)).not.toMatch(/message-id/i)
  })
})

describe('SesAdapter request shape', () => {
  const capture = () => {
    const commands: SendEmailCommand[] = []
    const client: SesClient = {
      send: async (command) => {
        commands.push(command)
        return { MessageId: 'ses-1', $metadata: { httpStatusCode: 200 } }
      },
    }
    return { client, commands }
  }

  test('builds destinations, reply-to, headers, attachments, tags and configuration set', async () => {
    const { client, commands } = capture()
    const adapter = SesAdapter({
      client,
      configurationSetName: 'default-set',
      tags: { app: 'web', env: 'prod' },
    })

    const receipt = await adapter.send(
      {
        from: { name: 'Sender', address: 'sender@example.com' },
        to: ['a@example.com', 'b@example.com'],
        cc: 'c@example.com',
        bcc: 'd@example.com',
        replyTo: 'reply@example.com',
        subject: 'Hello',
        html: '<p>Hi</p>',
        text: 'Hi',
        headers: { 'X-Campaign': 'spring' },
        attachments: [
          { filename: 'note.txt', contentType: 'text/plain', content: 'hello' },
          { filename: 'logo.png', contentType: 'image/png', content: 'png', cid: 'logo' },
        ],
      },
      { configurationSetName: 'per-send', tags: { env: 'staging' } },
    )

    expect(receipt).toMatchObject({
      successful: true,
      messageId: 'ses-1',
      accepted: ['a@example.com', 'b@example.com', 'c@example.com', 'd@example.com'],
    })
    const input = commands[0]?.input
    expect(input?.FromEmailAddress).toBe('"Sender" <sender@example.com>')
    expect(input?.Destination).toEqual({
      ToAddresses: ['a@example.com', 'b@example.com'],
      CcAddresses: ['c@example.com'],
      BccAddresses: ['d@example.com'],
    })
    expect(input?.ReplyToAddresses).toEqual(['reply@example.com'])
    expect(input?.ConfigurationSetName).toBe('per-send')
    expect(input?.EmailTags).toEqual([
      { Name: 'app', Value: 'web' },
      { Name: 'env', Value: 'staging' },
    ])
    const simple = input?.Content?.Simple
    expect(simple?.Subject).toEqual({ Data: 'Hello', Charset: 'UTF-8' })
    expect(simple?.Headers).toEqual([{ Name: 'X-Campaign', Value: 'spring' }])
    expect(
      simple?.Attachments?.map(({ RawContent, ...rest }) => ({
        ...rest,
        content: new TextDecoder().decode(RawContent),
      })),
    ).toEqual([
      {
        FileName: 'note.txt',
        ContentType: 'text/plain',
        ContentDisposition: 'ATTACHMENT',
        ContentTransferEncoding: 'BASE64',
        content: 'hello',
      },
      {
        FileName: 'logo.png',
        ContentType: 'image/png',
        ContentDisposition: 'INLINE',
        ContentTransferEncoding: 'BASE64',
        ContentId: 'logo',
        content: 'png',
      },
    ])
  })

  test('omits empty optional fields and sends cc-only messages', async () => {
    const { client, commands } = capture()
    const receipt = await SesAdapter({ client }).send({
      ...createMessage(),
      to: [],
      cc: 'c@example.com',
    })

    expect(receipt.successful).toBe(true)
    const input = commands[0]?.input
    expect(input?.Destination).toEqual({ CcAddresses: ['c@example.com'] })
    expect(input).not.toHaveProperty('ReplyToAddresses')
    expect(input).not.toHaveProperty('ConfigurationSetName')
    expect(input).not.toHaveProperty('EmailTags')
    expect(input?.Content?.Simple).not.toHaveProperty('Headers')
    expect(input?.Content?.Simple).not.toHaveProperty('Attachments')
  })

  test('rejects a header injection before calling the client', async () => {
    const { client, commands } = capture()
    const receipt = await SesAdapter({ client }).send({
      ...createMessage(),
      headers: { 'X-Evil': 'a\r\nBcc: victim@example.com' },
    })

    expect(commands).toHaveLength(0)
    expect(receipt).toMatchObject({ successful: false, category: 'validation', permanent: true })
  })

  test('a 4xx SDK error other than validation is a permanent provider failure', async () => {
    const client: SesClient = {
      send: async () => {
        throw Object.assign(new Error('Account suspended'), {
          name: 'AccountSuspendedException',
          $metadata: { httpStatusCode: 403 },
        })
      },
    }
    const receipt = await SesAdapter({ client }).send(createMessage())

    expect(receipt).toMatchObject({
      successful: false,
      category: 'provider',
      code: 403,
      permanent: true,
    })
  })

  test('a network error without a status is a transient connection failure', async () => {
    const client: SesClient = {
      send: async () => {
        throw Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' })
      },
    }
    const receipt = await SesAdapter({ client }).send(createMessage())

    expect(receipt).toMatchObject({ successful: false, category: 'connection', permanent: false })
  })
})
