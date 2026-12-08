import { describe, expect, test } from 'bun:test'

import { FallbackAdapter } from '.'
import { SmtpTransport, type EmailAdapter, type SmtpConnector, type SmtpSocket } from '../smtp'

const CRLF = '\r\n'
const CODES = [250, 450, 550] as const
const POLICIES = ['deliver-accepted', 'reject-all'] as const

type Policy = (typeof POLICIES)[number]

const recipientsFor = (codes: readonly number[]): string[] =>
  codes.map((_, index) => `r${index}@example.com`)

const resetsBeforeData = (codes: readonly number[], policy: Policy): boolean => {
  const accepted = codes.some((code) => code === 250)
  const rejected = codes.some((code) => code !== 250)
  return !accepted || (policy === 'reject-all' && rejected)
}

const fallbackMaySend = (codes: readonly number[], policy: Policy): boolean => {
  if (!resetsBeforeData(codes, policy)) {
    return false
  }
  const rejections = codes.filter((code) => code !== 250)
  return rejections.some((code) => code < 500)
}

const createConnector = (
  codes: readonly number[],
  policy: Policy,
): { connector: SmtpConnector; wait: () => Promise<void> } => {
  let task: Promise<void> = Promise.resolve()

  const connector: SmtpConnector = {
    connect() {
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

      const write = (value: string): Promise<void> => writer.write(encoder.encode(value))

      task = (async () => {
        await write('220 ready\r\n')
        await readLine()
        await write('250 ok\r\n')
        await readLine()
        await write('250 ok\r\n')
        for (const code of codes) {
          await readLine()
          await write(`${code} reply\r\n`)
        }
        if (resetsBeforeData(codes, policy)) {
          await readLine()
          await write('250 reset\r\n')
        } else {
          await readLine()
          await write('354 continue\r\n')
          let ended = false
          while (!ended) {
            ended = (await readLine()) === '.'
          }
          await write('250 queued\r\n')
        }
        await readLine()
        await write('221 bye\r\n')
      })().finally(() => {
        writer.close().catch(() => {})
      })

      const socket: SmtpSocket = {
        readable: serverToClient.readable,
        writable: clientToServer.writable,
        opened: Promise.resolve(),
        close: async () => {
          await reader.cancel().catch(() => {})
          await writer.close().catch(() => {})
        },
      }
      return socket
    },
  }

  return { connector, wait: () => task }
}

const sendPair = async (
  codes: readonly number[],
  policy: Policy,
): Promise<{
  backupSends: number
  successful: boolean
  accepted: string[]
  rejected: string[]
}> => {
  const { connector, wait } = createConnector(codes, policy)
  const smtp = new SmtpTransport({
    connector,
    hostname: 'smtp.example.com',
    port: 25,
    recipientRejectionPolicy: policy,
    secure: false,
  })
  let backupSends = 0
  const backup: EmailAdapter = {
    async send() {
      backupSends += 1
      return {
        successful: true,
        accepted: recipientsFor(codes),
        messageId: 'backup',
        rejected: [],
        response: 'backup',
      }
    },
  }

  const receipt = await FallbackAdapter([smtp, backup]).send({
    from: 'sender@example.com',
    html: '<p>Matrix</p>',
    subject: 'Matrix',
    text: 'Matrix',
    to: recipientsFor(codes),
  })
  await smtp.close()
  await wait()

  return {
    backupSends,
    successful: receipt.successful,
    accepted: receipt.accepted,
    rejected: receipt.rejected,
  }
}

describe('FallbackAdapter and SMTP recipient replies', () => {
  test('calls the next adapter only when no recipient can already have been accepted', async () => {
    const pairs = CODES.flatMap((first) => CODES.map((second) => [first, second] as const))
    expect(pairs).toHaveLength(9)

    for (const policy of POLICIES) {
      for (const codes of pairs) {
        const label = `${policy} ${codes.join(',')}`
        const result = await sendPair(codes, policy)
        const maySend = fallbackMaySend(codes, policy)

        expect(result.backupSends, label).toBe(maySend ? 1 : 0)
        if (maySend) {
          expect(result.successful, label).toBe(true)
          continue
        }

        if (resetsBeforeData(codes, policy)) {
          expect(result.successful, label).toBe(false)
          expect(result.accepted, label).toEqual(
            recipientsFor(codes).filter((_, index) => codes[index] === 250),
          )
          expect(result.rejected, label).toEqual(
            recipientsFor(codes).filter((_, index) => codes[index] !== 250),
          )
          expect(new Set([...result.accepted, ...result.rejected]).size, label).toBe(codes.length)
          continue
        }

        expect(result.successful, label).toBe(true)
        expect(result.accepted, label).toEqual(
          recipientsFor(codes).filter((_, index) => codes[index] === 250),
        )
        expect(result.rejected, label).toEqual(
          recipientsFor(codes).filter((_, index) => codes[index] !== 250),
        )
      }
    }
  })
})
