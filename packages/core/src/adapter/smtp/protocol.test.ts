import { describe, expect, test } from 'bun:test'

import { throwingRejection, rejection } from '../../../../../test-utils/promise'
import {
  openSmtpSession,
  runSmtpSession,
  SmtpCommandError,
  SmtpResponseBufferLimitError,
} from './protocol'
import type { SmtpSendOptions, SmtpSendResult, SmtpSessionOptions } from './protocol'
import type { SmtpSocket } from './types'

const CRLF = '\r\n'

const createMockSocket = (
  handler: (server: {
    readLine(): Promise<string>
    writeResponse(value: string | Uint8Array): Promise<void>
    readData(): Promise<string>
    close(): Promise<void>
  }) => Promise<void>,
): { socket: SmtpSocket; wait: () => Promise<void> } => {
  const clientToServer = new TransformStream<Uint8Array, Uint8Array>()
  const serverToClient = new TransformStream<Uint8Array, Uint8Array>()
  const reader = clientToServer.readable.getReader()
  const writer = serverToClient.writable.getWriter()
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  let buffer = ''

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

  const task = handler({
    readLine,
    writeResponse: (value: string | Uint8Array) =>
      writer.write(typeof value === 'string' ? encoder.encode(value) : value),
    readData: async () => {
      const lines: string[] = []
      while (true) {
        const line = await readLine()
        if (line === '.') {
          return lines.join(CRLF)
        }
        lines.push(line)
      }
    },
    close: async () => {
      await writer.close()
    },
  })
    .catch(() => {})
    .finally(() => {
      writer.close().catch(() => {})
    })

  const socket: SmtpSocket = {
    readable: serverToClient.readable,
    writable: clientToServer.writable,
    opened: Promise.resolve(),
    close: async () => {
      await reader.cancel()
      await writer.close().catch(() => {})
    },
  }

  return { socket, wait: () => task }
}

const baseOptions: SmtpSessionOptions = {
  clientName: 'localhost',
  secureTransport: 'off',
}

const sendOptions: SmtpSendOptions = {
  mailFrom: 'sender@example.com',
  rawMessage: 'From: sender@example.com\r\nSubject: Test\r\n\r\nHello',
  recipients: ['recipient@example.com'],
}

describe('openSmtpSession', () => {
  test('opens a session successfully', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      await server.readLine()
      await server.writeResponse('250 ok\r\n')
      await server.readLine()
      await server.writeResponse('221 bye\r\n')
    })

    const session = await openSmtpSession(socket, baseOptions)
    await session.close()
    await wait()
  })

  test('throws on unexpected greeting', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('554 service not available\r\n')
    })

    expect(await throwingRejection(openSmtpSession(socket, baseOptions))).toThrow(
      'Unexpected SMTP greeting',
    )
    await wait()
  })

  test('throws on invalid SMTP response format', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('not a valid response\r\n')
    })

    expect(await throwingRejection(openSmtpSession(socket, baseOptions))).toThrow(
      'Invalid SMTP response',
    )
    await wait()
  })

  test('throws when connection closes before complete response', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220-')
      await server.close()
    })

    expect(await throwingRejection(openSmtpSession(socket, baseOptions))).toThrow(
      'SMTP connection closed before a complete response was received',
    )
    await wait()
  })

  test('rejects an oversized response buffer and closes the socket', async () => {
    let closed = false
    const { socket: baseSocket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('x'.repeat(4097))
    })
    const socket: SmtpSocket = {
      ...baseSocket,
      close: async () => {
        closed = true
        await baseSocket.close?.()
      },
    }

    expect(await rejection(openSmtpSession(socket, baseOptions))).toBeInstanceOf(
      SmtpResponseBufferLimitError,
    )
    expect(closed).toBe(true)
    await wait()
  })

  test('keeps the buffer cap after lines with invalid UTF-8', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      // Each 0xFF decodes to U+FFFD, three octets once re-encoded.
      const invalid = new Uint8Array(1000).fill(0xff)
      await server.writeResponse(
        Uint8Array.from([...new TextEncoder().encode('220-'), ...invalid, 13, 10]),
      )
      await server.writeResponse('x'.repeat(5000))
      await server.close()
    })

    expect(await rejection(openSmtpSession(socket, baseOptions))).toBeInstanceOf(
      SmtpResponseBufferLimitError,
    )
    await wait()
  })

  test('reads a large multi-line response exceeding the buffer cap', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      await server.readLine()
      const lines =
        Array.from(
          { length: 8 },
          (_, index) => `250-X-EXTENSION ${'a'.repeat(600)} ${index}\r\n`,
        ).join('') + '250 OK\r\n'
      expect(new TextEncoder().encode(lines).byteLength).toBeGreaterThan(4096)
      await server.writeResponse(lines)
      await server.readLine()
      await server.writeResponse('221 bye\r\n')
    })

    const session = await openSmtpSession(socket, baseOptions)
    await session.close()
    await wait()
  })

  test('throws when clientName contains spaces', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
    })

    expect(
      await throwingRejection(openSmtpSession(socket, { ...baseOptions, clientName: 'bad name' })),
    ).toThrow('Invalid SMTP client name')
    await wait()
  })

  test('throws when STARTTLS is requested but not advertised', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      await server.readLine()
      await server.writeResponse('250 ok\r\n')
    })

    expect(
      await throwingRejection(
        openSmtpSession(socket, { ...baseOptions, secureTransport: 'starttls' }),
      ),
    ).toThrow('SMTP server does not advertise STARTTLS')
    await wait()
  })

  test('throws when AUTH LOGIN is required but not advertised', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      await server.readLine()
      await server.writeResponse('250 ok\r\n')
    })

    expect(
      await throwingRejection(
        openSmtpSession(socket, {
          ...baseOptions,
          auth: { password: 'pass', type: 'login', username: 'user' },
        }),
      ),
    ).toThrow('SMTP server does not advertise AUTH LOGIN')
    await wait()
  })

  test('throws when AUTH PLAIN is required but not advertised', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      await server.readLine()
      await server.writeResponse('250 ok\r\n')
    })

    expect(
      await throwingRejection(
        openSmtpSession(socket, {
          ...baseOptions,
          auth: { password: 'pass', username: 'user' },
        }),
      ),
    ).toThrow('SMTP server does not advertise AUTH PLAIN')
    await wait()
  })

  test('throws when AUTH XOAUTH2 is required but not advertised', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      await server.readLine()
      await server.writeResponse('250 ok\r\n')
    })

    expect(
      await throwingRejection(
        openSmtpSession(socket, {
          ...baseOptions,
          auth: { accessToken: 'token', type: 'xoauth2', username: 'user@example.com' },
        }),
      ),
    ).toThrow('SMTP server does not advertise AUTH XOAUTH2')
    await wait()
  })

  test('throws when mailFrom contains CR', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      await server.readLine()
      await server.writeResponse('250 ok\r\n')
      await server.readLine()
      await server.writeResponse('221 bye\r\n')
    })

    const session = await openSmtpSession(socket, baseOptions)
    expect(
      await throwingRejection(session.send({ ...sendOptions, mailFrom: 'bad\r@example.com' })),
    ).toThrow('Invalid SMTP envelope sender')
    await session.destroy()
    await wait()
  })

  test('throws when recipient contains >', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      await server.readLine()
      await server.writeResponse('250 ok\r\n')
      await server.readLine()
      await server.writeResponse('250 ok\r\n')
      await server.readLine()
      await server.writeResponse('221 bye\r\n')
    })

    const session = await openSmtpSession(socket, baseOptions)
    expect(
      await throwingRejection(
        session.send({ ...sendOptions, recipients: ['bad>recipient@example.com'] }),
      ),
    ).toThrow('Invalid SMTP recipient')
    await session.destroy()
    await wait()
  })

  test('throws when sending on a closed session', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      await server.readLine()
      await server.writeResponse('250 ok\r\n')
      await server.readLine()
      await server.writeResponse('221 bye\r\n')
    })

    const session = await openSmtpSession(socket, baseOptions)
    await session.close()
    expect(await throwingRejection(session.send(sendOptions))).toThrow('SMTP session is closed.')
    await wait()
  })

  test('close is idempotent', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      await server.readLine()
      await server.writeResponse('250 ok\r\n')
      await server.readLine()
      await server.writeResponse('221 bye\r\n')
    })

    const session = await openSmtpSession(socket, baseOptions)
    await session.close()
    await session.close()
    await wait()
  })

  test('destroy is idempotent', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      await server.readLine()
      await server.writeResponse('250 ok\r\n')
    })

    const session = await openSmtpSession(socket, baseOptions)
    await session.destroy()
    await session.destroy()
    await wait()
  })

  test('AUTH LOGIN flow works correctly', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250 AUTH LOGIN\r\n')
      expect(await server.readLine()).toBe('AUTH LOGIN')
      await server.writeResponse('334 VXNlcm5hbWU6\r\n')
      expect(await server.readLine()).toBe('dXNlcg==')
      await server.writeResponse('334 UGFzc3dvcmQ6\r\n')
      expect(await server.readLine()).toBe('cGFzcw==')
      await server.writeResponse('235 authenticated\r\n')
      await server.readLine()
      await server.writeResponse('221 bye\r\n')
    })

    const session = await openSmtpSession(socket, {
      ...baseOptions,
      auth: { password: 'pass', type: 'login', username: 'user' },
    })
    await session.close()
    await wait()
  })

  test('AUTH PLAIN flow works correctly', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250 AUTH PLAIN\r\n')
      expect(await server.readLine()).toBe('AUTH PLAIN AHVzZXIAcGFzcw==')
      await server.writeResponse('235 authenticated\r\n')
      await server.readLine()
      await server.writeResponse('221 bye\r\n')
    })

    const session = await openSmtpSession(socket, {
      ...baseOptions,
      auth: { password: 'pass', username: 'user' },
    })
    await session.close()
    await wait()
  })

  test('AUTH XOAUTH2 flow works correctly with static token', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250 AUTH XOAUTH2 PLAIN\r\n')
      expect(await server.readLine()).toBe(
        'AUTH XOAUTH2 dXNlcj11c2VyQGV4YW1wbGUuY29tAWF1dGg9QmVhcmVyIHRva2VuMTIzAQE=',
      )
      await server.writeResponse('235 authenticated\r\n')
      await server.readLine()
      await server.writeResponse('221 bye\r\n')
    })

    const session = await openSmtpSession(socket, {
      ...baseOptions,
      auth: { accessToken: 'token123', type: 'xoauth2', username: 'user@example.com' },
    })
    await session.close()
    await wait()
  })

  test('AUTH XOAUTH2 flow works correctly with async token function', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250 AUTH XOAUTH2 PLAIN\r\n')
      expect(await server.readLine()).toBe(
        'AUTH XOAUTH2 dXNlcj11c2VyQGV4YW1wbGUuY29tAWF1dGg9QmVhcmVyIHRva2VuMTIzAQE=',
      )
      await server.writeResponse('235 authenticated\r\n')
      await server.readLine()
      await server.writeResponse('221 bye\r\n')
    })

    const session = await openSmtpSession(socket, {
      ...baseOptions,
      auth: {
        accessToken: async () => 'token123',
        type: 'xoauth2',
        username: 'user@example.com',
      },
    })
    await session.close()
    await wait()
  })

  test('AUTH XOAUTH2 handles 334 challenge and reports AUTH XOAUTH2 command on failure', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250 AUTH XOAUTH2\r\n')
      expect(await server.readLine()).toBe(
        'AUTH XOAUTH2 dXNlcj11c2VyQGV4YW1wbGUuY29tAWF1dGg9QmVhcmVyIHRva2VuAQE=',
      )
      await server.writeResponse('334 eyJzdGF0dXMiOiI0MDEifQ==\r\n')
      expect(await server.readLine()).toBe('')
      await server.writeResponse('535 5.7.8 Authentication credentials invalid\r\n')
    })

    expect(
      await throwingRejection(
        openSmtpSession(socket, {
          ...baseOptions,
          auth: { accessToken: 'token', type: 'xoauth2', username: 'user@example.com' },
        }),
      ),
    ).toThrow(
      'Unexpected SMTP response to AUTH XOAUTH2: 535 5.7.8 Authentication credentials invalid',
    )
    await wait()
  })

  test('handles multi-line EHLO response', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      await server.readLine()
      await server.writeResponse(
        '250-smtp.example.com\r\n250-SIZE 10240000\r\n250-AUTH=PLAIN LOGIN\r\n250 STARTTLS\r\n',
      )
      await server.readLine()
      await server.writeResponse('221 bye\r\n')
    })

    const session = await openSmtpSession(socket, baseOptions)
    await session.close()
    await wait()
  })

  test('dot-stuffs lines starting with a period', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      await server.readLine()
      await server.writeResponse('250 ok\r\n')
      await server.readLine()
      await server.writeResponse('250 ok\r\n')
      await server.readLine()
      await server.writeResponse('250 ok\r\n')
      await server.readLine()
      await server.writeResponse('354 continue\r\n')
      const data = await server.readData()
      expect(data).toContain('..hidden')
      await server.writeResponse('250 ok\r\n')
      await server.readLine()
      await server.writeResponse('221 bye\r\n')
    })

    const session = await openSmtpSession(socket, baseOptions)
    await session.send({
      ...sendOptions,
      rawMessage: 'Subject: Test\r\n\r\n.hidden line',
    })
    await session.close()
    await wait()
  })

  test('sends RSET when no recipients are accepted', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      await server.readLine()
      await server.writeResponse('250 ok\r\n')
      await server.readLine()
      await server.writeResponse('250 ok\r\n')
      await server.readLine()
      await server.writeResponse('550 rejected\r\n')
      expect(await server.readLine()).toBe('RSET')
      await server.writeResponse('250 reset\r\n')
      await server.readLine()
      await server.writeResponse('221 bye\r\n')
    })

    const session = await openSmtpSession(socket, baseOptions)
    const result = await session.send({
      ...sendOptions,
      recipients: ['bad@example.com'],
    })
    expect(result.accepted).toEqual([])
    expect(result.rejected).toEqual(['bad@example.com'])
    expect(result.response).toBe('No SMTP recipients were accepted.')
    await session.close()
    await wait()
  })

  test('sends RSET and skips DATA when recipientRejectionPolicy is reject-all and at least one recipient is rejected', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      await server.readLine()
      await server.writeResponse('250 ok\r\n')
      await server.readLine()
      await server.writeResponse('250 ok\r\n')
      expect(await server.readLine()).toBe('RCPT TO:<ok@example.com>')
      await server.writeResponse('250 accepted\r\n')
      expect(await server.readLine()).toBe('RCPT TO:<bad@example.com>')
      await server.writeResponse('550 rejected\r\n')
      expect(await server.readLine()).toBe('RSET')
      await server.writeResponse('250 reset\r\n')
      await server.readLine()
      await server.writeResponse('221 bye\r\n')
    })

    const session = await openSmtpSession(socket, baseOptions)
    const result = await session.send({
      ...sendOptions,
      recipients: ['ok@example.com', 'bad@example.com'],
      recipientRejectionPolicy: 'reject-all',
    })
    expect(result.response).toBe('SMTP rejected 1 recipient(s): bad@example.com')
    expect(result.accepted).toEqual(['ok@example.com'])
    expect(result.rejected).toEqual(['bad@example.com'])
    expect(result.permanent).toBe(true)
    expect(result.code).toBe(550)
    await session.close()
    await wait()
  })

  test('sends MAIL FROM with SMTPUTF8 when server advertises SMTPUTF8 and address has non-ASCII characters', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250-localhost\r\n250 SMTPUTF8\r\n')
      expect(await server.readLine()).toBe('MAIL FROM:<送信者@example.com> SMTPUTF8')
      await server.writeResponse('250 ok\r\n')
      expect(await server.readLine()).toBe('RCPT TO:<recipient@example.com>')
      await server.writeResponse('250 ok\r\n')
      expect(await server.readLine()).toBe('DATA')
      await server.writeResponse('354 continue\r\n')
      await server.readData()
      await server.writeResponse('250 ok\r\n')
      expect(await server.readLine()).toBe('QUIT')
      await server.writeResponse('221 bye\r\n')
    })

    const session = await openSmtpSession(socket, baseOptions)
    const result = await session.send({
      ...sendOptions,
      mailFrom: '送信者@example.com',
    })
    expect(result.accepted).toEqual(['recipient@example.com'])
    await session.close()
    await wait()
  })

  test('sends SMTPUTF8 when only a header address has non-ASCII characters', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      await server.readLine()
      await server.writeResponse('250-localhost\r\n250 SMTPUTF8\r\n')
      expect(await server.readLine()).toBe('MAIL FROM:<sender@example.com> SMTPUTF8')
      await server.writeResponse('250 ok\r\n')
      await server.readLine()
      await server.writeResponse('250 ok\r\n')
      await server.readLine()
      await server.writeResponse('354 continue\r\n')
      await server.readData()
      await server.writeResponse('250 ok\r\n')
      await server.readLine()
      await server.writeResponse('221 bye\r\n')
    })

    const session = await openSmtpSession(socket, baseOptions)
    await session.send({
      ...sendOptions,
      mailFrom: 'sender@example.com',
      rawMessage: `To: 受信者@example.com${CRLF}Subject: Hi${CRLF}${CRLF}本文${CRLF}`,
    })
    await session.close()
    await wait()
  })

  test('keeps MAIL FROM plain when only the body has non-ASCII characters', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      await server.readLine()
      await server.writeResponse('250-localhost\r\n250 SMTPUTF8\r\n')
      expect(await server.readLine()).toBe('MAIL FROM:<sender@example.com>')
      await server.writeResponse('250 ok\r\n')
      await server.readLine()
      await server.writeResponse('250 ok\r\n')
      await server.readLine()
      await server.writeResponse('354 continue\r\n')
      await server.readData()
      await server.writeResponse('250 ok\r\n')
      await server.readLine()
      await server.writeResponse('221 bye\r\n')
    })

    const session = await openSmtpSession(socket, baseOptions)
    await session.send({
      ...sendOptions,
      mailFrom: 'sender@example.com',
      rawMessage: `To: r@example.com${CRLF}Subject: Hi${CRLF}${CRLF}本文${CRLF}`,
    })
    await session.close()
    await wait()
  })

  test('throws when address has non-ASCII characters and server does not advertise SMTPUTF8', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250 localhost\r\n')
      expect(await server.readLine()).toBe('QUIT')
      await server.writeResponse('221 bye\r\n')
    })

    const session = await openSmtpSession(socket, baseOptions)
    expect(
      await throwingRejection(
        session.send({
          ...sendOptions,
          mailFrom: '送信者@example.com',
        }),
      ),
    ).toThrow('SMTP server does not advertise SMTPUTF8 for internationalized email addresses.')
    await session.close()
    await wait()
  })

  test('STARTTLS upgrade re-issues EHLO', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250-smtp.example.com\r\n250 STARTTLS\r\n')
      expect(await server.readLine()).toBe('STARTTLS')
      await server.writeResponse('220 Ready to start TLS\r\n')
      expect(await server.readLine()).toBe('EHLO localhost')
      await server.writeResponse('250 smtp.example.com\r\n')
      await server.readLine()
      await server.writeResponse('221 bye\r\n')
    })

    const tlsSocket: SmtpSocket = {
      ...socket,
      startTls() {
        return {
          ...socket,
          opened: Promise.resolve(),
        }
      },
    }

    const session = await openSmtpSession(tlsSocket, {
      ...baseOptions,
      secureTransport: 'starttls',
    })
    await session.close()
    await wait()
  })

  test('times out a STARTTLS handshake that never completes', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      await server.readLine()
      await server.writeResponse('250-smtp.example.com\r\n250 STARTTLS\r\n')
      await server.readLine()
      await server.writeResponse('220 Ready to start TLS\r\n')
    })

    const tlsSocket: SmtpSocket = {
      ...socket,
      startTls() {
        return { ...socket, opened: new Promise<void>(() => {}) }
      },
    }

    expect(
      await throwingRejection(
        openSmtpSession(tlsSocket, {
          ...baseOptions,
          responseTimeout: 20,
          secureTransport: 'starttls',
        }),
      ),
    ).toThrow('SMTP STARTTLS handshake timed out after 20ms.')
    await wait()
  })

  test('closes a TLS socket whose handshake finishes after the timeout', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      await server.readLine()
      await server.writeResponse('250-smtp.example.com\r\n250 STARTTLS\r\n')
      await server.readLine()
      await server.writeResponse('220 Ready to start TLS\r\n')
    })
    let lateClosed = false
    const tlsSocket: SmtpSocket = {
      ...socket,
      startTls() {
        return {
          ...socket,
          opened: new Promise<void>((resolve) => {
            setTimeout(resolve, 40)
          }),
          close: async () => {
            lateClosed = true
          },
        }
      },
    }

    expect(
      await throwingRejection(
        openSmtpSession(tlsSocket, {
          ...baseOptions,
          responseTimeout: 20,
          secureTransport: 'starttls',
        }),
      ),
    ).toThrow('SMTP STARTTLS handshake timed out after 20ms.')
    await new Promise((resolve) => {
      setTimeout(resolve, 60)
    })
    expect(lateClosed).toBe(true)
    await wait()
  })

  test('uses AUTH LOGIN when no type is given and the server offers LOGIN but not PLAIN', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      await server.readLine()
      await server.writeResponse('250-smtp.example.com\r\n250 AUTH LOGIN XOAUTH2\r\n')
      expect(await server.readLine()).toBe('AUTH LOGIN')
      await server.writeResponse('334 VXNlcm5hbWU6\r\n')
      expect(await server.readLine()).toBe(btoa('alice'))
      await server.writeResponse('334 UGFzc3dvcmQ6\r\n')
      expect(await server.readLine()).toBe(btoa('S3cr3t!'))
      await server.writeResponse('235 ok\r\n')
      await server.readLine()
      await server.writeResponse('221 bye\r\n')
    })

    const session = await openSmtpSession(socket, {
      ...baseOptions,
      auth: { username: 'alice', password: 'S3cr3t!' },
    })
    await session.close()
    await wait()
  })

  test('throws when STARTTLS is not supported by connector', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      await server.readLine()
      await server.writeResponse('250-smtp.example.com\r\n250 STARTTLS\r\n')
      await server.readLine()
      await server.writeResponse('220 ready\r\n')
    })

    expect(
      await throwingRejection(
        openSmtpSession(socket, { ...baseOptions, secureTransport: 'starttls' }),
      ),
    ).toThrow('SMTP connector does not support STARTTLS')
    await wait()
  })

  test('redacts base64 AUTH data in error messages', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      await server.readLine()
      await server.writeResponse('250 AUTH LOGIN\r\n')
      await server.readLine()
      await server.writeResponse('334 VXNlcm5hbWU6\r\n')
      await server.readLine()
      await server.writeResponse('535 auth failed\r\n')
    })

    expect(
      await throwingRejection(
        openSmtpSession(socket, {
          ...baseOptions,
          auth: { password: 'pass', type: 'login', username: 'user' },
        }),
      ),
    ).toThrow('[REDACTED AUTH DATA]')
    await wait()
  })

  test('keeps AUTH PLAIN credentials out of the error command property', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      await server.readLine()
      await server.writeResponse('250 AUTH PLAIN\r\n')
      await server.readLine()
      await server.writeResponse('535 auth failed\r\n')
    })

    const error = await rejection(
      openSmtpSession(socket, {
        ...baseOptions,
        auth: { password: 'S3cr3t!', type: 'plain', username: 'alice' },
      }),
    )
    expect(error).toBeInstanceOf(SmtpCommandError)
    expect(JSON.stringify(error)).not.toContain(btoa('\u0000alice\u0000S3cr3t!'))
    expect(error).toMatchObject({ command: 'AUTH [REDACTED]' })
    await wait()
  })
})

describe('runSmtpSession', () => {
  test('completes a full send session', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      await server.readLine()
      await server.writeResponse('250 ok\r\n')
      await server.readLine()
      await server.writeResponse('250 ok\r\n')
      await server.readLine()
      await server.writeResponse('250 ok\r\n')
      await server.readLine()
      await server.writeResponse('354 continue\r\n')
      await server.readData()
      await server.writeResponse('250 queued\r\n')
      await server.readLine()
      await server.writeResponse('221 bye\r\n')
    })

    const result = await runSmtpSession(socket, { ...baseOptions, ...sendOptions })
    expect(result.accepted).toEqual(['recipient@example.com'])
    expect(result.rejected).toEqual([])
    expect(result.response).toBe('250 queued')
    await wait()
  })

  test('accepts a final reply line without text', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220\r\n')
      await server.readLine()
      await server.writeResponse('250\r\n')
      await server.readLine()
      await server.writeResponse('250\r\n')
      await server.readLine()
      await server.writeResponse('250\r\n')
      await server.readLine()
      await server.writeResponse('354\r\n')
      await server.readData()
      await server.writeResponse('250\r\n')
      await server.readLine()
      await server.writeResponse('221\r\n')
    })

    const result = await runSmtpSession(socket, { ...baseOptions, ...sendOptions })
    expect(result.accepted).toEqual(['recipient@example.com'])
    expect(result.response).toBe('250')
    await wait()
  })

  test('destroys session and rethrows on send error', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('220 ready\r\n')
      await server.readLine()
      await server.writeResponse('250 ok\r\n')
      await server.readLine()
      await server.writeResponse('250 ok\r\n')
      await server.readLine()
      await server.writeResponse('250 ok\r\n')
      await server.readLine()
      await server.writeResponse('354 continue\r\n')
      await server.readData()
      await server.writeResponse('451 temporary failure\r\n')
    })

    expect(
      await throwingRejection(runSmtpSession(socket, { ...baseOptions, ...sendOptions })),
    ).toThrow('Unexpected SMTP response to DATA: 451 temporary failure')
    await wait()
  })

  test('destroys session when openSmtpSession fails', async () => {
    const { socket, wait } = createMockSocket(async (server) => {
      await server.writeResponse('554 not available\r\n')
    })

    expect(
      await throwingRejection(runSmtpSession(socket, { ...baseOptions, ...sendOptions })),
    ).toThrow('Unexpected SMTP greeting')
    await wait()
  })
})

const RCPT_REPLY_CODES = [250, 450, 451, 452, 550, 551, 553] as const

const rcptReplySequences = (recipientCount: number): number[][] => {
  let sequences: number[][] = [[]]
  for (let length = 0; length < recipientCount; length += 1) {
    sequences = sequences.flatMap((sequence) => RCPT_REPLY_CODES.map((code) => [...sequence, code]))
  }
  return sequences.filter((sequence) => sequence.length > 0)
}

const rejectionCodes = (codes: readonly number[]): number[] => codes.filter((code) => code !== 250)

const sendRcptSequence = async (
  codes: readonly number[],
  recipientRejectionPolicy?: 'reject-all',
): Promise<SmtpSendResult> => {
  const recipients = codes.map((_, index) => `r${index}@example.com`)
  const { socket, wait } = createMockSocket(async (server) => {
    await server.writeResponse('220 ready\r\n')
    await server.readLine()
    await server.writeResponse('250 ok\r\n')
    await server.readLine()
    await server.writeResponse('250 ok\r\n')
    for (const code of codes) {
      await server.readLine()
      await server.writeResponse(`${code} reply\r\n`)
    }
    if (codes.some((code) => code !== 250)) {
      await server.readLine()
      await server.writeResponse('250 reset\r\n')
    } else {
      await server.readLine()
      await server.writeResponse('354 continue\r\n')
      await server.readData()
      await server.writeResponse('250 queued\r\n')
    }
    await server.readLine()
    await server.writeResponse('221 bye\r\n')
  })

  const session = await openSmtpSession(socket, baseOptions)
  try {
    return await session.send({
      ...sendOptions,
      recipients,
      ...(recipientRejectionPolicy !== undefined ? { recipientRejectionPolicy } : {}),
    })
  } finally {
    await session.close()
    await wait()
  }
}

describe('RCPT permanence', () => {
  test('reports 450 then 550 as transient with the 4xx code', async () => {
    const result = await sendRcptSequence([450, 550])

    expect(result.permanent).toBe(false)
    expect(result.code).toBe(450)
  })

  test('classifies every 1–3 recipient reply sequence', async () => {
    const sequences = [1, 2, 3].flatMap((count) => rcptReplySequences(count))
    expect(sequences).toHaveLength(7 + 49 + 343)

    for (const codes of sequences) {
      const rejections = rejectionCodes(codes)
      const permanent =
        rejections.length > 0 && rejections.every((code) => code >= 500 && code < 600)
      const result = await sendRcptSequence(codes, 'reject-all')
      const label = codes.join(',')

      expect(result.permanent === true, label).toBe(permanent)
      expect(result.accepted, label).toEqual(
        codes.flatMap((code, index) => (code === 250 ? [`r${index}@example.com`] : [])),
      )
      expect(result.rejected, label).toEqual(
        codes.flatMap((code, index) => (code === 250 ? [] : [`r${index}@example.com`])),
      )
      if (rejections.some((code) => code < 500) && rejections.some((code) => code >= 500)) {
        expect(result.permanent, label).toBe(false)
      }
      if (rejections.length === 0) {
        expect(result.code, label).toBeUndefined()
        continue
      }
      const reported = permanent
        ? rejections.find((code) => code >= 500 && code < 600)
        : rejections.find((code) => code >= 400 && code < 500)
      expect(result.code, label).toBe(reported)
    }
  })
})
