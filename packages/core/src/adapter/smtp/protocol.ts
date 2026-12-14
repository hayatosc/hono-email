import { CRLF, EmailValidationError, normalizeLineEndings } from '../utils'
import { withTimeout } from './options'
import type {
  SmtpAuth,
  SmtpRecipientRejectionPolicy,
  SmtpSecureTransport,
  SmtpSocket,
} from './types'

export type SmtpCommandResponse = {
  code: number
  lines: string[]
}

export type SmtpRecipientRejection = {
  recipient: string
  code: number
  enhancedCode?: string
  response: string
}

export type SmtpRecipientResult = {
  accepted: string[]
  rejected: string[]
  rejections?: SmtpRecipientRejection[]
}

export type SmtpSessionOptions = {
  auth?: SmtpAuth
  clientName: string
  greetingTimeout?: number
  responseTimeout?: number
  secureTransport: SmtpSecureTransport
}

export type SmtpSendOptions = {
  mailFrom: string
  recipients: string[]
  rawMessage: string
  recipientRejectionPolicy?: SmtpRecipientRejectionPolicy
  /** Called just before the message body is written; from then on the server may accept it. */
  onBodyWrite?: () => void
}

export type SmtpSendResult = {
  accepted: string[]
  rejected: string[]
  response: string
  code?: number
  enhancedCode?: string
  permanent?: boolean
  // True when RSET ended the transaction before DATA. Recipients who got a 250
  // stay on `accepted`; none of them were sent the message.
  reset?: boolean
}

export type SmtpSession = {
  close(): Promise<void>
  destroy(): Promise<void>
  send(options: SmtpSendOptions): Promise<SmtpSendResult>
  /** False once the socket has closed, for example after a server idle timeout. */
  isOpen?(): boolean
}

const MAX_SMTP_RESPONSE_BUFFER_OCTETS = 4096

const hasNonAscii = (value: string): boolean => {
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) > 127) {
      return true
    }
  }
  return false
}

const responseText = (response: SmtpCommandResponse): string =>
  response.lines.length > 0 ? response.lines.join('\n') : `${response.code}`

const ENHANCED_CODE_PATTERN = /^([245]\.\d{1,3}\.\d{1,3})\b/

export class SmtpCommandError extends Error {
  readonly code: number
  readonly enhancedCode?: string
  readonly command: string
  readonly response: string
  readonly permanent: boolean

  constructor(command: string, response: SmtpCommandResponse, customMessage?: string) {
    const text = responseText(response)
    super(customMessage ?? `Unexpected SMTP response to ${command}: ${text}`)
    this.name = 'SmtpCommandError'
    this.code = response.code
    this.command = command
    this.response = text
    this.permanent = response.code >= 500 && response.code < 600

    const firstLineRest = response.lines[0]?.slice(4).trim() ?? ''
    const match = ENHANCED_CODE_PATTERN.exec(firstLineRest)
    if (match?.[1]) {
      this.enhancedCode = match[1]
    }
  }
}

/**
 * The DATA payload was written and the server never gave a final reply.
 * The message may already be queued, so a retry or a fallback can deliver it twice.
 */
export class SmtpUncertainDeliveryError extends Error {
  constructor(cause: unknown) {
    const detail = cause instanceof Error ? cause.message : 'the server sent no final reply'
    super(`SMTP delivery outcome is unknown after DATA was sent: ${detail}`, { cause })
    this.name = 'SmtpUncertainDeliveryError'
  }
}

export class SmtpResponseBufferLimitError extends Error {
  readonly maxOctets: number = MAX_SMTP_RESPONSE_BUFFER_OCTETS

  constructor() {
    super(
      `SMTP response buffer exceeded ${MAX_SMTP_RESPONSE_BUFFER_OCTETS} octets before a complete line was received.`,
    )
    this.name = 'SmtpResponseBufferLimitError'
  }
}

export class SmtpPreSendCommandError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SmtpPreSendCommandError'
  }
}

const encodeAsciiBase64 = (value: string): string => {
  const bytes = new TextEncoder().encode(value)
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  let output = ''

  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0
    const second = bytes[index + 1] ?? 0
    const third = bytes[index + 2] ?? 0
    const combined = (first << 16) | (second << 8) | third

    output += alphabet[(combined >> 18) & 0x3f]
    output += alphabet[(combined >> 12) & 0x3f]
    output += index + 1 < bytes.length ? alphabet[(combined >> 6) & 0x3f] : '='
    output += index + 2 < bytes.length ? alphabet[combined & 0x3f] : '='
  }

  return output
}

const isExpectedCode = (response: SmtpCommandResponse, expectedCodes: number[]): boolean =>
  expectedCodes.includes(response.code)

const validateSmtpPath = (path: string, label: string): void => {
  if (/[\r\n>]/.test(path)) {
    throw new EmailValidationError(`Invalid ${label}: must not contain CR, LF, or ">".`)
  }
}

const validateClientName = (name: string): void => {
  if (/[\r\n ]/.test(name)) {
    throw new EmailValidationError('Invalid SMTP client name: must not contain CR, LF, or spaces.')
  }
}

const dotStuffMessage = (rawMessage: string): string => {
  const normalized = normalizeLineEndings(rawMessage)
  return normalized
    .split(CRLF)
    .map((line) => (line.startsWith('.') ? `.${line}` : line))
    .join(CRLF)
}

class SmtpProtocolClient {
  #decoder = new TextDecoder()
  #encoder = new TextEncoder()
  #reader: ReadableStreamDefaultReader<Uint8Array>
  #responseTimeout: number | undefined
  #socket: SmtpSocket
  #writer: WritableStreamDefaultWriter<Uint8Array>
  #buffer = ''
  #bufferOctets = 0

  #socketClosed = false
  #idleRead: ReturnType<ReadableStreamDefaultReader<Uint8Array>['read']> | undefined
  #idle = false

  constructor(socket: SmtpSocket, responseTimeout: number | undefined) {
    this.#socket = socket
    this.#responseTimeout = responseTimeout
    this.#reader = socket.readable.getReader()
    this.#writer = socket.writable.getWriter()
    this.#watchClosed(socket)
  }

  get socketClosed(): boolean {
    return this.#socketClosed
  }

  #watchClosed(socket: SmtpSocket): void {
    const markClosed = () => {
      if (this.#socket === socket) this.#socketClosed = true
    }
    socket.closed?.then(markClosed, markClosed)
  }

  /**
   * Keeps one read pending between transactions. A server only writes unprompted when it
   * is shutting the connection down (421, then EOF), so any result marks the socket closed.
   * This also covers connectors whose socket has no `closed` promise, such as Deno's.
   */
  watchIdle(): void {
    if (this.#idleRead !== undefined || this.#socketClosed) return
    const read = this.#reader.read()
    this.#idleRead = read
    this.#idle = true
    const markClosed = () => {
      // A reply can arrive before readLine() takes over the read, so only input that
      // settles before the next command is written counts.
      if (this.#idle && this.#idleRead === read) this.#socketClosed = true
    }
    read.then(markClosed, markClosed)
  }

  async close(): Promise<void> {
    try {
      this.#reader.releaseLock()
      this.#writer.releaseLock()
    } catch (error) {
      // Older streams implementations refuse to release a reader with a pending read.
      console.debug('SMTP stream lock release failed:', error)
    }
    await this.#socket.close?.()
  }

  async startTls(): Promise<void> {
    if (this.#socket.startTls === undefined) {
      throw new EmailValidationError('SMTP connector does not support STARTTLS.')
    }

    this.#reader.releaseLock()
    this.#writer.releaseLock()
    const upgrade = Promise.resolve(this.#socket.startTls()).then(async (upgraded) => {
      await upgraded.opened
      return upgraded
    })
    try {
      this.#socket = await withTimeout(upgrade, this.#responseTimeout, 'SMTP STARTTLS handshake')
    } catch (error) {
      // A handshake that finishes after the timeout yields a socket nothing else will close.
      upgrade.then(
        async (late) => {
          await late.close?.()
        },
        () => undefined,
      )
      throw error
    }
    this.#reader = this.#socket.readable.getReader()
    this.#writer = this.#socket.writable.getWriter()
    this.#watchClosed(this.#socket)
    this.#buffer = ''
    this.#bufferOctets = 0
  }

  async readResponse(timeout = this.#responseTimeout): Promise<SmtpCommandResponse> {
    return withTimeout(this.#readResponse(), timeout, 'SMTP response')
  }

  async #readResponse(): Promise<SmtpCommandResponse> {
    const lines: string[] = []

    while (true) {
      const line = await this.readLine()
      lines.push(line)

      // RFC 5321 4.2: the text after the final reply code is optional.
      if (/^\d{3}(?: |$)/.test(line)) {
        return {
          code: Number.parseInt(line.slice(0, 3), 10),
          lines,
        }
      }

      if (!/^\d{3}-/.test(line)) {
        throw new Error(`Invalid SMTP response: ${line}`)
      }
    }
  }

  async sendRaw(value: string): Promise<void> {
    this.#idle = false
    await withTimeout(
      this.#writer.write(this.#encoder.encode(value)),
      this.#responseTimeout,
      'SMTP write',
    )
  }

  private describeCommandForError(command: string): string {
    if (/^AUTH\s+/i.test(command)) {
      return 'AUTH [REDACTED]'
    }

    if (/^[A-Za-z0-9+/]+={0,2}$/.test(command)) {
      return '[REDACTED AUTH DATA]'
    }

    return command
  }

  async command(command: string, expectedCodes: number[]): Promise<SmtpCommandResponse> {
    await this.sendRaw(`${command}${CRLF}`)
    const response = await this.readResponse()
    if (!isExpectedCode(response, expectedCodes)) {
      throw new SmtpCommandError(this.describeCommandForError(command), response)
    }

    return response
  }

  async tryCommand(command: string): Promise<SmtpCommandResponse> {
    await this.sendRaw(`${command}${CRLF}`)
    return this.readResponse()
  }

  private async readLine(): Promise<string> {
    while (true) {
      const lineEnd = this.#buffer.indexOf(CRLF)
      if (lineEnd >= 0) {
        const line = this.#buffer.slice(0, lineEnd)
        this.#buffer = this.#buffer.slice(lineEnd + CRLF.length)
        this.#bufferOctets -= this.#encoder.encode(line).byteLength + CRLF.length
        return line
      }

      if (this.#bufferOctets > MAX_SMTP_RESPONSE_BUFFER_OCTETS) {
        throw new SmtpResponseBufferLimitError()
      }

      const pending = this.#idleRead
      this.#idleRead = undefined
      const chunk = await (pending ?? this.#reader.read())
      if (chunk.done) {
        throw new Error('SMTP connection closed before a complete response was received.')
      }

      const text = this.#decoder.decode(chunk.value, { stream: true })
      this.#buffer += text
      // Count the decoded text, as removal does: invalid bytes become U+FFFD (3 octets),
      // so counting received bytes here would let the counter drift below the real size.
      this.#bufferOctets += this.#encoder.encode(text).byteLength
    }
  }
}

const authenticate = async (client: SmtpProtocolClient, auth: SmtpAuth): Promise<void> => {
  if (auth.type === 'xoauth2') {
    const token =
      typeof auth.accessToken === 'function' ? await auth.accessToken() : auth.accessToken
    const sasl = `user=${auth.username}\x01auth=Bearer ${token}\x01\x01`
    await client.sendRaw(`AUTH XOAUTH2 ${encodeAsciiBase64(sasl)}${CRLF}`)
    let response = await client.readResponse()

    if (response.code === 334) {
      await client.sendRaw(CRLF)
      response = await client.readResponse()
    }

    if (response.code !== 235) {
      throw new SmtpCommandError('AUTH XOAUTH2', response)
    }
    return
  }

  if (auth.type === 'login') {
    await client.command('AUTH LOGIN', [334])
    await client.command(encodeAsciiBase64(auth.username), [334])
    await client.command(encodeAsciiBase64(auth.password), [235])
    return
  }

  const payload = `\u0000${auth.username}\u0000${auth.password}`
  await client.command(`AUTH PLAIN ${encodeAsciiBase64(payload)}`, [235])
}

type SmtpCapabilities = {
  authMechanisms: Set<string>
  extensions: Set<string>
}

const parseEhloCapabilities = (response: SmtpCommandResponse): SmtpCapabilities => {
  const extensions = new Set<string>()
  const authMechanisms = new Set<string>()

  for (const line of response.lines) {
    const content = line.slice(4).trim()
    const [rawKeyword, ...rest] = content.split(/\s+/u)
    if (rawKeyword === undefined || rawKeyword === '') {
      continue
    }

    const [keyword, authValue] = rawKeyword.split('=', 2)
    const normalizedKeyword = keyword?.toUpperCase()
    if (normalizedKeyword === undefined) {
      continue
    }

    extensions.add(normalizedKeyword)

    if (normalizedKeyword === 'AUTH') {
      const mechanisms = authValue === undefined ? rest : [authValue, ...rest]
      for (const mechanism of mechanisms) {
        if (mechanism !== '') {
          authMechanisms.add(mechanism.toUpperCase())
        }
      }
    }
  }

  return { authMechanisms, extensions }
}

// Without an explicit type, use LOGIN when the server offers it but not PLAIN (for example
// Microsoft 365); both send the same credentials over the same connection.
const resolveDefaultAuth = (capabilities: SmtpCapabilities, auth: SmtpAuth): SmtpAuth =>
  auth.type === undefined &&
  !capabilities.authMechanisms.has('PLAIN') &&
  capabilities.authMechanisms.has('LOGIN')
    ? { type: 'login', username: auth.username, password: auth.password }
    : auth

const assertAuthCapability = (capabilities: SmtpCapabilities, auth: SmtpAuth): void => {
  const mechanism = auth.type === 'xoauth2' ? 'XOAUTH2' : auth.type === 'login' ? 'LOGIN' : 'PLAIN'
  if (!capabilities.authMechanisms.has(mechanism)) {
    throw new Error(`SMTP server does not advertise AUTH ${mechanism}.`)
  }
}

const sendRecipients = async (
  client: SmtpProtocolClient,
  recipients: string[],
): Promise<SmtpRecipientResult> => {
  const accepted: string[] = []
  const rejected: string[] = []
  const rejections: SmtpRecipientRejection[] = []

  for (const recipient of recipients) {
    validateSmtpPath(recipient, 'SMTP recipient')
    const response = await client.tryCommand(`RCPT TO:<${recipient}>`)
    if (isExpectedCode(response, [250, 251])) {
      accepted.push(recipient)
    } else {
      rejected.push(recipient)
      const text = responseText(response)
      const firstLineRest = response.lines[0]?.slice(4).trim() ?? ''
      const match = ENHANCED_CODE_PATTERN.exec(firstLineRest)
      const enhancedCode = match?.[1]
      rejections.push({
        recipient,
        code: response.code,
        response: text,
        ...(enhancedCode !== undefined ? { enhancedCode } : {}),
      })
    }
  }

  return { accepted, rejected, rejections }
}

class ReusableSmtpSession implements SmtpSession {
  #client: SmtpProtocolClient
  #capabilities: SmtpCapabilities | undefined
  #closed = false

  constructor(client: SmtpProtocolClient, capabilities?: SmtpCapabilities) {
    this.#client = client
    this.#capabilities = capabilities
    client.watchIdle()
  }

  async close(): Promise<void> {
    if (this.#closed) {
      return
    }

    this.#closed = true

    try {
      await this.#client.tryCommand('QUIT')
    } catch (error) {
      console.debug('SMTP QUIT command failed:', error)
    } finally {
      await this.#client.close()
    }
  }

  async destroy(): Promise<void> {
    if (this.#closed) {
      return
    }

    this.#closed = true
    await this.#client.close()
  }

  isOpen(): boolean {
    return !this.#closed && !this.#client.socketClosed
  }

  async send(options: SmtpSendOptions): Promise<SmtpSendResult> {
    if (this.#closed) {
      throw new Error('SMTP session is closed.')
    }

    try {
      return await this.#send(options)
    } finally {
      if (!this.#closed) this.#client.watchIdle()
    }
  }

  async #send(options: SmtpSendOptions): Promise<SmtpSendResult> {
    const hasNonAsciiSender = hasNonAscii(options.mailFrom)
    const hasNonAsciiRecipients = options.recipients.some(hasNonAscii)
    const requiresSmtpUtf8 = hasNonAsciiSender || hasNonAsciiRecipients

    if (requiresSmtpUtf8 && !this.#capabilities?.extensions.has('SMTPUTF8')) {
      throw new SmtpPreSendCommandError(
        'SMTP server does not advertise SMTPUTF8 for internationalized email addresses.',
      )
    }

    try {
      validateSmtpPath(options.mailFrom, 'SMTP envelope sender')
    } catch (error) {
      if (error instanceof Error) {
        throw new SmtpPreSendCommandError(error.message)
      }
      throw error
    }

    // Header addresses such as an internationalized To also need SMTPUTF8 (RFC 6531). They
    // only add the parameter when offered; a server without it got such messages before.
    const headerEnd = options.rawMessage.search(/\r?\n\r?\n/)
    const headersNeedSmtpUtf8 =
      this.#capabilities?.extensions.has('SMTPUTF8') === true &&
      hasNonAscii(headerEnd >= 0 ? options.rawMessage.slice(0, headerEnd) : options.rawMessage)
    const mailFromParam = requiresSmtpUtf8 || headersNeedSmtpUtf8 ? ' SMTPUTF8' : ''
    await this.#client.command(`MAIL FROM:<${options.mailFrom}>${mailFromParam}`, [250])

    const recipients = await sendRecipients(this.#client, options.recipients)
    const shouldReset =
      recipients.accepted.length === 0 ||
      (options.recipientRejectionPolicy === 'reject-all' && recipients.rejected.length > 0)

    if (shouldReset) {
      await this.#client.command('RSET', [250])
      const rejections = recipients.rejections ?? []
      const allPermanent =
        rejections.length > 0 && rejections.every((r) => r.code >= 500 && r.code < 600)
      const primaryRejection = allPermanent
        ? (rejections.find((r) => r.code >= 500 && r.code < 600) ?? rejections[0])
        : (rejections.find((r) => r.code >= 400 && r.code < 500) ?? rejections[0])
      return {
        accepted: recipients.accepted,
        rejected: recipients.rejected,
        response:
          recipients.accepted.length === 0
            ? 'No SMTP recipients were accepted.'
            : `SMTP rejected ${recipients.rejected.length} recipient(s): ${recipients.rejected.join(', ')}`,
        permanent: allPermanent,
        reset: true,
        ...(primaryRejection?.code !== undefined ? { code: primaryRejection.code } : {}),
        ...(primaryRejection?.enhancedCode !== undefined
          ? { enhancedCode: primaryRejection.enhancedCode }
          : {}),
      }
    }

    await this.#client.command('DATA', [354])
    const rawMessage = dotStuffMessage(options.rawMessage)
    const dataTerminator = rawMessage.endsWith(CRLF) ? `.${CRLF}` : `${CRLF}.${CRLF}`
    let dataResponse: SmtpCommandResponse
    try {
      options.onBodyWrite?.()
      await this.#client.sendRaw(`${rawMessage}${dataTerminator}`)
      dataResponse = await this.#client.readResponse()
    } catch (error) {
      if (error instanceof SmtpCommandError) {
        throw error
      }
      throw new SmtpUncertainDeliveryError(error)
    }
    if (!isExpectedCode(dataResponse, [250])) {
      throw new SmtpCommandError('DATA', dataResponse)
    }

    return {
      accepted: recipients.accepted,
      rejected: recipients.rejected,
      response: responseText(dataResponse),
    }
  }
}

export const openSmtpSession = async (
  socket: SmtpSocket,
  options: SmtpSessionOptions,
): Promise<SmtpSession> => {
  const client = new SmtpProtocolClient(socket, options.responseTimeout)

  try {
    const greeting = await client.readResponse(options.greetingTimeout)
    if (!isExpectedCode(greeting, [220])) {
      throw new SmtpCommandError(
        'GREETING',
        greeting,
        `Unexpected SMTP greeting: ${responseText(greeting)}`,
      )
    }

    validateClientName(options.clientName)
    let capabilities = parseEhloCapabilities(
      await client.command(`EHLO ${options.clientName}`, [250]),
    )

    if (options.secureTransport === 'starttls') {
      if (!capabilities.extensions.has('STARTTLS')) {
        throw new Error('SMTP server does not advertise STARTTLS.')
      }
      await client.command('STARTTLS', [220])
      await client.startTls()
      capabilities = parseEhloCapabilities(
        await client.command(`EHLO ${options.clientName}`, [250]),
      )
    }

    if (options.auth !== undefined) {
      const auth = resolveDefaultAuth(capabilities, options.auth)
      assertAuthCapability(capabilities, auth)
      await authenticate(client, auth)
    }

    return new ReusableSmtpSession(client, capabilities)
  } catch (error) {
    await client.close().catch(() => {})
    throw error
  }
}

export const runSmtpSession = async (
  socket: SmtpSocket,
  options: SmtpSessionOptions & SmtpSendOptions,
): Promise<SmtpSendResult> => {
  const session = await openSmtpSession(socket, options)

  try {
    return await session.send(options)
  } catch (error) {
    await session.destroy().catch(() => {})
    throw error
  } finally {
    await session.close()
  }
}
