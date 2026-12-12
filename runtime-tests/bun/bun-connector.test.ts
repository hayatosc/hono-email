import { describe, expect, test } from 'bun:test'

import BunConnector from '../../packages/core/src/adapter/platform/bun/smtp'
import { SmtpTransport } from '../../packages/core/src/adapter/smtp'
import { runSmtpSession } from '../../packages/core/src/adapter/smtp/protocol'

const CRLF = '\r\n'

const handleSmtpChunk = (
  socket: { write(value: string): unknown },
  state: { buffer: string; dataLines: string[]; readingData: boolean },
  chunk: Uint8Array,
): void => {
  state.buffer += new TextDecoder().decode(chunk)

  while (true) {
    const lineEnd = state.buffer.indexOf(CRLF)
    if (lineEnd < 0) {
      return
    }

    const line = state.buffer.slice(0, lineEnd)
    state.buffer = state.buffer.slice(lineEnd + CRLF.length)

    if (state.readingData) {
      if (line === '.') {
        state.readingData = false
        socket.write('250 bun queued\r\n')
        continue
      }

      state.dataLines.push(line)
      continue
    }

    if (line.startsWith('EHLO ')) {
      socket.write('250 bun.example\r\n')
      continue
    }

    if (line.startsWith('MAIL FROM:') || line.startsWith('RCPT TO:')) {
      socket.write('250 OK\r\n')
      continue
    }

    if (line === 'DATA') {
      state.readingData = true
      socket.write('354 Continue\r\n')
      continue
    }

    if (line === 'QUIT') {
      socket.write('221 Bye\r\n')
    }
  }
}

describe('bunSmtpConnector runtime smoke', () => {
  test('sends a message through SmtpTransport over a Bun TCP socket', async () => {
    const state = {
      buffer: '',
      dataLines: [] as string[],
      readingData: false,
    }
    const server = Bun.listen({
      hostname: '127.0.0.1',
      port: 0,
      socket: {
        open(socket) {
          socket.write('220 bun ready\r\n')
        },
        data(socket, data) {
          handleSmtpChunk(socket, state, data)
        },
      },
    })

    try {
      const transport = new SmtpTransport({
        connector: BunConnector,
        hostname: '127.0.0.1',
        port: server.port,
        secure: false,
      })
      const receipt = await transport.send({
        from: 'sender@example.com',
        html: '<p>Hello Bun</p>',
        subject: 'Bun runtime',
        text: 'Hello Bun',
        to: 'recipient@example.com',
      })

      expect(receipt.successful).toBe(true)
      if (receipt.successful) {
        expect(receipt.accepted).toEqual(['recipient@example.com'])
        expect(receipt.response).toBe('250 bun queued')
      }
      expect(state.dataLines.join(CRLF)).toContain('Subject: Bun runtime')
    } finally {
      server.stop(true)
    }
  })

  test('writes every byte of a chunk larger than the socket buffer', async () => {
    const size = 16 * 1024 * 1024
    let received = 0
    const allReceived = Promise.withResolvers<void>()
    const server = Bun.listen({
      hostname: '127.0.0.1',
      port: 0,
      socket: {
        data(_socket, data) {
          received += data.byteLength
          if (received >= size) {
            allReceived.resolve()
          }
        },
      },
    })

    try {
      const socket = await BunConnector.connect(
        { hostname: '127.0.0.1', port: server.port },
        { secureTransport: 'off' },
      )
      const writer = socket.writable.getWriter()
      await writer.write(new Uint8Array(size))
      await Promise.race([
        allReceived.promise,
        new Promise((_resolve, reject) => {
          setTimeout(() => reject(new Error(`received ${received} of ${size} bytes`)), 5000)
        }),
      ])
      expect(received).toBe(size)
      await socket.close?.()
    } finally {
      server.stop(true)
    }
  })

  test('rejects STARTTLS explicitly', async () => {
    try {
      await BunConnector.connect(
        { hostname: 'smtp.example.com', port: 587 },
        { secureTransport: 'starttls' },
      )
      throw new Error('Expected Bun connector STARTTLS to fail.')
    } catch (error) {
      if (!(error instanceof Error)) {
        throw error
      }

      expect(error.message).toContain('does not support STARTTLS')
    }
  })

  test('dot-stuffs SMTP DATA over a Bun TCP socket', async () => {
    const state = {
      buffer: '',
      dataLines: [] as string[],
      readingData: false,
    }
    const server = Bun.listen({
      hostname: '127.0.0.1',
      port: 0,
      socket: {
        open(socket) {
          socket.write('220 bun ready\r\n')
        },
        data(socket, data) {
          handleSmtpChunk(socket, state, data)
        },
      },
    })

    try {
      const socket = await BunConnector.connect(
        { hostname: '127.0.0.1', port: server.port },
        { secureTransport: 'off' },
      )
      const result = await runSmtpSession(socket, {
        clientName: 'localhost',
        mailFrom: 'sender@example.com',
        rawMessage: ['Subject: Bun dot stuffing', '', '.visible', '..already dotted'].join(CRLF),
        recipients: ['recipient@example.com'],
        secureTransport: 'off',
      })

      expect(result.accepted).toEqual(['recipient@example.com'])
      expect(result.response).toBe('250 bun queued')
      expect(state.dataLines).toContain('..visible')
      expect(state.dataLines).toContain('...already dotted')
    } finally {
      server.stop(true)
    }
  })
})
