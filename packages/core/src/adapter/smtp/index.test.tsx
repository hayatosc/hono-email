import { describe, expect, test } from 'bun:test'

import {
  buildRawEmailMessage,
  buildRawEmailMessageAsync,
  SmtpTransport,
  type EmailAdapter,
  type EmailMessage,
  type SmtpConnector,
  type SmtpSendOptions,
  type SmtpSocket,
} from '.'
import { throwingRejection } from '../../../../../test-utils/promise'
import { Body, Html, Text, sendEmail } from '../../index'
import { FallbackAdapter } from '../fallback'
import { resolveEmailEnvelope } from '../message'

const CRLF = '\r\n'
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

type MockSmtpServer = {
  commands: string[]
  data: string
  readLine(): Promise<string>
  writeResponse(value: string): Promise<void>
  readData(): Promise<string>
}

const createMockConnector = (
  handler: (server: MockSmtpServer, connectionIndex: number) => Promise<void>,
): {
  commands: string[]
  connectCount: () => number
  connector: SmtpConnector
  wait: () => Promise<void>
} => {
  const commands: string[] = []
  const serverTasks: Promise<void>[] = []
  let connectCount = 0

  return {
    commands,
    connectCount: () => connectCount,
    connector: {
      connect() {
        connectCount += 1
        const connectionIndex = connectCount
        const clientToServer = new TransformStream<Uint8Array, Uint8Array>()
        const serverToClient = new TransformStream<Uint8Array, Uint8Array>()
        const reader = clientToServer.readable.getReader()
        const writer = serverToClient.writable.getWriter()
        const decoder = new TextDecoder()
        const encoder = new TextEncoder()
        let buffer = ''
        let data = ''

        const readLine = async (): Promise<string> => {
          while (true) {
            const lineEnd = buffer.indexOf(CRLF)
            if (lineEnd >= 0) {
              const line = buffer.slice(0, lineEnd)
              buffer = buffer.slice(lineEnd + CRLF.length)
              return line
            }

            const chunk = await reader.read()
            if (chunk.done) {
              throw new Error('mock SMTP client closed the stream')
            }

            buffer += decoder.decode(chunk.value, { stream: true })
          }
        }

        const server: MockSmtpServer = {
          commands,
          get data() {
            return data
          },
          readLine: async () => {
            const line = await readLine()
            commands.push(line)
            return line
          },
          readData: async () => {
            const lines: string[] = []
            while (true) {
              const line = await readLine()
              if (line === '.') {
                data = lines.join(CRLF)
                return data
              }
              lines.push(line)
            }
          },
          writeResponse: (value: string) => writer.write(encoder.encode(value)),
        }

        serverTasks.push(handler(server, connectionIndex))

        const socket: SmtpSocket = {
          readable: serverToClient.readable,
          writable: clientToServer.writable,
          opened: Promise.resolve(),
          close: async () => {
            await reader.cancel()
            await writer.close()
          },
          startTls() {
            return socket
          },
        }

        return socket
      },
    },
    wait: async () => {
      await Promise.all(serverTasks)
    },
  }
}

const createDeferred = <T,>(): {
  promise: Promise<T>
  resolve(value: T | PromiseLike<T>): void
} => {
  let resolve: (value: T | PromiseLike<T>) => void = () => {}
  const promise = new Promise<T>((innerResolve) => {
    resolve = innerResolve
  })

  return { promise, resolve }
}

const createEmailMessage = (subject: string, to = 'recipient@example.com') => ({
  from: 'sender@example.com',
  html: `<p>${subject}</p>`,
  subject,
  text: subject,
  to,
})

const bytesToBase64 = (bytes: Uint8Array): string => {
  let output = ''
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0
    const second = bytes[index + 1] ?? 0
    const third = bytes[index + 2] ?? 0
    const combined = (first << 16) | (second << 8) | third

    output += BASE64_ALPHABET[(combined >> 18) & 0x3f]
    output += BASE64_ALPHABET[(combined >> 12) & 0x3f]
    output += index + 1 < bytes.length ? BASE64_ALPHABET[(combined >> 6) & 0x3f] : '='
    output += index + 2 < bytes.length ? BASE64_ALPHABET[combined & 0x3f] : '='
  }

  return output
}

const toPem = (label: string, bytes: Uint8Array): string => {
  const encoded = bytesToBase64(bytes)
  const lines: string[] = []
  for (let index = 0; index < encoded.length; index += 64) {
    lines.push(encoded.slice(index, index + 64))
  }

  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----`
}

const createDkimPrivateKey = async (): Promise<string> => {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      hash: 'SHA-256',
      modulusLength: 1024,
      publicExponent: new Uint8Array([1, 0, 1]),
    },
    true,
    ['sign', 'verify'],
  )

  const pkcs8 = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey)
  return toPem('PRIVATE KEY', new Uint8Array(pkcs8))
}

describe('SMTP message building', () => {
  test('resolves envelope overrides and deduplicates recipients', () => {
    expect(
      resolveEmailEnvelope({
        envelope: {
          bcc: 'recipient@example.com',
          from: 'bounce@example.com',
          to: ['recipient@example.com', 'audit@example.com'],
        },
        from: 'sender@example.com',
        html: '<p>Hello</p>',
        subject: 'Hello',
        text: 'Hello',
        to: ['visible@example.com', 'recipient@example.com'],
      }),
    ).toEqual({
      mailFrom: 'bounce@example.com',
      recipients: ['recipient@example.com', 'audit@example.com'],
    })
  })

  test('builds a multipart message without leaking Bcc headers', () => {
    const { raw } = buildRawEmailMessage({
      bcc: 'hidden@example.com',
      from: { address: 'sender@example.com', name: 'Sender' },
      html: '<strong>Hello</strong>',
      subject: 'Hello',
      text: 'Hello',
      to: 'recipient@example.com',
    })

    expect(raw).toContain('From: "Sender" <sender@example.com>')
    expect(raw).toContain('To: recipient@example.com')
    expect(raw).not.toContain('Bcc:')
    expect(raw).toContain('Content-Type: multipart/alternative;')
    expect(raw).toContain('Content-Type: text/plain; charset=UTF-8')
    expect(raw).toContain('Content-Type: text/html; charset=UTF-8')
  })

  test('builds mixed and related MIME parts for file and inline attachments', () => {
    const { raw } = buildRawEmailMessage({
      attachments: [
        {
          content: 'Invoice',
          contentType: 'text/plain',
          filename: 'invoice.txt',
        },
        {
          cid: 'logo',
          content: 'logo-bytes',
          contentDisposition: 'inline',
          contentType: 'image/png',
          filename: 'logo.png',
        },
      ],
      from: 'sender@example.com',
      html: '<img src="cid:logo" alt="Logo">',
      subject: 'Attachments',
      text: 'Attachments',
      to: ['first@example.com', 'second@example.com'],
    })

    expect(raw).toContain('To: first@example.com, second@example.com')
    expect(raw).toContain('Content-Type: multipart/mixed;')
    expect(raw).toContain('Content-Type: multipart/related;')
    expect(raw).toContain('Content-Type: multipart/alternative;')
    expect(raw).toContain('Content-Type: text/plain; name="invoice.txt"')
    expect(raw).toContain('Content-Disposition: attachment; filename="invoice.txt"')
    expect(raw).toContain('Content-Type: image/png; name="logo.png"')
    expect(raw).toContain('Content-Disposition: inline; filename="logo.png"')
    expect(raw).toContain('Content-ID: <logo>')
  })

  test('rejects protected custom headers', () => {
    expect(() =>
      buildRawEmailMessage({
        from: 'sender@example.com',
        headers: {
          Subject: 'Injected',
        },
        html: '<p>Hello</p>',
        subject: 'Hello',
        text: 'Hello',
        to: 'recipient@example.com',
      }),
    ).toThrow('Email header Subject is managed by hono-email')
  })

  test('rejects attachment content-type header injection', () => {
    expect(() =>
      buildRawEmailMessage({
        attachments: [
          {
            content: 'Invoice',
            contentType: 'text/plain\r\nX-Injected: yes',
            filename: 'invoice.txt',
          },
        ],
        from: 'sender@example.com',
        html: '<p>Hello</p>',
        subject: 'Hello',
        text: 'Hello',
        to: 'recipient@example.com',
      }),
    ).toThrow('attachment contentType must not contain line breaks.')
  })

  test('resolves href attachments and enforces attachment size limits', async () => {
    const originalFetch = globalThis.fetch
    const fetchImplementation = Object.assign(
      async () =>
        new Response('Remote', {
          headers: {
            'content-type': 'text/plain',
          },
        }),
      {
        preconnect: originalFetch.preconnect,
      },
    ) satisfies typeof fetch
    globalThis.fetch = fetchImplementation

    try {
      const { raw } = await buildRawEmailMessageAsync(
        {
          attachments: [
            {
              href: 'https://example.test/report.txt',
            },
          ],
          from: 'sender@example.com',
          html: '<p>Hello</p>',
          subject: 'Remote attachment',
          text: 'Hello',
          to: 'recipient@example.com',
        },
        { maxAttachmentSize: 10 },
      )

      expect(raw).toContain('Content-Type: text/plain; name="report.txt"')
      expect(raw).toContain('UmVtb3Rl')

      expect(
        await throwingRejection(
          buildRawEmailMessageAsync(
            {
              attachments: [
                {
                  href: 'https://example.test/report.txt',
                },
              ],
              from: 'sender@example.com',
              html: '<p>Hello</p>',
              subject: 'Remote attachment too large',
              text: 'Hello',
              to: 'recipient@example.com',
            },
            { maxAttachmentSize: 3 },
          ),
        ),
      ).toThrow('Email attachment report.txt exceeds maxAttachmentSize.')

      expect(
        await throwingRejection(
          buildRawEmailMessageAsync(
            {
              attachments: [
                {
                  content: 'Too large',
                  filename: 'large.txt',
                },
              ],
              from: 'sender@example.com',
              html: '<p>Hello</p>',
              subject: 'Large attachment',
              text: 'Hello',
              to: 'recipient@example.com',
            },
            { maxAttachmentSize: 1 },
          ),
        ),
      ).toThrow('Email attachment large.txt exceeds maxAttachmentSize.')

      expect(
        await throwingRejection(
          buildRawEmailMessageAsync(
            {
              attachments: [
                {
                  content: new ReadableStream<Uint8Array>({
                    start(controller) {
                      controller.enqueue(new TextEncoder().encode('Too large'))
                      controller.close()
                    },
                  }),
                  filename: 'stream.txt',
                },
              ],
              from: 'sender@example.com',
              html: '<p>Hello</p>',
              subject: 'Stream attachment',
              text: 'Hello',
              to: 'recipient@example.com',
            },
            { maxAttachmentSize: 3 },
          ),
        ),
      ).toThrow('Email attachment stream.txt exceeds maxAttachmentSize.')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  test('does not read local attachment paths', async () => {
    expect(
      await throwingRejection(
        buildRawEmailMessageAsync({
          attachments: [
            {
              path: './invoice.txt',
            },
          ],
          from: 'sender@example.com',
          html: '<p>Hello</p>',
          subject: 'Local attachment',
          text: 'Hello',
          to: 'recipient@example.com',
        }),
      ),
    ).toThrow(
      'Local attachment paths are not read by hono-email. Read the file in user code and pass it as attachment content instead.',
    )
  })
})

describe('sendEmail over SMTP', () => {
  test('renders JSX and sends it through a STARTTLS SMTP session', async () => {
    let data = ''
    const mock = createMockConnector(async (server) => {
      await server.writeResponse('220 smtp.example.com ESMTP ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250-smtp.example.com\r\n250 STARTTLS\r\n')
      expect(await server.readLine()).toBe('STARTTLS')
      await server.writeResponse('220 Ready to start TLS\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250-smtp.example.com\r\n250 AUTH PLAIN LOGIN\r\n')
      expect(await server.readLine()).toBe('AUTH PLAIN AHVzZXIAcGFzcw==')
      await server.writeResponse('235 Authentication successful\r\n')
      expect(await server.readLine()).toBe('MAIL FROM:<sender@example.com>')
      await server.writeResponse('250 OK\r\n')
      expect(await server.readLine()).toBe('RCPT TO:<recipient@example.com>')
      await server.writeResponse('250 Accepted\r\n')
      expect(await server.readLine()).toBe('DATA')
      await server.writeResponse('354 End data with <CR><LF>.<CR><LF>\r\n')
      data = await server.readData()
      await server.writeResponse('250 queued as abc123\r\n')
      expect(await server.readLine()).toBe('QUIT')
      await server.writeResponse('221 Bye\r\n')
    })

    const smtp = new SmtpTransport({
      auth: { password: 'pass', username: 'user' },
      connector: mock.connector,
      hostname: 'smtp.example.com',
      port: 587,
      secure: 'starttls',
    })
    const receipt = await sendEmail({
      adapter: smtp,
      from: 'sender@example.com',
      jsx: (
        <Html>
          <Body>
            <Text>Hello SMTP</Text>
          </Body>
        </Html>
      ),
      subject: 'SMTP test',
      to: 'recipient@example.com',
    })
    await smtp.close()

    await mock.wait()

    expect(receipt.successful).toBe(true)
    if (receipt.successful) {
      expect(receipt.accepted).toEqual(['recipient@example.com'])
      expect(receipt.rejected).toEqual([])
      expect(receipt.response).toBe('250 queued as abc123')
    }
    expect(data).toContain('Subject: SMTP test')
    expect(data).toContain('Content-Type: multipart/alternative;')
    expect(mock.connectCount()).toBe(1)
  })

  test('reuses a single SMTP session across sequential sends until close', async () => {
    const mock = createMockConnector(async (server) => {
      await server.writeResponse('220 smtp.example.com ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250 smtp.example.com\r\n')

      for (const recipient of ['first@example.com', 'second@example.com']) {
        expect(await server.readLine()).toBe('MAIL FROM:<sender@example.com>')
        await server.writeResponse('250 OK\r\n')
        expect(await server.readLine()).toBe(`RCPT TO:<${recipient}>`)
        await server.writeResponse('250 Accepted\r\n')
        expect(await server.readLine()).toBe('DATA')
        await server.writeResponse('354 Continue\r\n')
        await server.readData()
        await server.writeResponse(`250 queued ${recipient}\r\n`)
      }

      expect(await server.readLine()).toBe('QUIT')
      await server.writeResponse('221 Bye\r\n')
    })

    const smtp = new SmtpTransport({
      connector: mock.connector,
      hostname: 'smtp.example.com',
      port: 465,
      secure: true,
    })

    const firstReceipt = await smtp.send(createEmailMessage('First', 'first@example.com'))
    const secondReceipt = await smtp.send(createEmailMessage('Second', 'second@example.com'))
    await smtp.close()
    await mock.wait()

    expect(firstReceipt.successful).toBe(true)
    expect(secondReceipt.successful).toBe(true)
    expect(mock.connectCount()).toBe(1)
    expect(mock.commands.filter((command) => command === 'EHLO localhost')).toHaveLength(1)
  })

  test('reopens pooled SMTP sessions after maxMessages is reached', async () => {
    const mock = createMockConnector(async (server, connectionIndex) => {
      await server.writeResponse('220 smtp.example.com ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250 smtp.example.com\r\n')
      expect(await server.readLine()).toBe('MAIL FROM:<sender@example.com>')
      await server.writeResponse('250 OK\r\n')
      expect(await server.readLine()).toBe(
        `RCPT TO:<${connectionIndex === 1 ? 'first' : 'second'}@example.com>`,
      )
      await server.writeResponse('250 Accepted\r\n')
      expect(await server.readLine()).toBe('DATA')
      await server.writeResponse('354 Continue\r\n')
      await server.readData()
      await server.writeResponse(`250 queued ${connectionIndex}\r\n`)
      expect(await server.readLine()).toBe('QUIT')
      await server.writeResponse('221 Bye\r\n')
    })

    const smtp = new SmtpTransport({
      connector: mock.connector,
      hostname: 'smtp.example.com',
      pool: { maxMessages: 1 },
      port: 465,
      secure: true,
    })

    const firstReceipt = await smtp.send(createEmailMessage('First', 'first@example.com'))
    const secondReceipt = await smtp.send(createEmailMessage('Second', 'second@example.com'))
    await smtp.close()
    await mock.wait()

    expect(firstReceipt.successful).toBe(true)
    expect(secondReceipt.successful).toBe(true)
    expect(mock.connectCount()).toBe(2)
  })

  test('keeps a delivered receipt when retiring the connection afterwards fails', async () => {
    const mock = createMockConnector(async (server) => {
      await server.writeResponse('220 smtp.example.com ready\r\n')
      await server.readLine()
      await server.writeResponse('250 smtp.example.com\r\n')
      await server.readLine()
      await server.writeResponse('250 OK\r\n')
      await server.readLine()
      await server.writeResponse('250 Accepted\r\n')
      await server.readLine()
      await server.writeResponse('354 Continue\r\n')
      await server.readData()
      await server.writeResponse('250 queued\r\n')
      await server.readLine()
      await server.writeResponse('221 Bye\r\n')
    })
    const connect = mock.connector.connect.bind(mock.connector)
    const connector: SmtpConnector = {
      ...mock.connector,
      connect: async (...args) => {
        const socket = await connect(...args)
        return {
          ...socket,
          close: async () => {
            await socket.close?.()
            throw new Error('ECONNRESET while closing')
          },
        }
      },
    }
    const smtp = new SmtpTransport({
      connector,
      hostname: 'smtp.example.com',
      pool: { maxMessages: 1 },
      port: 465,
      secure: true,
    })

    const receipt = await smtp.send(createEmailMessage('Only', 'first@example.com'))
    await smtp.close()
    await mock.wait()

    expect(receipt.successful).toBe(true)
  })

  test('opens a new pooled connection when the idle one was closed by the server', async () => {
    const mock = createMockConnector(async (server, connectionIndex) => {
      await server.writeResponse('220 smtp.example.com ready\r\n')
      await server.readLine()
      await server.writeResponse('250 smtp.example.com\r\n')
      await server.readLine()
      await server.writeResponse('250 OK\r\n')
      await server.readLine()
      await server.writeResponse('250 Accepted\r\n')
      await server.readLine()
      await server.writeResponse('354 Continue\r\n')
      await server.readData()
      await server.writeResponse(`250 queued ${connectionIndex}\r\n`)
      if (connectionIndex === 2) {
        await server.readLine()
        await server.writeResponse('221 Bye\r\n')
      }
    })
    const serverClosed = createDeferred<void>()
    const connect = mock.connector.connect.bind(mock.connector)
    let connections = 0
    const connector: SmtpConnector = {
      ...mock.connector,
      connect: async (...args) => {
        const socket = await connect(...args)
        connections += 1
        return connections === 1 ? { ...socket, closed: serverClosed.promise } : socket
      },
    }
    const smtp = new SmtpTransport({
      connector,
      hostname: 'smtp.example.com',
      port: 465,
      secure: true,
    })

    const first = await smtp.send(createEmailMessage('First', 'first@example.com'))
    serverClosed.resolve()
    await serverClosed.promise
    const second = await smtp.send(createEmailMessage('Second', 'second@example.com'))
    await smtp.close()
    await mock.wait()

    expect(first).toMatchObject({ successful: true, response: '250 queued 1' })
    expect(second).toMatchObject({ successful: true, response: '250 queued 2' })
  })

  test('drops an idle pooled connection after the server announces 421 without a closed promise', async () => {
    const mock = createMockConnector(async (server, connectionIndex) => {
      await server.writeResponse('220 smtp.example.com ready\r\n')
      await server.readLine()
      await server.writeResponse('250 smtp.example.com\r\n')
      await server.readLine()
      await server.writeResponse('250 OK\r\n')
      await server.readLine()
      await server.writeResponse('250 Accepted\r\n')
      await server.readLine()
      await server.writeResponse('354 Continue\r\n')
      await server.readData()
      await server.writeResponse(`250 queued ${connectionIndex}\r\n`)
      if (connectionIndex === 1) {
        await server.writeResponse('421 4.4.2 idle timeout\r\n')
      } else {
        await server.readLine()
        await server.writeResponse('221 Bye\r\n')
      }
    })
    const smtp = new SmtpTransport({
      connector: mock.connector,
      hostname: 'smtp.example.com',
      port: 465,
      secure: true,
    })

    const first = await smtp.send(createEmailMessage('First', 'first@example.com'))
    await new Promise((resolve) => {
      setTimeout(resolve, 10)
    })
    const second = await smtp.send(createEmailMessage('Second', 'second@example.com'))
    await smtp.close()
    await mock.wait()

    expect(first).toMatchObject({ successful: true, response: '250 queued 1' })
    expect(second).toMatchObject({ successful: true, response: '250 queued 2' })
    expect(mock.connectCount()).toBe(2)
  })

  test('uses multiple SMTP sessions up to pool maxConnections', async () => {
    const firstDataRead = createDeferred<void>()
    const releaseFirstResponse = createDeferred<void>()
    const mock = createMockConnector(async (server, connectionIndex) => {
      await server.writeResponse('220 smtp.example.com ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250 smtp.example.com\r\n')
      expect(await server.readLine()).toBe('MAIL FROM:<sender@example.com>')
      await server.writeResponse('250 OK\r\n')
      expect(await server.readLine()).toMatch(/^RCPT TO:<(first|second)@example\.com>$/)
      await server.writeResponse('250 Accepted\r\n')
      expect(await server.readLine()).toBe('DATA')
      await server.writeResponse('354 Continue\r\n')
      await server.readData()

      if (connectionIndex === 1) {
        firstDataRead.resolve()
        await releaseFirstResponse.promise
      }

      await server.writeResponse(`250 queued ${connectionIndex}\r\n`)
      expect(await server.readLine()).toBe('QUIT')
      await server.writeResponse('221 Bye\r\n')
    })

    const smtp = new SmtpTransport({
      connector: mock.connector,
      hostname: 'smtp.example.com',
      pool: { maxConnections: 2 },
      port: 465,
      secure: true,
    })

    const firstReceipt = smtp.send(createEmailMessage('First', 'first@example.com'))
    await firstDataRead.promise
    const secondReceipt = smtp.send(createEmailMessage('Second', 'second@example.com'))
    releaseFirstResponse.resolve()

    const receipts = await Promise.all([firstReceipt, secondReceipt])
    await smtp.close()
    await mock.wait()

    expect(receipts.every((receipt) => receipt.successful)).toBe(true)
    expect(mock.connectCount()).toBe(2)
  })

  test('discards a failed SMTP session without retrying the message automatically', async () => {
    const mock = createMockConnector(async (server, connectionIndex) => {
      await server.writeResponse('220 smtp.example.com ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250 smtp.example.com\r\n')
      expect(await server.readLine()).toBe('MAIL FROM:<sender@example.com>')
      await server.writeResponse('250 OK\r\n')
      expect(await server.readLine()).toMatch(/^RCPT TO:<(first|second)@example\.com>$/)
      await server.writeResponse('250 Accepted\r\n')
      expect(await server.readLine()).toBe('DATA')
      await server.writeResponse('354 Continue\r\n')
      await server.readData()

      if (connectionIndex === 1) {
        await server.writeResponse('451 temporary failure\r\n')
        return
      }

      await server.writeResponse('250 queued\r\n')
      expect(await server.readLine()).toBe('QUIT')
      await server.writeResponse('221 Bye\r\n')
    })

    const smtp = new SmtpTransport({
      connector: mock.connector,
      hostname: 'smtp.example.com',
      port: 465,
      secure: true,
    })

    const failedReceipt = await smtp.send(createEmailMessage('First', 'first@example.com'))
    const successfulReceipt = await smtp.send(createEmailMessage('Second', 'second@example.com'))
    await smtp.close()
    await mock.wait()

    expect(failedReceipt.successful).toBe(false)
    if (failedReceipt.successful) {
      throw new Error('Expected first send to fail.')
    }
    expect(failedReceipt.errorMessages).toEqual([
      'Unexpected SMTP response to DATA: 451 temporary failure',
    ])
    expect(failedReceipt.category).toBe('smtp')
    expect(failedReceipt.code).toBe(451)
    expect(failedReceipt.permanent).toBe(false)
    expect(successfulReceipt.successful).toBe(true)
    expect(mock.connectCount()).toBe(2)
  })

  test('does not fall back after DATA when the server never sends a final reply', async () => {
    let backupSends = 0
    const mock = createMockConnector(async (server) => {
      await server.writeResponse('220 smtp.example.com ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250 smtp.example.com\r\n')
      expect(await server.readLine()).toBe('MAIL FROM:<sender@example.com>')
      await server.writeResponse('250 OK\r\n')
      expect(await server.readLine()).toBe('RCPT TO:<recipient@example.com>')
      await server.writeResponse('250 Accepted\r\n')
      expect(await server.readLine()).toBe('DATA')
      await server.writeResponse('354 Continue\r\n')
      await server.readData()
      await Bun.sleep(200)
    })

    const smtp = new SmtpTransport({
      connector: mock.connector,
      hostname: 'smtp.example.com',
      port: 25,
      secure: false,
      socketTimeout: 40,
    })
    const backup: EmailAdapter = {
      async send() {
        backupSends += 1
        return {
          successful: true,
          accepted: ['recipient@example.com'],
          messageId: 'backup',
          rejected: [],
          response: '250 backup',
        }
      },
    }

    const receipt = await FallbackAdapter([smtp, backup]).send(createEmailMessage('Silent final'))
    await smtp.close()

    expect(receipt.successful).toBe(false)
    if (receipt.successful) {
      throw new Error('Expected the SMTP send to fail closed.')
    }
    expect(receipt.permanent).toBe(true)
    expect(receipt.category).toBe('timeout')
    expect(receipt.errorMessages[0]).toContain(
      'SMTP delivery outcome is unknown after DATA was sent',
    )
    expect(backupSends).toBe(0)
  })

  test('falls back when the greeting times out before any message data is sent', async () => {
    let backupSends = 0
    const mock = createMockConnector(async () => {
      await Bun.sleep(200)
    })
    const smtp = new SmtpTransport({
      connector: mock.connector,
      hostname: 'smtp.example.com',
      port: 25,
      secure: false,
      socketTimeout: 40,
    })
    const backup: EmailAdapter = {
      async send() {
        backupSends += 1
        return {
          successful: true,
          accepted: ['recipient@example.com'],
          messageId: 'backup',
          rejected: [],
          response: '250 backup',
        }
      },
    }

    const receipt = await FallbackAdapter([smtp, backup]).send(createEmailMessage('No greeting'))
    await smtp.close()

    expect(receipt).toMatchObject({ successful: true, messageId: 'backup' })
    expect(backupSends).toBe(1)
  })

  test('throws when sending after the SMTP transport is closed', async () => {
    const smtp = new SmtpTransport({
      connector: createMockConnector(async () => {}).connector,
      hostname: 'smtp.example.com',
      port: 465,
      secure: true,
    })

    await smtp.close()

    expect(await throwingRejection(smtp.send(createEmailMessage('Closed')))).toThrow(
      'SMTP transport is closed.',
    )
  })

  test('returns partial recipient rejection without failing the accepted delivery', async () => {
    const mock = createMockConnector(async (server) => {
      await server.writeResponse('220 smtp.example.com ready\r\n')
      await server.readLine()
      await server.writeResponse('250 smtp.example.com\r\n')
      await server.readLine()
      await server.writeResponse('250 OK\r\n')
      await server.readLine()
      await server.writeResponse('550 No such user\r\n')
      await server.readLine()
      await server.writeResponse('250 Accepted\r\n')
      await server.readLine()
      await server.writeResponse('354 Continue\r\n')
      await server.readData()
      await server.writeResponse('250 queued\r\n')
      expect(await server.readLine()).toBe('QUIT')
      await server.writeResponse('221 Bye\r\n')
    })
    const smtp = new SmtpTransport({
      connector: mock.connector,
      hostname: 'smtp.example.com',
      port: 465,
      secure: true,
    })

    const receipt = await smtp.send({
      from: 'sender@example.com',
      html: '<p>Hello</p>',
      subject: 'Hello',
      text: 'Hello',
      to: ['missing@example.com', 'ok@example.com'],
    })
    await smtp.close()
    await mock.wait()

    expect(receipt.successful).toBe(true)
    if (receipt.successful) {
      expect(receipt.accepted).toEqual(['ok@example.com'])
      expect(receipt.rejected).toEqual(['missing@example.com'])
    }
  })

  test('returns a failed receipt when no recipient is accepted', async () => {
    const mock = createMockConnector(async (server) => {
      await server.writeResponse('220 smtp.example.com ready\r\n')
      await server.readLine()
      await server.writeResponse('250 smtp.example.com\r\n')
      await server.readLine()
      await server.writeResponse('250 OK\r\n')
      await server.readLine()
      await server.writeResponse('550 No such user\r\n')
      expect(await server.readLine()).toBe('RSET')
      await server.writeResponse('250 Reset\r\n')
      expect(await server.readLine()).toBe('QUIT')
      await server.writeResponse('221 Bye\r\n')
    })
    const smtp = new SmtpTransport({
      connector: mock.connector,
      hostname: 'smtp.example.com',
      port: 465,
      secure: true,
    })

    const receipt = await smtp.send({
      from: 'sender@example.com',
      html: '<p>Hello</p>',
      subject: 'Hello',
      text: 'Hello',
      to: 'missing@example.com',
    })
    await smtp.close()
    await mock.wait()

    expect(receipt).toMatchObject({
      accepted: [],
      errorMessages: ['No SMTP recipients were accepted.'],
      rejected: ['missing@example.com'],
      successful: false,
      category: 'recipients_rejected',
      code: 550,
      permanent: true,
    })
  })

  test('returns non-permanent failure and selects transient code when RCPT TO has mixed 5xx and 4xx rejections', async () => {
    const mock = createMockConnector(async (server) => {
      await server.writeResponse('220 smtp.example.com ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250 smtp.example.com\r\n')
      expect(await server.readLine()).toBe('MAIL FROM:<sender@example.com>')
      await server.writeResponse('250 OK\r\n')
      expect(await server.readLine()).toBe('RCPT TO:<perm-fail@example.com>')
      await server.writeResponse('550 User unknown\r\n')
      expect(await server.readLine()).toBe('RCPT TO:<temp-fail@example.com>')
      await server.writeResponse('450 Greylisted, please try again later\r\n')
      expect(await server.readLine()).toBe('RSET')
      await server.writeResponse('250 OK\r\n')
      expect(await server.readLine()).toBe('QUIT')
      await server.writeResponse('221 bye\r\n')
    })

    const smtp = new SmtpTransport({
      connector: mock.connector,
      hostname: 'smtp.example.com',
      port: 465,
      secure: true,
    })

    const receipt = await smtp.send({
      from: 'sender@example.com',
      html: '<p>Hello</p>',
      subject: 'Hello',
      text: 'Hello',
      to: ['perm-fail@example.com', 'temp-fail@example.com'],
    })
    await smtp.close()
    await mock.wait()

    expect(receipt).toMatchObject({
      accepted: [],
      errorMessages: ['No SMTP recipients were accepted.'],
      rejected: ['perm-fail@example.com', 'temp-fail@example.com'],
      successful: false,
      category: 'recipients_rejected',
      code: 450,
      permanent: false,
    })
  })

  test('resets transaction and returns failed receipt when recipientRejectionPolicy is reject-all and a recipient is rejected', async () => {
    const mock = createMockConnector(async (server) => {
      await server.writeResponse('220 smtp.example.com ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250 smtp.example.com\r\n')
      expect(await server.readLine()).toBe('MAIL FROM:<sender@example.com>')
      await server.writeResponse('250 OK\r\n')
      expect(await server.readLine()).toBe('RCPT TO:<ok@example.com>')
      await server.writeResponse('250 Accepted\r\n')
      expect(await server.readLine()).toBe('RCPT TO:<bad@example.com>')
      await server.writeResponse('550 User unknown\r\n')
      expect(await server.readLine()).toBe('RSET')
      await server.writeResponse('250 OK\r\n')
      expect(await server.readLine()).toBe('QUIT')
      await server.writeResponse('221 bye\r\n')
    })

    const smtp = new SmtpTransport({
      connector: mock.connector,
      hostname: 'smtp.example.com',
      port: 465,
      recipientRejectionPolicy: 'reject-all',
      secure: true,
    })

    const receipt = await smtp.send({
      from: 'sender@example.com',
      html: '<p>Hello</p>',
      subject: 'Hello',
      text: 'Hello',
      to: ['ok@example.com', 'bad@example.com'],
    })
    await smtp.close()
    await mock.wait()

    expect(receipt).toMatchObject({
      accepted: ['ok@example.com'],
      errorMessages: ['SMTP rejected 1 recipient(s): bad@example.com'],
      rejected: ['bad@example.com'],
      successful: false,
      category: 'recipients_rejected',
      code: 550,
      permanent: true,
    })
  })

  test('marks failure as transient when reject-all policy encounters 4xx rejection', async () => {
    const mock = createMockConnector(async (server) => {
      await server.writeResponse('220 smtp.example.com ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250 smtp.example.com\r\n')
      expect(await server.readLine()).toBe('MAIL FROM:<sender@example.com>')
      await server.writeResponse('250 OK\r\n')
      expect(await server.readLine()).toBe('RCPT TO:<ok@example.com>')
      await server.writeResponse('250 Accepted\r\n')
      expect(await server.readLine()).toBe('RCPT TO:<busy@example.com>')
      await server.writeResponse('451 Mailbox busy\r\n')
      expect(await server.readLine()).toBe('RSET')
      await server.writeResponse('250 OK\r\n')
      expect(await server.readLine()).toBe('QUIT')
      await server.writeResponse('221 bye\r\n')
    })

    const smtp = new SmtpTransport({
      connector: mock.connector,
      hostname: 'smtp.example.com',
      port: 465,
      recipientRejectionPolicy: 'reject-all',
      secure: true,
    })

    const receipt = await smtp.send({
      from: 'sender@example.com',
      html: '<p>Hello</p>',
      subject: 'Hello',
      text: 'Hello',
      to: ['ok@example.com', 'busy@example.com'],
    })
    await smtp.close()
    await mock.wait()

    expect(receipt).toMatchObject({
      accepted: ['ok@example.com'],
      errorMessages: ['SMTP rejected 1 recipient(s): busy@example.com'],
      rejected: ['busy@example.com'],
      successful: false,
      category: 'recipients_rejected',
      code: 451,
      permanent: false,
    })
  })

  test('allows per-send override of recipientRejectionPolicy', async () => {
    const mock1 = createMockConnector(async (server) => {
      await server.writeResponse('220 smtp.example.com ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250 smtp.example.com\r\n')
      expect(await server.readLine()).toBe('MAIL FROM:<sender@example.com>')
      await server.writeResponse('250 OK\r\n')
      expect(await server.readLine()).toBe('RCPT TO:<ok@example.com>')
      await server.writeResponse('250 Accepted\r\n')
      expect(await server.readLine()).toBe('RCPT TO:<bad@example.com>')
      await server.writeResponse('550 User unknown\r\n')
      expect(await server.readLine()).toBe('RSET')
      await server.writeResponse('250 OK\r\n')
      expect(await server.readLine()).toBe('QUIT')
      await server.writeResponse('221 bye\r\n')
    })

    const smtp1 = new SmtpTransport({
      connector: mock1.connector,
      hostname: 'smtp.example.com',
      port: 465,
      secure: true,
    })

    const receipt1 = await smtp1.send(
      {
        from: 'sender@example.com',
        html: '<p>Hello</p>',
        subject: 'Hello',
        text: 'Hello',
        to: ['ok@example.com', 'bad@example.com'],
      },
      { recipientRejectionPolicy: 'reject-all' },
    )
    await smtp1.close()
    await mock1.wait()

    expect(receipt1).toMatchObject({
      accepted: ['ok@example.com'],
      errorMessages: ['SMTP rejected 1 recipient(s): bad@example.com'],
      rejected: ['bad@example.com'],
      successful: false,
      category: 'recipients_rejected',
      code: 550,
      permanent: true,
    })

    const mock2 = createMockConnector(async (server) => {
      await server.writeResponse('220 smtp.example.com ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250 smtp.example.com\r\n')
      expect(await server.readLine()).toBe('MAIL FROM:<sender@example.com>')
      await server.writeResponse('250 OK\r\n')
      expect(await server.readLine()).toBe('RCPT TO:<ok@example.com>')
      await server.writeResponse('250 Accepted\r\n')
      expect(await server.readLine()).toBe('RCPT TO:<bad@example.com>')
      await server.writeResponse('550 User unknown\r\n')
      expect(await server.readLine()).toBe('DATA')
      await server.writeResponse('354 Continue\r\n')
      await server.readData()
      await server.writeResponse('250 queued\r\n')
      expect(await server.readLine()).toBe('QUIT')
      await server.writeResponse('221 bye\r\n')
    })

    const smtp2 = new SmtpTransport({
      connector: mock2.connector,
      hostname: 'smtp.example.com',
      port: 465,
      recipientRejectionPolicy: 'reject-all',
      secure: true,
    })

    const receipt2 = await smtp2.send(
      {
        from: 'sender@example.com',
        html: '<p>Hello</p>',
        subject: 'Hello',
        text: 'Hello',
        to: ['ok@example.com', 'bad@example.com'],
      },
      { recipientRejectionPolicy: 'deliver-accepted' },
    )
    await smtp2.close()
    await mock2.wait()

    expect(receipt2.successful).toBe(true)
    if (receipt2.successful) {
      expect(receipt2.accepted).toEqual(['ok@example.com'])
      expect(receipt2.rejected).toEqual(['bad@example.com'])
    }
  })

  test('signs outgoing messages with transport-level DKIM settings', async () => {
    const privateKey = await createDkimPrivateKey()
    let data = ''
    const mock = createMockConnector(async (server) => {
      await server.writeResponse('220 smtp.example.com ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250 smtp.example.com\r\n')
      expect(await server.readLine()).toBe('MAIL FROM:<sender@example.com>')
      await server.writeResponse('250 OK\r\n')
      expect(await server.readLine()).toBe('RCPT TO:<recipient@example.com>')
      await server.writeResponse('250 Accepted\r\n')
      expect(await server.readLine()).toBe('DATA')
      await server.writeResponse('354 Continue\r\n')
      data = await server.readData()
      await server.writeResponse('250 queued\r\n')
      expect(await server.readLine()).toBe('QUIT')
      await server.writeResponse('221 Bye\r\n')
    })

    const smtp = new SmtpTransport({
      connector: mock.connector,
      dkim: {
        domainName: 'example.com',
        keySelector: 'test',
        privateKey,
      },
      hostname: 'smtp.example.com',
      port: 465,
      secure: true,
    })

    const receipt = await smtp.send(createEmailMessage('Signed'))
    await smtp.close()
    await mock.wait()

    expect(receipt.successful).toBe(true)
    expect(data.startsWith('DKIM-Signature: ')).toBe(true)
    expect(data).toMatch(/\sd=example\.com;/)
    expect(data).toMatch(/\ss=test;/)
    expect(data).toContain(`${CRLF}From: sender@example.com`)
  })

  test('uses per-message DKIM settings instead of transport defaults', async () => {
    const transportKey = await createDkimPrivateKey()
    const messageKey = await createDkimPrivateKey()
    let data = ''
    const mock = createMockConnector(async (server) => {
      await server.writeResponse('220 smtp.example.com ready\r\n')
      await server.readLine()
      await server.writeResponse('250 smtp.example.com\r\n')
      await server.readLine()
      await server.writeResponse('250 OK\r\n')
      await server.readLine()
      await server.writeResponse('250 Accepted\r\n')
      await server.readLine()
      await server.writeResponse('354 Continue\r\n')
      data = await server.readData()
      await server.writeResponse('250 queued\r\n')
      expect(await server.readLine()).toBe('QUIT')
      await server.writeResponse('221 Bye\r\n')
    })

    const smtp = new SmtpTransport({
      connector: mock.connector,
      dkim: {
        domainName: 'transport.example.com',
        keySelector: 'transport',
        privateKey: transportKey,
      },
      hostname: 'smtp.example.com',
      port: 465,
      secure: true,
    })

    const receipt = await smtp.send({
      ...createEmailMessage('Override'),
      dkim: {
        domainName: 'message.example.com',
        keySelector: 'message',
        privateKey: messageKey,
      },
    })
    await smtp.close()
    await mock.wait()

    expect(receipt.successful).toBe(true)
    expect(data).toMatch(/\sd=message\.example\.com;/)
    expect(data).toMatch(/\ss=message;/)
    expect(data).not.toContain('transport.example.com')
  })

  test.each([
    {
      name: 'signs with per-send DKIM without transport or legacy settings',
      transportDkim: false,
      legacyDkim: false,
      sendDkim: true,
      expectedDomain: 'send.example.com',
      expectedSelector: 'send',
    },
    {
      name: 'uses per-send DKIM instead of transport defaults',
      transportDkim: true,
      legacyDkim: false,
      sendDkim: true,
      expectedDomain: 'send.example.com',
      expectedSelector: 'send',
    },
    {
      name: 'uses per-send DKIM instead of both legacy and transport settings',
      transportDkim: true,
      legacyDkim: true,
      sendDkim: true,
      expectedDomain: 'send.example.com',
      expectedSelector: 'send',
    },
    {
      name: 'inherits legacy DKIM when per-send options omit DKIM',
      transportDkim: true,
      legacyDkim: true,
      sendDkim: false,
      expectedDomain: 'legacy.example.com',
      expectedSelector: 'legacy',
    },
    {
      name: 'inherits transport DKIM when per-send options omit DKIM',
      transportDkim: true,
      legacyDkim: false,
      sendDkim: false,
      expectedDomain: 'transport.example.com',
      expectedSelector: 'transport',
    },
    {
      name: 'leaves messages unsigned when DKIM is unconfigured',
      transportDkim: false,
      legacyDkim: false,
      sendDkim: false,
      expectedDomain: undefined,
      expectedSelector: undefined,
    },
  ])('$name', async ({ transportDkim, legacyDkim, sendDkim, expectedDomain, expectedSelector }) => {
    const privateKey = await createDkimPrivateKey()
    let data = ''
    const mock = createMockConnector(async (server) => {
      await server.writeResponse('220 smtp.example.com ready\r\n')
      await server.readLine()
      await server.writeResponse('250 smtp.example.com\r\n')
      await server.readLine()
      await server.writeResponse('250 OK\r\n')
      await server.readLine()
      await server.writeResponse('250 Accepted\r\n')
      await server.readLine()
      await server.writeResponse('354 Continue\r\n')
      data = await server.readData()
      await server.writeResponse('250 queued\r\n')
      expect(await server.readLine()).toBe('QUIT')
      await server.writeResponse('221 Bye\r\n')
    })
    const smtp = new SmtpTransport({
      connector: mock.connector,
      ...(transportDkim
        ? { dkim: { domainName: 'transport.example.com', keySelector: 'transport', privateKey } }
        : {}),
      hostname: 'smtp.example.com',
      port: 465,
      secure: true,
    })
    const message: EmailMessage = {
      ...createEmailMessage('DKIM options'),
      ...(legacyDkim
        ? { dkim: { domainName: 'legacy.example.com', keySelector: 'legacy', privateKey } }
        : {}),
    }
    const options: SmtpSendOptions = sendDkim
      ? { dkim: { domainName: 'send.example.com', keySelector: 'send', privateKey } }
      : {}

    const receipt = await smtp.send(message, options)
    await smtp.close()
    await mock.wait()

    expect(receipt).toMatchObject({
      successful: true,
      accepted: ['recipient@example.com'],
      rejected: [],
    })
    expect(data).toContain('Subject: DKIM options')
    if (expectedDomain === undefined) {
      expect(data).not.toContain('DKIM-Signature: ')
    } else {
      expect(data).toStartWith('DKIM-Signature: ')
      // DKIM tags may start a folded line, so any whitespace may precede them.
      expect(data).toMatch(new RegExp(`\\sd=${expectedDomain.replaceAll('.', '\\.')};`))
      expect(data).toMatch(new RegExp(`\\ss=${expectedSelector};`))
      expect(data.match(/^DKIM-Signature:/gm)).toHaveLength(1)
    }
  })

  test('keeps per-send DKIM scoped to one send on a pooled EmailAdapter', async () => {
    const privateKey = await createDkimPrivateKey()
    const messages: string[] = []
    const mock = createMockConnector(async (server) => {
      await server.writeResponse('220 smtp.example.com ready\r\n')
      await server.readLine()
      await server.writeResponse('250 smtp.example.com\r\n')
      for (let index = 0; index < 2; index += 1) {
        await server.readLine()
        await server.writeResponse('250 OK\r\n')
        await server.readLine()
        await server.writeResponse('250 Accepted\r\n')
        await server.readLine()
        await server.writeResponse('354 Continue\r\n')
        messages.push(await server.readData())
        await server.writeResponse('250 queued\r\n')
      }
      expect(await server.readLine()).toBe('QUIT')
      await server.writeResponse('221 Bye\r\n')
    })
    const smtp = new SmtpTransport({
      connector: mock.connector,
      dkim: { domainName: 'transport.example.com', keySelector: 'transport', privateKey },
      hostname: 'smtp.example.com',
      port: 465,
      secure: true,
      pool: { maxConnections: 1, maxMessages: 2 },
    })
    const adapter: EmailAdapter = smtp
    const message = createEmailMessage('Scoped DKIM')
    const options: SmtpSendOptions = {
      dkim: { domainName: 'send.example.com', keySelector: 'send', privateKey },
    }

    const firstReceipt = await smtp.send(message, options)
    const secondReceipt = await adapter.send(message)
    await smtp.close()
    await mock.wait()

    expect(firstReceipt.successful).toBe(true)
    expect(secondReceipt.successful).toBe(true)
    expect(messages).toHaveLength(2)
    expect(messages[0]).toMatch(/\sd=send\.example\.com;/)
    expect(messages[1]).toMatch(/\sd=transport\.example\.com;/)
    expect(message).not.toHaveProperty('dkim')
    expect(mock.connectCount()).toBe(1)
  })

  test('validates per-send DKIM instead of falling back to transport defaults', async () => {
    const privateKey = await createDkimPrivateKey()
    const mock = createMockConnector(async () => {
      throw new Error('SMTP connection should not be opened for invalid DKIM options.')
    })
    const smtp = new SmtpTransport({
      connector: mock.connector,
      dkim: { domainName: 'transport.example.com', keySelector: 'transport', privateKey },
      hostname: 'smtp.example.com',
      port: 465,
      secure: true,
    })

    const receipt = await smtp.send(createEmailMessage('Invalid per-send DKIM'), {
      dkim: { domainName: 'invalid domain', keySelector: 'send', privateKey },
    })
    await smtp.close()

    expect(receipt).toMatchObject({
      accepted: [],
      errorMessages: [
        'Invalid DKIM domainName: expected a DNS domain without whitespace or separators.',
      ],
      rejected: [],
      successful: false,
    })
    expect(mock.connectCount()).toBe(0)
  })

  test('rejects malformed DKIM keys with repeated PEM markers before connecting', async () => {
    const repeatedPemMarkers = '-----BEGIN PRIVATE KEY-----a'.repeat(1_000)
    const mock = createMockConnector(async () => {
      throw new Error('SMTP connection should not be opened for invalid DKIM keys.')
    })
    const smtp = new SmtpTransport({
      connector: mock.connector,
      dkim: {
        domainName: 'example.com',
        keySelector: 'test',
        privateKey: repeatedPemMarkers,
      },
      hostname: 'smtp.example.com',
      port: 465,
      secure: true,
    })

    const receipt = await smtp.send(createEmailMessage('Invalid DKIM key'))
    await smtp.close()

    expect(receipt).toMatchObject({
      accepted: [],
      errorMessages: [
        'Invalid DKIM private key: expected PKCS#8 PRIVATE KEY or PKCS#1 RSA PRIVATE KEY PEM.',
      ],
      rejected: [],
      successful: false,
    })
    expect(mock.connectCount()).toBe(0)
  })

  test('rejects DKIM tag value injection before connecting', async () => {
    const privateKey = await createDkimPrivateKey()
    const mock = createMockConnector(async () => {
      throw new Error('SMTP connection should not be opened for invalid DKIM options.')
    })
    const smtp = new SmtpTransport({
      connector: mock.connector,
      dkim: {
        domainName: 'example.com;\r\nX-Injected: yes',
        keySelector: 'test',
        privateKey,
      },
      hostname: 'smtp.example.com',
      port: 465,
      secure: true,
    })

    const receipt = await smtp.send(createEmailMessage('Invalid DKIM options'))
    await smtp.close()

    expect(receipt).toMatchObject({
      accepted: [],
      errorMessages: [
        'Invalid DKIM domainName: expected a DNS domain without whitespace or separators.',
      ],
      rejected: [],
      successful: false,
    })
    expect(mock.connectCount()).toBe(0)
  })

  test('uses the SMTP envelope override without changing visible headers', async () => {
    let data = ''
    const mock = createMockConnector(async (server) => {
      await server.writeResponse('220 smtp.example.com ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250 smtp.example.com\r\n')
      expect(await server.readLine()).toBe('MAIL FROM:<bounce@example.com>')
      await server.writeResponse('250 OK\r\n')
      expect(await server.readLine()).toBe('RCPT TO:<actual@example.com>')
      await server.writeResponse('250 Accepted\r\n')
      expect(await server.readLine()).toBe('DATA')
      await server.writeResponse('354 Continue\r\n')
      data = await server.readData()
      await server.writeResponse('250 queued\r\n')
      expect(await server.readLine()).toBe('QUIT')
      await server.writeResponse('221 Bye\r\n')
    })

    const smtp = new SmtpTransport({
      connector: mock.connector,
      hostname: 'smtp.example.com',
      port: 465,
      secure: true,
    })

    const receipt = await smtp.send({
      envelope: {
        from: 'bounce@example.com',
        to: 'actual@example.com',
      },
      from: 'sender@example.com',
      html: '<p>Hello</p>',
      subject: 'Envelope',
      text: 'Hello',
      to: 'visible@example.com',
    })
    await smtp.close()
    await mock.wait()

    expect(receipt.successful).toBe(true)
    expect(data).toContain('From: sender@example.com')
    expect(data).toContain('To: visible@example.com')
    expect(data).not.toContain('actual@example.com')
  })

  test('verify succeeds after greeting, TLS negotiation, and authentication', async () => {
    const mock = createMockConnector(async (server) => {
      await server.writeResponse('220 smtp.example.com ESMTP ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250-smtp.example.com\r\n250 STARTTLS\r\n')
      expect(await server.readLine()).toBe('STARTTLS')
      await server.writeResponse('220 Ready to start TLS\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250 AUTH PLAIN LOGIN\r\n')
      expect(await server.readLine()).toBe('AUTH PLAIN AHVzZXIAcGFzcw==')
      await server.writeResponse('235 Authentication successful\r\n')
      expect(await server.readLine()).toBe('QUIT')
      await server.writeResponse('221 Bye\r\n')
    })

    const smtp = new SmtpTransport({
      auth: { password: 'pass', username: 'user' },
      connector: mock.connector,
      hostname: 'smtp.example.com',
      port: 587,
      secure: 'starttls',
    })

    expect(await smtp.verify()).toBeUndefined()
    await mock.wait()
  })

  test('verify fails when authentication is rejected', async () => {
    const mock = createMockConnector(async (server) => {
      await server.writeResponse('220 smtp.example.com ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250 AUTH PLAIN\r\n')
      expect(await server.readLine()).toBe('AUTH PLAIN AHVzZXIAcGFzcw==')
      await server.writeResponse('535 Authentication failed\r\n')
    })

    const smtp = new SmtpTransport({
      auth: { password: 'pass', username: 'user' },
      connector: mock.connector,
      hostname: 'smtp.example.com',
      port: 465,
      secure: true,
    })

    expect(await throwingRejection(smtp.verify())).toThrow(
      'Unexpected SMTP response to AUTH [REDACTED]: 535 Authentication failed',
    )
  })

  test('verify fails before STARTTLS when the server does not advertise STARTTLS', async () => {
    const mock = createMockConnector(async (server) => {
      await server.writeResponse('220 smtp.example.com ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250 smtp.example.com\r\n')
    })

    const smtp = new SmtpTransport({
      connector: mock.connector,
      hostname: 'smtp.example.com',
      port: 587,
      secure: 'starttls',
    })

    expect(await throwingRejection(smtp.verify())).toThrow(
      'SMTP server does not advertise STARTTLS.',
    )
  })

  test('verify fails when the greeting times out', async () => {
    const mock = createMockConnector(async () => {
      await Bun.sleep(20)
    })

    const smtp = new SmtpTransport({
      connector: mock.connector,
      greetingTimeout: 1,
      hostname: 'smtp.example.com',
      port: 465,
      secure: true,
    })

    expect(await throwingRejection(smtp.verify())).toThrow('SMTP response timed out after 1ms.')
  })

  test('aborts in-flight send when signal is aborted during session send', async () => {
    const mock = createMockConnector(async (server) => {
      try {
        await server.writeResponse('220 smtp.example.com ready\r\n')
        expect(await server.readLine()).toBe('EHLO localhost')
        await server.writeResponse('250-smtp.example.com\r\n250 HELP\r\n')
        expect(await server.readLine()).toBe('MAIL FROM:<sender@example.com>')
        await server.writeResponse('250 Sender ok\r\n')
        expect(await server.readLine()).toBe('RCPT TO:<recipient@example.com>')
        await server.writeResponse('250 Recipient ok\r\n')
        expect(await server.readLine()).toBe('DATA')
        // Hold the response to DATA so client can abort while waiting
        await Bun.sleep(150)
        await server.writeResponse('354 Start mail input\r\n')
      } catch {}
    })

    const smtp = new SmtpTransport({
      connector: mock.connector,
      hostname: 'smtp.example.com',
      port: 25,
      secure: false,
    })

    const controller = new AbortController()
    const sendPromise = smtp.send(
      {
        from: 'sender@example.com',
        to: 'recipient@example.com',
        subject: 'Test in-flight abort',
        html: '<p>Hello world</p>',
        text: 'Hello world',
      },
      { signal: controller.signal },
    )

    setTimeout(() => {
      controller.abort(new DOMException('Operation aborted in-flight', 'AbortError'))
    }, 30)

    const receipt = await sendPromise
    expect(receipt).toMatchObject({
      successful: false,
      category: 'timeout',
      permanent: false,
      rejected: ['recipient@example.com'],
      errorMessages: ['Operation aborted in-flight'],
    })

    await smtp.close()
  })

  test('reports an abort after the message body was written as permanent', async () => {
    const mock = createMockConnector(async (server) => {
      try {
        await server.writeResponse('220 smtp.example.com ready\r\n')
        await server.readLine()
        await server.writeResponse('250 smtp.example.com\r\n')
        await server.readLine()
        await server.writeResponse('250 Sender ok\r\n')
        await server.readLine()
        await server.writeResponse('250 Recipient ok\r\n')
        await server.readLine()
        await server.writeResponse('354 Start mail input\r\n')
        await server.readData()
        // The server may queue the message but its 250 never arrives before the abort.
        await Bun.sleep(150)
      } catch {}
    })
    const smtp = new SmtpTransport({
      connector: mock.connector,
      hostname: 'smtp.example.com',
      port: 25,
      secure: false,
    })

    const controller = new AbortController()
    const sendPromise = smtp.send(createEmailMessage('Late abort', 'recipient@example.com'), {
      signal: controller.signal,
    })
    setTimeout(() => {
      controller.abort(new DOMException('Timed out waiting for 250', 'TimeoutError'))
    }, 50)

    expect(await sendPromise).toMatchObject({
      successful: false,
      category: 'timeout',
      permanent: true,
    })
    await smtp.close()
  })

  test('aborts queued send while waiting for connection pool slot', async () => {
    const mock = createMockConnector(async (server, index) => {
      try {
        if (index === 1) {
          await server.writeResponse('220 smtp.example.com ready\r\n')
          expect(await server.readLine()).toBe('EHLO localhost')
          await server.writeResponse('250-smtp.example.com\r\n250 HELP\r\n')
          expect(await server.readLine()).toBe('MAIL FROM:<sender@example.com>')
          await server.writeResponse('250 Sender ok\r\n')
          expect(await server.readLine()).toBe('RCPT TO:<recipient1@example.com>')
          await server.writeResponse('250 Recipient ok\r\n')
          expect(await server.readLine()).toBe('DATA')
          await server.writeResponse('354 Start mail input\r\n')
          await server.readData()
          await server.writeResponse('250 Message accepted\r\n')
          if ((await server.readLine()) === 'QUIT') {
            await server.writeResponse('221 Bye\r\n')
          }
        }
      } catch {}
    })

    const smtp = new SmtpTransport({
      connector: mock.connector,
      hostname: 'smtp.example.com',
      port: 25,
      pool: { maxConnections: 1 },
      secure: false,
    })

    const sendPromise1 = smtp.send({
      from: 'sender@example.com',
      to: 'recipient1@example.com',
      subject: 'First',
      html: '<p>First</p>',
      text: 'First',
    })

    await Bun.sleep(30)

    const controller = new AbortController()
    const sendPromise2 = smtp.send(
      {
        from: 'sender@example.com',
        to: 'recipient2@example.com',
        subject: 'Second',
        html: '<p>Second</p>',
        text: 'Second',
      },
      { signal: controller.signal },
    )

    setTimeout(() => {
      controller.abort(new DOMException('Queued send aborted', 'AbortError'))
    }, 30)

    const receipt2 = await sendPromise2
    expect(receipt2).toMatchObject({
      successful: false,
      category: 'timeout',
      permanent: false,
      rejected: ['recipient2@example.com'],
      errorMessages: ['Queued send aborted'],
    })

    await sendPromise1
    await smtp.close()
  })

  test('returns a slot opened for an aborted waiter to the pool', async () => {
    const releaseFirst = createDeferred<void>()
    const secondConnectionStarted = createDeferred<void>()
    const releaseSecondGreeting = createDeferred<void>()
    const mock = createMockConnector(async (server, index) => {
      try {
        if (index === 1) {
          await server.writeResponse('220 smtp.example.com ready\r\n')
          expect(await server.readLine()).toBe('EHLO localhost')
          await server.writeResponse('250 smtp.example.com\r\n')
          expect(await server.readLine()).toBe('MAIL FROM:<sender@example.com>')
          await releaseFirst.promise
          await server.writeResponse('451 Try again later\r\n')
          return
        }

        secondConnectionStarted.resolve()
        await releaseSecondGreeting.promise
        await server.writeResponse('220 smtp.example.com ready\r\n')
        expect(await server.readLine()).toBe('EHLO localhost')
        await server.writeResponse('250 smtp.example.com\r\n')
        expect(await server.readLine()).toBe('MAIL FROM:<sender@example.com>')
        await server.writeResponse('250 Sender ok\r\n')
        expect(await server.readLine()).toBe('RCPT TO:<recipient3@example.com>')
        await server.writeResponse('250 Recipient ok\r\n')
        expect(await server.readLine()).toBe('DATA')
        await server.writeResponse('354 Start mail input\r\n')
        await server.readData()
        await server.writeResponse('250 Message accepted\r\n')
        if ((await server.readLine()) === 'QUIT') {
          await server.writeResponse('221 Bye\r\n')
        }
      } catch {}
    })

    const smtp = new SmtpTransport({
      connector: mock.connector,
      hostname: 'smtp.example.com',
      port: 25,
      pool: { maxConnections: 1 },
      secure: false,
    })

    const sendPromise1 = smtp.send(createEmailMessage('First', 'recipient1@example.com'))
    await Bun.sleep(20)

    const controller = new AbortController()
    const sendPromise2 = smtp.send(createEmailMessage('Second', 'recipient2@example.com'), {
      signal: controller.signal,
    })
    await Bun.sleep(20)

    // The first send fails and its slot is discarded, so a new slot is opened for the waiter.
    releaseFirst.resolve()
    expect(await sendPromise1).toMatchObject({ successful: false })
    await secondConnectionStarted.promise

    controller.abort(new DOMException('Queued send aborted', 'AbortError'))
    expect(await sendPromise2).toMatchObject({ successful: false, category: 'timeout' })

    releaseSecondGreeting.resolve()
    const receipt3 = await Promise.race([
      smtp.send(createEmailMessage('Third', 'recipient3@example.com')),
      Bun.sleep(1000).then(() => 'stalled' as const),
    ])

    expect(receipt3).toMatchObject({ successful: true, accepted: ['recipient3@example.com'] })
    expect(mock.connectCount()).toBe(2)
    await smtp.close()
  })

  test('returns a validation receipt instead of throwing for invalid recipients', async () => {
    const mock = createMockConnector(async () => {})
    const smtp = new SmtpTransport({
      connector: mock.connector,
      hostname: 'smtp.example.com',
      port: 25,
      secure: false,
    })

    const receipt = await smtp.send(createEmailMessage('Invalid', 'not an address'))

    expect(receipt).toMatchObject({
      successful: false,
      category: 'validation',
      permanent: true,
      errorMessages: ['Invalid email address: not an address'],
    })
    expect(mock.connectCount()).toBe(0)
    await smtp.close()
  })

  test('closes idle SMTP session after idleTimeout expires', async () => {
    let quitReceived = false
    const mock = createMockConnector(async (server) => {
      await server.writeResponse('220 smtp.example.com ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250 smtp.example.com\r\n')
      expect(await server.readLine()).toBe('MAIL FROM:<sender@example.com>')
      await server.writeResponse('250 OK\r\n')
      expect(await server.readLine()).toBe('RCPT TO:<recipient@example.com>')
      await server.writeResponse('250 Accepted\r\n')
      expect(await server.readLine()).toBe('DATA')
      await server.writeResponse('354 Continue\r\n')
      await server.readData()
      await server.writeResponse('250 queued\r\n')
      expect(await server.readLine()).toBe('QUIT')
      quitReceived = true
      await server.writeResponse('221 Bye\r\n')
    })

    const smtp = new SmtpTransport({
      connector: mock.connector,
      hostname: 'smtp.example.com',
      port: 465,
      pool: { maxConnections: 1, idleTimeout: 50 },
      secure: true,
    })

    const receipt = await smtp.send(createEmailMessage('Test', 'recipient@example.com'))
    expect(receipt.successful).toBe(true)
    expect(quitReceived).toBe(false)

    await Bun.sleep(80)
    expect(quitReceived).toBe(true)
    await smtp.close()
    await mock.wait()
  })

  test('initializes and sends through URL connection string', async () => {
    let authenticated = false
    const mock = createMockConnector(async (server) => {
      await server.writeResponse('220 smtp.example.com ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250-smtp.example.com\r\n250 AUTH PLAIN\r\n')
      expect(await server.readLine()).toBe('AUTH PLAIN AHVzZXIAcGFzcw==')
      authenticated = true
      await server.writeResponse('235 2.7.0 Authentication successful\r\n')
      expect(await server.readLine()).toBe('MAIL FROM:<sender@example.com>')
      await server.writeResponse('250 OK\r\n')
      expect(await server.readLine()).toBe('RCPT TO:<recipient@example.com>')
      await server.writeResponse('250 Accepted\r\n')
      expect(await server.readLine()).toBe('DATA')
      await server.writeResponse('354 Continue\r\n')
      await server.readData()
      await server.writeResponse('250 queued\r\n')
      expect(await server.readLine()).toBe('QUIT')
      await server.writeResponse('221 Bye\r\n')
    })

    const smtp = new SmtpTransport({
      connector: mock.connector,
      url: 'smtps://user:pass@smtp.example.com:465',
    })

    const receipt = await smtp.send(createEmailMessage('URL send', 'recipient@example.com'))
    expect(receipt.successful).toBe(true)
    expect(authenticated).toBe(true)
    await smtp.close()
    await mock.wait()
  })

  test('normalizes internationalized domain names (IDNA / Punycode) in recipient addresses', async () => {
    let rcptCommand = ''
    const mock = createMockConnector(async (server) => {
      await server.writeResponse('220 smtp.example.com ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250 smtp.example.com\r\n')
      expect(await server.readLine()).toBe('MAIL FROM:<sender@example.com>')
      await server.writeResponse('250 OK\r\n')
      rcptCommand = await server.readLine()
      await server.writeResponse('250 Accepted\r\n')
      expect(await server.readLine()).toBe('DATA')
      await server.writeResponse('354 Continue\r\n')
      await server.readData()
      await server.writeResponse('250 queued\r\n')
      expect(await server.readLine()).toBe('QUIT')
      await server.writeResponse('221 Bye\r\n')
    })

    const smtp = new SmtpTransport({
      connector: mock.connector,
      hostname: 'smtp.example.com',
      port: 465,
      secure: true,
    })

    const receipt = await smtp.send(createEmailMessage('IDNA', 'user@日本.jp'))
    expect(receipt.successful).toBe(true)
    expect(rcptCommand).toBe('RCPT TO:<user@xn--wgv71a.jp>')
    await smtp.close()
    await mock.wait()
  })

  test('preserves pooled connection slot when pre-send validation fails', async () => {
    const mock = createMockConnector(async (server) => {
      await server.writeResponse('220 smtp.example.com ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250 smtp.example.com\r\n')
      expect(await server.readLine()).toBe('MAIL FROM:<sender@example.com>')
      await server.writeResponse('250 OK\r\n')
      expect(await server.readLine()).toBe('RCPT TO:<valid@example.com>')
      await server.writeResponse('250 Accepted\r\n')
      expect(await server.readLine()).toBe('DATA')
      await server.writeResponse('354 Continue\r\n')
      await server.readData()
      await server.writeResponse('250 queued\r\n')
      expect(await server.readLine()).toBe('QUIT')
      await server.writeResponse('221 Bye\r\n')
    })

    const smtp = new SmtpTransport({
      connector: mock.connector,
      hostname: 'smtp.example.com',
      port: 465,
      secure: true,
    })

    const failedReceipt = await smtp.send(createEmailMessage('Test', 'ユーザー@example.com'))

    expect(failedReceipt).toMatchObject({
      successful: false,
      errorMessages: [
        'SMTP server does not advertise SMTPUTF8 for internationalized email addresses.',
      ],
    })

    const successReceipt = await smtp.send(createEmailMessage('Valid', 'valid@example.com'))
    expect(successReceipt.successful).toBe(true)

    await smtp.close()
    await mock.wait()

    expect(mock.connectCount()).toBe(1)
  })
})

describe('SMTP reply contract', () => {
  // Answers whatever the client sends after the scripted part (RSET, QUIT) until QUIT.
  // After a failure the client discards the session, so a closed stream also ends it.
  const drain = async (server: MockSmtpServer): Promise<void> => {
    while (true) {
      const line = await server.readLine().catch(() => undefined)
      if (line === undefined) return
      if (line === 'QUIT') {
        await server.writeResponse('221 Bye\r\n')
        return
      }
      await server.writeResponse('250 OK\r\n')
    }
  }

  const greet = async (server: MockSmtpServer, ehlo = '250 smtp.example.com\r\n') => {
    await server.writeResponse('220 smtp.example.com ready\r\n')
    await server.readLine()
    await server.writeResponse(ehlo)
  }

  const run = async (
    script: (server: MockSmtpServer) => Promise<void>,
    message: Partial<EmailMessage> = {},
    auth?: { username: string; password: string },
  ) => {
    const mock = createMockConnector(script)
    const smtp = new SmtpTransport({
      connector: mock.connector,
      hostname: 'smtp.example.com',
      port: 465,
      secure: true,
      ...(auth !== undefined ? { auth } : {}),
    })
    const receipt = await smtp.send({ ...createEmailMessage('Hello'), ...message })
    await smtp.close()
    await mock.wait()
    return { receipt }
  }

  test.each([
    ['550', true],
    ['451', false],
  ])('a %s reply to MAIL FROM fails without sending RCPT', async (code, permanent) => {
    const seen: string[] = []
    const { receipt } = await run(async (server) => {
      await greet(server)
      seen.push(await server.readLine())
      await server.writeResponse(`${code} sender refused\r\n`)
      await drain(server)
      seen.push(...server.commands)
    })

    expect(seen[0]).toStartWith('MAIL FROM:<sender@example.com>')
    expect(seen.some((line) => line.startsWith('RCPT TO'))).toBe(false)
    expect(receipt).toMatchObject({
      successful: false,
      category: 'smtp',
      code: Number(code),
      permanent,
      // SMTP lists only recipients refused at RCPT TO; none were.
      rejected: [],
    })
  })

  test.each([
    ['554', true],
    ['452', false],
  ])('a %s reply after the message data fails with that code', async (code, permanent) => {
    const { receipt } = await run(async (server) => {
      await greet(server)
      await server.readLine()
      await server.writeResponse('250 OK\r\n')
      await server.readLine()
      await server.writeResponse('250 OK\r\n')
      expect(await server.readLine()).toBe('DATA')
      await server.writeResponse('354 Go ahead\r\n')
      await server.readData()
      await server.writeResponse(`${code} message refused\r\n`)
      await drain(server)
    })

    expect(receipt).toMatchObject({ successful: false, code: Number(code), permanent })
  })

  test('a 554 reply to DATA itself fails before any message data is sent', async () => {
    const { receipt } = await run(async (server) => {
      await greet(server)
      await server.readLine()
      await server.writeResponse('250 OK\r\n')
      await server.readLine()
      await server.writeResponse('250 OK\r\n')
      expect(await server.readLine()).toBe('DATA')
      await server.writeResponse('554 no valid recipients\r\n')
      await drain(server)
    })

    expect(receipt).toMatchObject({ successful: false, code: 554, permanent: true })
  })

  test('a 535 reply to AUTH during send fails without MAIL FROM', async () => {
    const seen: string[] = []
    const { receipt } = await run(
      async (server) => {
        await greet(server, '250 AUTH PLAIN\r\n')
        seen.push(await server.readLine())
        await server.writeResponse('535 Authentication failed\r\n')
        // The client may close without QUIT after a failed login.
        await drain(server)
        seen.push(...server.commands)
      },
      {},
      { username: 'user', password: 'pass' },
    )

    expect(seen[0]).toStartWith('AUTH PLAIN')
    expect(seen.some((line) => line.startsWith('MAIL FROM'))).toBe(false)
    expect(receipt).toMatchObject({ successful: false, code: 535, permanent: true })
    if (!receipt.successful) {
      expect(receipt.errorMessages.join(' ')).not.toContain('AHVzZXIAcGFzcw')
    }
  })
})
