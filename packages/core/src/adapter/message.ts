import type { EmailUnsubscribeOptions } from '../email'
import {
  encodeAttachmentContentBase64,
  type ResolvedEmailAttachment,
  resolveEmailAttachments,
  resolveEmailAttachmentsSync,
} from './attachment'
import type { EmailAddress, EmailAttachmentLimits, EmailHeaders, EmailMessage } from './index'
import { CRLF, EmailValidationError, bytesToBase64, normalizeLineEndings } from './utils'

const BASE64_CHUNK_SIZE = 76
const MAX_HEADER_LINE_OCTETS = 998
const MAX_ENCODED_WORD_LINE_OCTETS = 76
const ENCODED_WORD_MAX_OCTETS = 75
const ENCODED_WORD_PREFIX = '=?UTF-8?B?'
const ENCODED_WORD_SUFFIX = '?='
const MAX_ENCODED_WORD_PAYLOAD_BYTES =
  Math.floor(
    (ENCODED_WORD_MAX_OCTETS - ENCODED_WORD_PREFIX.length - ENCODED_WORD_SUFFIX.length) / 4,
  ) * 3
const EMAIL_ADDRESS_PATTERN = /^[^\s@<>]+@[^\s@<>]+$/
const textEncoder = new TextEncoder()
const HEADER_NAME_PATTERN = /^[A-Za-z0-9-]+$/
const PROTECTED_CUSTOM_HEADERS = new Set(
  [
    'Bcc',
    'Cc',
    'Content-Transfer-Encoding',
    'Content-Type',
    'Date',
    'DKIM-Signature',
    'From',
    'Message-ID',
    'MIME-Version',
    'Reply-To',
    'Sender',
    'Subject',
    'To',
  ].map((name) => name.toLowerCase()),
)
const PROTECTED_ATTACHMENT_HEADERS = new Set(
  [
    'Content-Disposition',
    'Content-ID',
    'Content-Transfer-Encoding',
    'Content-Type',
    'MIME-Version',
  ].map((name) => name.toLowerCase()),
)

const hasUnsafeHeaderValue = (value: string): boolean => /[\r\n]/.test(value)

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127) {
      return true
    }
  }
  return false
}

const ensureSafeHeaderValue = (value: string, fieldName: string): string => {
  if (hasUnsafeHeaderValue(value)) {
    throw new EmailValidationError(`${fieldName} must not contain line breaks.`)
  }
  if (hasControlCharacter(value)) {
    throw new EmailValidationError(`${fieldName} must not contain control characters.`)
  }

  return value
}

const wrapBase64 = (value: string): string => {
  const lines: string[] = []
  for (let index = 0; index < value.length; index += BASE64_CHUNK_SIZE) {
    lines.push(value.slice(index, index + BASE64_CHUNK_SIZE))
  }
  return lines.join(CRLF)
}

const encodeBase64Text = (value: string): string =>
  wrapBase64(bytesToBase64(new TextEncoder().encode(normalizeLineEndings(value))))

// RFC 2047 encoded-word (charset ? encoding ? text). An ASCII value containing one would be
// decoded by the recipient's client, so it must be encoded too to arrive unchanged.
const ENCODED_WORD_SHAPE = /=\?[^?\s]+\?[BbQq]\?[^?\s]*\?=/

const requiresEncodedWord = (value: string): boolean =>
  /[^\x20-\x7e]/.test(value) || ENCODED_WORD_SHAPE.test(value)

const encodeHeaderValue = (value: string, fieldName: string): string => {
  const safeValue = ensureSafeHeaderValue(value, fieldName)
  if (!requiresEncodedWord(safeValue)) {
    return safeValue
  }

  const chunks: string[] = []
  let chunk = ''
  let chunkBytes = 0

  for (const character of safeValue) {
    const characterBytes = textEncoder.encode(character).byteLength
    if (chunk !== '' && chunkBytes + characterBytes > MAX_ENCODED_WORD_PAYLOAD_BYTES) {
      chunks.push(chunk)
      chunk = ''
      chunkBytes = 0
    }

    chunk += character
    chunkBytes += characterBytes
  }

  if (chunk !== '') {
    chunks.push(chunk)
  }

  return chunks
    .map(
      (chunkValue) =>
        `${ENCODED_WORD_PREFIX}${bytesToBase64(textEncoder.encode(chunkValue))}${ENCODED_WORD_SUFFIX}`,
    )
    .join(' ')
}

const quoteDisplayName = (value: string): string => `"${value.replace(/["\\]/g, '\\$&')}"`

const quoteHeaderParameter = (value: string): string =>
  `"${ensureSafeHeaderValue(value, 'header parameter').replace(/["\\]/g, '\\$&')}"`

/**
 * Normalizes an email address domain using IDNA Punycode conversion.
 * If the domain contains non-ASCII characters, it is converted to ASCII (`xn--...`).
 *
 * @param address - Raw email address string.
 * @returns Email address with normalized ASCII domain part.
 *
 * @example
 * ```ts
 * normalizeAddressDomain('user@日本.jp') // 'user@xn--wgv71a.jp'
 * ```
 */
function hasNonAscii(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) > 127) {
      return true
    }
  }
  return false
}

export const normalizeAddressDomain = (address: string): string => {
  const atIndex = address.lastIndexOf('@')
  if (atIndex <= 0) {
    return address
  }

  const local = address.slice(0, atIndex)
  const domain = address.slice(atIndex + 1)
  // % is included because a URL hostname percent-decodes: %2E adds a label and %2C inserts a comma.
  if (!hasNonAscii(domain) || /[/\\?#:%]/.test(domain)) {
    return address
  }

  try {
    const asciiDomain = new URL(`http://${domain}`).hostname
    return `${local}@${asciiDomain}`
  } catch {
    return address
  }
}

/**
 * Parses a single email address, extracting the email address and optional display name.
 * Prevents multiple addresses or comma injections.
 *
 * @param input - Email address string or object.
 * @returns Object with parsed address and optional display name.
 * @throws If the address is invalid, contains line breaks, or contains unquoted commas.
 *
 * @example
 * ```ts
 * parseSingleEmailAddress('Ada Lovelace <ada@example.com>')
 * // { address: 'ada@example.com', name: 'Ada Lovelace' }
 * ```
 */
export const parseSingleEmailAddress = (
  input: EmailAddress,
): { address: string; name?: string } => {
  if (typeof input !== 'string') {
    if (typeof input !== 'object' || input === null || typeof input.address !== 'string') {
      throw new EmailValidationError(`Invalid email address: ${JSON.stringify(input)}`)
    }
    const safeAddress = ensureSafeHeaderValue(input.address.trim(), 'email address')
    if (safeAddress.includes(',')) {
      throw new EmailValidationError(
        `Email address must contain a single address, got comma in: ${safeAddress}`,
      )
    }
    if (!EMAIL_ADDRESS_PATTERN.test(safeAddress)) {
      throw new EmailValidationError(`Invalid email address: ${safeAddress}`)
    }
    return {
      address: safeAddress,
      ...(input.name !== undefined && input.name !== ''
        ? { name: ensureSafeHeaderValue(input.name, 'display name') }
        : {}),
    }
  }

  const trimmed = ensureSafeHeaderValue(input.trim(), 'email address')
  if (EMAIL_ADDRESS_PATTERN.test(trimmed)) {
    if (trimmed.includes(',')) {
      throw new EmailValidationError(`Email address string must hold a single address: ${trimmed}`)
    }
    return { address: trimmed }
  }

  if (trimmed.endsWith('>')) {
    const lastAngle = trimmed.lastIndexOf('<')
    if (lastAngle >= 0) {
      const addr = trimmed.slice(lastAngle + 1, -1).trim()
      if (addr !== '' && !addr.includes(',') && EMAIL_ADDRESS_PATTERN.test(addr)) {
        const namePart = trimmed.slice(0, lastAngle).trim()
        if (namePart === '') {
          return { address: addr }
        }

        if (namePart.startsWith('"') && namePart.endsWith('"') && namePart.length >= 2) {
          const inner = namePart.slice(1, -1)
          let escaped = false
          let rawName = ''
          let validQuotes = true
          for (const char of inner) {
            if (escaped) {
              rawName += char
              escaped = false
            } else if (char === '\\') {
              escaped = true
            } else if (char === '"') {
              validQuotes = false
              break
            } else {
              rawName += char
            }
          }

          if (validQuotes && !escaped) {
            const trimmedName = rawName.trim()
            return {
              address: addr,
              ...(trimmedName !== '' ? { name: trimmedName } : {}),
            }
          }
        } else if (
          !namePart.includes('"') &&
          !namePart.includes(',') &&
          !namePart.includes('<') &&
          !namePart.includes('>')
        ) {
          return {
            address: addr,
            name: namePart,
          }
        }
      }
    }
  }

  throw new EmailValidationError(`Invalid email address: ${trimmed}`)
}

export const addressToPath = (address: EmailAddress): string => {
  const parsed = parseSingleEmailAddress(address)
  return normalizeAddressDomain(parsed.address)
}

/**
 * Like `addressToPath`, but keeps an unparseable address as written so receipts and
 * telemetry can still name it. Returns `''` when no address text exists.
 */
export const addressToPathOrRaw = (address: EmailAddress): string => {
  try {
    return addressToPath(address)
  } catch {
    if (typeof address === 'string') return address
    return typeof address === 'object' && address !== null && typeof address.address === 'string'
      ? address.address
      : ''
  }
}

export const toAddressList = (
  addresses: EmailAddress | EmailAddress[] | undefined,
): EmailAddress[] => {
  if (addresses === undefined) {
    return []
  }

  return Array.isArray(addresses) ? addresses : [addresses]
}

export type ResolvedEmailEnvelope = {
  mailFrom: string
  recipients: string[]
}

export const formatEmailAddress = (address: EmailAddress): string => {
  const parsed = parseSingleEmailAddress(address)
  const safeAddress = normalizeAddressDomain(parsed.address)

  if (parsed.name === undefined || parsed.name === '') {
    return safeAddress
  }

  const safeName = ensureSafeHeaderValue(parsed.name, 'display name')
  const displayName = requiresEncodedWord(safeName)
    ? encodeHeaderValue(safeName, 'display name')
    : quoteDisplayName(safeName)

  return `${displayName} <${safeAddress}>`
}

/**
 * Validates an email address without formatting it for output.
 *
 * @param address - Email address to validate.
 * @returns Nothing.
 * @throws If the address or display name is unsafe or invalid.
 */
export const assertValidEmailAddress = (address: EmailAddress): void => {
  void formatEmailAddress(address)
}

const formatAddressList = (addresses: EmailAddress | EmailAddress[], fieldName: string): string => {
  const addressList = toAddressList(addresses)
  if (addressList.length === 0) {
    throw new EmailValidationError(`${fieldName} must include at least one address.`)
  }

  return addressList.map(formatEmailAddress).join(', ')
}

const buildMessageId = (domain: string): string => {
  const randomId =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}.${Math.random().toString(36).slice(2)}`
  return `<${randomId}@${domain}>`
}

const buildBoundary = (): string =>
  `hono-email-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

const getMessageIdDomain = (from: EmailAddress): string => {
  const address = addressToPath(from)
  return address.slice(address.lastIndexOf('@') + 1) || 'localhost'
}

/**
 * Derives a deterministic 128-bit hexadecimal identifier from an idempotency key.
 * Uses double 64-bit FNV-1a hashing for collision resistance in synchronous environments.
 *
 * @param idempotencyKey - Key to hash.
 * @returns 32-character hexadecimal token.
 * @throws If `idempotencyKey` contains line breaks.
 */
export const deriveDeterministicId = (idempotencyKey: string): string => {
  ensureSafeHeaderValue(idempotencyKey, 'idempotencyKey')
  const bytes = textEncoder.encode(idempotencyKey)
  let h1 = 0xcbf29ce484222325n
  let h2 = 0x84222325cbf29ce4n
  const prime = 0x100000001b3n
  for (const byte of bytes) {
    h1 ^= BigInt(byte)
    h1 = (h1 * prime) & 0xffffffffffffffffn
    h2 ^= BigInt(byte ^ 0x5c)
    h2 = (h2 * prime) & 0xffffffffffffffffn
  }
  return `${h1.toString(16).padStart(16, '0')}${h2.toString(16).padStart(16, '0')}`
}

/**
 * Resolves the RFC 5322 Message-ID for an email message.
 * - When `messageId` is explicitly provided, validates and returns it.
 * - When `idempotencyKey` is provided (and non-empty), derives a deterministic Message-ID.
 * - Otherwise generates a random Message-ID scoped to the sender domain.
 *
 * @param message - Email message.
 * @returns Angle-bracketed Message-ID string.
 * @throws If `messageId` or `idempotencyKey` contains line breaks.
 */
const normalizeMessageId = (messageId: string): string => {
  const trimmed = messageId.trim()
  const bare = trimmed.startsWith('<') && trimmed.endsWith('>') ? trimmed.slice(1, -1) : trimmed
  if (!/^[^\s<>@]+@[^\s<>@]+$/.test(bare)) {
    throw new EmailValidationError(
      `messageId must have the form <id@domain> (RFC 5322 msg-id): "${messageId}"`,
    )
  }
  return `<${bare}>`
}

export const resolveMessageId = (message: EmailMessage): string => {
  if (message.idempotencyKey !== undefined) {
    ensureSafeHeaderValue(message.idempotencyKey, 'idempotencyKey')
  }
  if (message.messageId !== undefined) {
    return normalizeMessageId(ensureSafeHeaderValue(message.messageId, 'messageId'))
  }
  const domain = getMessageIdDomain(message.from)
  if (message.idempotencyKey !== undefined && message.idempotencyKey !== '') {
    return `<idemp-${deriveDeterministicId(message.idempotencyKey)}@${domain}>`
  }
  return buildMessageId(domain)
}

const ENCODED_WORD_PATTERN = /=\?UTF-8\?B\?[A-Za-z0-9+/]*={0,2}\?=/

const containsEncodedWord = (value: string): boolean => ENCODED_WORD_PATTERN.test(value)

const isHeaderWhitespace = (character: string | undefined): boolean =>
  character === ' ' || character === '\t'

const findHeaderBreak = (prefix: string, value: string, maxLineOctets: number): number => {
  let breakIndex = -1
  let byteLength = textEncoder.encode(prefix).byteLength
  let index = 0
  let previousWhitespace = false

  for (const character of value) {
    const whitespace = isHeaderWhitespace(character)
    if (index > 0 && whitespace && !previousWhitespace && byteLength <= maxLineOctets) {
      breakIndex = index
    }

    byteLength += textEncoder.encode(character).byteLength
    previousWhitespace = whitespace
    index += character.length
  }

  return breakIndex
}

const appendFoldedHeaderSegment = (
  lines: string[],
  prefix: string,
  value: string,
  fieldName: string,
): void => {
  let currentPrefix = prefix
  let remaining = value
  let firstLine = true

  while (true) {
    const line = `${currentPrefix}${remaining}`
    const lineContainsEncodedWord = containsEncodedWord(line)
    const lineMaxOctets = lineContainsEncodedWord
      ? MAX_ENCODED_WORD_LINE_OCTETS
      : MAX_HEADER_LINE_OCTETS

    if (textEncoder.encode(line).byteLength <= lineMaxOctets) {
      lines.push(line)
      return
    }

    const emit = (breakIndex: number): boolean => {
      if (breakIndex < 0) {
        return false
      }

      lines.push(`${currentPrefix}${remaining.slice(0, breakIndex)}`)
      remaining = remaining.slice(breakIndex + 1)
      currentPrefix = ' '
      firstLine = false
      return true
    }

    const breakIndex = findHeaderBreak(currentPrefix, remaining, MAX_HEADER_LINE_OCTETS)
    const lineAtBreakContainsEncodedWord =
      breakIndex >= 0 && containsEncodedWord(`${currentPrefix}${remaining.slice(0, breakIndex)}`)

    if (breakIndex >= 0 && !lineAtBreakContainsEncodedWord) {
      emit(breakIndex)
      continue
    }

    if (!lineContainsEncodedWord) {
      throw new EmailValidationError(
        `Header ${fieldName} cannot be folded below ${MAX_HEADER_LINE_OCTETS} octets.`,
      )
    }

    if (emit(findHeaderBreak(currentPrefix, remaining, MAX_ENCODED_WORD_LINE_OCTETS))) {
      continue
    }

    if (firstLine && textEncoder.encode(currentPrefix).byteLength <= MAX_HEADER_LINE_OCTETS) {
      lines.push(currentPrefix)
      currentPrefix = ' '
      firstLine = false
      continue
    }

    throw new EmailValidationError(
      `Header ${fieldName} cannot be folded below ${MAX_ENCODED_WORD_LINE_OCTETS} octets.`,
    )
  }
}

const appendHeader = (lines: string[], name: string, value: string): void => {
  appendFoldedHeaderSegment(lines, `${name}: `, value, name)
}

function containsControlOrNewline(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code < 32 || code === 127) {
      return true
    }
  }
  return false
}

/**
 * Merges header maps left to right. Header names are case-insensitive, so a later map replaces
 * an earlier entry even when the casing differs (the later spelling wins).
 *
 * @param headerMaps - Header maps in increasing order of precedence.
 * @returns Merged headers, or `undefined` when no map was provided.
 */
export const mergeEmailHeaders = (
  ...headerMaps: (EmailHeaders | undefined)[]
): EmailHeaders | undefined => {
  let merged: EmailHeaders | undefined
  for (const map of headerMaps) {
    if (map === undefined) {
      continue
    }
    merged ??= {}
    for (const [name, value] of Object.entries(map)) {
      const lowerName = name.toLowerCase()
      for (const existing of Object.keys(merged)) {
        if (existing.toLowerCase() === lowerName) {
          delete merged[existing]
        }
      }
      merged[name] = value
    }
  }
  return merged
}

/**
 * Formats RFC 8058 and RFC 2369 compliant List-Unsubscribe headers.
 *
 * Validates `url` and optional `email` to reject control characters, newlines (CRLF header injection),
 * and invalid formats.
 *
 * @param unsubscribe - Unsubscribe URL and optional mailto address.
 * @returns Headers containing `List-Unsubscribe` and `List-Unsubscribe-Post`.
 */
// List-Unsubscribe holds URLs, not text: a non-ASCII URL would be sent as an encoded-word,
// which mail clients cannot read, so one-click unsubscribe would stop working. Non-ASCII
// URLs are written in their ASCII form (punycode host, percent-encoded path and query).
const toAsciiUrl = (value: string): string => {
  if (!/[^\x20-\x7e]/.test(value)) return value
  try {
    return new URL(value).href
  } catch {
    throw new EmailValidationError(`[hono-email] unsubscribe URL is not a valid URL: "${value}"`)
  }
}

export const formatUnsubscribeHeaders = (
  unsubscribe: EmailUnsubscribeOptions,
): Record<string, string> => {
  if (typeof unsubscribe.url !== 'string' || unsubscribe.url.trim() === '') {
    throw new EmailValidationError('[hono-email] unsubscribe.url must be a non-empty string.')
  }
  if (
    containsControlOrNewline(unsubscribe.url) ||
    unsubscribe.url.includes('<') ||
    unsubscribe.url.includes('>')
  ) {
    throw new EmailValidationError(
      '[hono-email] unsubscribe.url must not contain control characters, newlines, or angle brackets (<, >).',
    )
  }
  if (!/^https?:\/\//i.test(unsubscribe.url)) {
    throw new EmailValidationError(
      `[hono-email] unsubscribe.url must use http:// or https:// protocol: "${unsubscribe.url}"`,
    )
  }

  if (unsubscribe.email !== undefined) {
    if (typeof unsubscribe.email !== 'string' || unsubscribe.email.trim() === '') {
      throw new EmailValidationError(
        '[hono-email] unsubscribe.email must be a non-empty string when provided.',
      )
    }
    if (
      containsControlOrNewline(unsubscribe.email) ||
      unsubscribe.email.includes('<') ||
      unsubscribe.email.includes('>')
    ) {
      throw new EmailValidationError(
        '[hono-email] unsubscribe.email must not contain control characters, newlines, or angle brackets (<, >).',
      )
    }
    if (!unsubscribe.email.includes('@')) {
      throw new EmailValidationError(
        `[hono-email] unsubscribe.email must be a valid email address: "${unsubscribe.email}"`,
      )
    }
  }

  const url = toAsciiUrl(unsubscribe.url.trim())
  const listUnsubscribe = unsubscribe.email
    ? `<${toAsciiUrl(`mailto:${normalizeAddressDomain(unsubscribe.email.trim())}`)}>, <${url}>`
    : `<${url}>`

  return {
    'List-Unsubscribe': listUnsubscribe,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  }
}

/**
 * Returns the headers an adapter sends: `List-Unsubscribe` headers built from
 * `message.unsubscribe`, overridden by `message.headers`.
 *
 * @param message - Message to read headers from.
 * @returns Headers to send, or `undefined` when there are none.
 * @throws If `message.unsubscribe` is invalid.
 */
export const resolveMessageHeaders = (
  message: Pick<EmailMessage, 'headers' | 'unsubscribe'>,
): EmailHeaders | undefined =>
  message.unsubscribe === undefined
    ? message.headers
    : mergeEmailHeaders(formatUnsubscribeHeaders(message.unsubscribe), message.headers)

export const validateEmailHeaders = (headers: EmailHeaders | undefined): void => {
  if (headers === undefined) {
    return
  }

  for (const [name, value] of Object.entries(headers)) {
    if (!HEADER_NAME_PATTERN.test(name)) {
      throw new EmailValidationError(`Invalid email header name: ${name}`)
    }

    if (PROTECTED_CUSTOM_HEADERS.has(name.toLowerCase())) {
      throw new EmailValidationError(
        `Email header ${name} is managed by hono-email and must not be set in custom headers.`,
      )
    }

    ensureSafeHeaderValue(value, name)
  }
}

const appendCustomHeaders = (lines: string[], headers: EmailHeaders | undefined): void => {
  validateEmailHeaders(headers)

  for (const [name, value] of Object.entries(headers ?? {})) {
    appendHeader(lines, name, encodeHeaderValue(value, name))
  }
}

const encodeRfc5987Value = (value: string): string =>
  encodeURIComponent(value).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  )

const FOLDED_TOKEN_OCTETS = MAX_HEADER_LINE_OCTETS - 1
// A continued section is followed by ";" before the next fold, so the token
// itself must leave room for that semicolon and the leading fold space.
const CONTINUED_TOKEN_OCTETS = MAX_HEADER_LINE_OCTETS - 2

const formatSingleParameter = (attribute: string, filename: string): string => {
  const safeFilename = ensureSafeHeaderValue(filename, 'attachment filename')
  if (!requiresEncodedWord(safeFilename)) {
    return `; ${attribute}=${quoteHeaderParameter(safeFilename)}`
  }
  return `; ${attribute}*=UTF-8''${encodeRfc5987Value(safeFilename)}`
}

const parameterFits = (headerPrefix: string, parameter: string): boolean => {
  const line = `${headerPrefix}${parameter}`
  if (textEncoder.encode(line).byteLength <= MAX_HEADER_LINE_OCTETS) {
    return true
  }

  let longest = 0
  for (const token of line.split(/[ \t]/u)) {
    const octets = textEncoder.encode(token).byteLength
    if (octets > longest) {
      longest = octets
    }
  }
  return longest <= FOLDED_TOKEN_OCTETS
}

const formatContinuedParameter = (attribute: string, filename: string): string => {
  const safeFilename = ensureSafeHeaderValue(filename, 'attachment filename')
  const atoms: string[] = []
  for (const character of safeFilename) {
    atoms.push(encodeRfc5987Value(character))
  }

  const parts: string[] = []
  let atomIndex = 0
  let section = 0

  while (atomIndex < atoms.length) {
    const charsetPrefix = section === 0 ? "UTF-8''" : ''
    const head = `${attribute}*${section}*=${charsetPrefix}`
    const budget = CONTINUED_TOKEN_OCTETS - head.length
    if (budget < 1) {
      throw new EmailValidationError(
        `Attachment ${attribute} cannot be folded below ${MAX_HEADER_LINE_OCTETS} octets.`,
      )
    }

    let take = 0
    let used = 0
    while (atomIndex + take < atoms.length) {
      const atom = atoms[atomIndex + take] ?? ''
      if (atom.length > budget || used + atom.length > budget) {
        break
      }
      used += atom.length
      take += 1
    }
    if (take === 0) {
      throw new EmailValidationError(
        `Attachment ${attribute} cannot be folded below ${MAX_HEADER_LINE_OCTETS} octets.`,
      )
    }

    let chunk = ''
    for (let offset = 0; offset < take; offset += 1) {
      chunk += atoms[atomIndex + offset] ?? ''
    }
    parts.push(`${head}${chunk}`)
    atomIndex += take
    section += 1
  }

  return `; ${parts.join('; ')}`
}

const formatParameter = (attribute: string, filename: string, headerPrefix: string): string => {
  const single = formatSingleParameter(attribute, filename)
  if (parameterFits(headerPrefix, single)) {
    return single
  }
  return formatContinuedParameter(attribute, filename)
}

const appendAttachmentHeaders = (lines: string[], attachment: ResolvedEmailAttachment): void => {
  const safeContentType = ensureSafeHeaderValue(attachment.contentType, 'attachment contentType')
  const safeDisposition = ensureSafeHeaderValue(
    attachment.contentDisposition,
    'attachment contentDisposition',
  )
  const contentTypeParameters =
    attachment.filename === undefined
      ? ''
      : formatParameter('name', attachment.filename, `Content-Type: ${safeContentType}`)
  appendHeader(lines, 'Content-Type', `${safeContentType}${contentTypeParameters}`)
  appendHeader(lines, 'Content-Transfer-Encoding', 'base64')

  const dispositionParameters =
    attachment.filename === undefined
      ? ''
      : formatParameter('filename', attachment.filename, `Content-Disposition: ${safeDisposition}`)
  appendHeader(lines, 'Content-Disposition', `${safeDisposition}${dispositionParameters}`)

  if (attachment.cid !== undefined) {
    appendHeader(lines, 'Content-ID', `<${ensureSafeHeaderValue(attachment.cid, 'contentId')}>`)
  }

  if (attachment.headers === undefined) {
    return
  }

  for (const [name, value] of Object.entries(attachment.headers)) {
    if (!HEADER_NAME_PATTERN.test(name)) {
      throw new EmailValidationError(`Invalid attachment header name: ${name}`)
    }

    if (PROTECTED_ATTACHMENT_HEADERS.has(name.toLowerCase())) {
      throw new EmailValidationError(
        `Attachment header ${name} is managed by hono-email and must not be set in attachment headers.`,
      )
    }

    appendHeader(lines, name, encodeHeaderValue(value, name))
  }
}

export const resolveEmailEnvelope = (message: EmailMessage): ResolvedEmailEnvelope => {
  const envelope = message.envelope
  const recipients = [
    ...toAddressList(envelope?.to ?? message.to),
    ...toAddressList(envelope?.cc ?? message.cc),
    ...toAddressList(envelope?.bcc ?? message.bcc),
  ]

  return {
    mailFrom: addressToPath(envelope?.from ?? message.from),
    recipients: [...new Set(recipients.map(addressToPath))],
  }
}

export type BuildRawEmailMessageOptions = EmailAttachmentLimits & {
  resolvedAttachments?: ResolvedEmailAttachment[]
}

const appendAlternativeParts = (lines: string[], boundary: string, message: EmailMessage): void => {
  lines.push(
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    encodeBase64Text(message.text),
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    encodeBase64Text(message.html),
    `--${boundary}--`,
  )
}

const appendAttachmentPart = (
  lines: string[],
  boundary: string,
  attachment: ResolvedEmailAttachment,
): void => {
  lines.push(`--${boundary}`)
  appendAttachmentHeaders(lines, attachment)
  lines.push('', wrapBase64(encodeAttachmentContentBase64(attachment.content)))
}

const buildRawEmailMessageWithAttachments = (
  message: EmailMessage,
  options: BuildRawEmailMessageOptions = {},
): { messageId: string; raw: string } => {
  const messageId = resolveMessageId(message)
  const alternativeBoundary = buildBoundary()
  const attachments =
    options.resolvedAttachments ?? resolveEmailAttachmentsSync(message.attachments, options)
  const inlineAttachments = attachments.filter(
    (attachment) => attachment.contentDisposition === 'inline' || attachment.cid !== undefined,
  )
  const inlineAttachmentSet = new Set(inlineAttachments)
  const regularAttachments = attachments.filter(
    (attachment) => !inlineAttachmentSet.has(attachment),
  )
  const headers: string[] = []

  appendHeader(headers, 'From', formatEmailAddress(message.from))
  // RFC 5322 empty group: keeps the message valid when only Cc, Bcc, or envelope recipients remain
  // (for example after suppression filtering). Messages with no recipients at all still fail.
  const hasVisibleTo = toAddressList(message.to).length > 0
  appendHeader(
    headers,
    'To',
    hasVisibleTo || resolveEmailEnvelope(message).recipients.length === 0
      ? formatAddressList(message.to, 'to')
      : 'undisclosed-recipients:;',
  )

  const cc = toAddressList(message.cc)
  if (cc.length > 0) {
    appendHeader(headers, 'Cc', cc.map(formatEmailAddress).join(', '))
  }

  const replyTo = toAddressList(message.replyTo)
  if (replyTo.length > 0) {
    appendHeader(headers, 'Reply-To', replyTo.map(formatEmailAddress).join(', '))
  }

  appendHeader(headers, 'Subject', encodeHeaderValue(message.subject, 'subject'))
  const date = message.date ?? new Date()
  if (Number.isNaN(date.getTime())) {
    throw new EmailValidationError('Email date must be a valid Date.')
  }
  appendHeader(headers, 'Date', date.toUTCString())
  appendHeader(headers, 'Message-ID', messageId)
  appendHeader(headers, 'MIME-Version', '1.0')
  appendCustomHeaders(headers, resolveMessageHeaders(message))

  const body: string[] = []
  if (attachments.length === 0) {
    appendHeader(
      headers,
      'Content-Type',
      `multipart/alternative; boundary="${alternativeBoundary}"`,
    )
    appendAlternativeParts(body, alternativeBoundary, message)
  } else if (regularAttachments.length === 0 && inlineAttachments.length > 0) {
    const relatedBoundary = buildBoundary()
    appendHeader(
      headers,
      'Content-Type',
      `multipart/related; type="multipart/alternative"; boundary="${relatedBoundary}"`,
    )
    body.push(`--${relatedBoundary}`)
    appendHeader(body, 'Content-Type', `multipart/alternative; boundary="${alternativeBoundary}"`)
    body.push('')
    appendAlternativeParts(body, alternativeBoundary, message)
    for (const attachment of inlineAttachments) {
      appendAttachmentPart(body, relatedBoundary, attachment)
    }
    body.push(`--${relatedBoundary}--`)
  } else {
    const mixedBoundary = buildBoundary()
    appendHeader(headers, 'Content-Type', `multipart/mixed; boundary="${mixedBoundary}"`)
    body.push(`--${mixedBoundary}`)

    if (inlineAttachments.length > 0) {
      const relatedBoundary = buildBoundary()
      appendHeader(
        body,
        'Content-Type',
        `multipart/related; type="multipart/alternative"; boundary="${relatedBoundary}"`,
      )
      body.push('', `--${relatedBoundary}`)
      appendHeader(body, 'Content-Type', `multipart/alternative; boundary="${alternativeBoundary}"`)
      body.push('')
      appendAlternativeParts(body, alternativeBoundary, message)
      for (const attachment of inlineAttachments) {
        appendAttachmentPart(body, relatedBoundary, attachment)
      }
      body.push(`--${relatedBoundary}--`)
    } else {
      appendHeader(body, 'Content-Type', `multipart/alternative; boundary="${alternativeBoundary}"`)
      body.push('')
      appendAlternativeParts(body, alternativeBoundary, message)
    }

    for (const attachment of regularAttachments) {
      appendAttachmentPart(body, mixedBoundary, attachment)
    }
    body.push(`--${mixedBoundary}--`)
  }
  body.push('')

  return {
    messageId,
    raw: [...headers, '', ...body].join(CRLF),
  }
}

export const buildRawEmailMessage = (
  message: EmailMessage,
  options: BuildRawEmailMessageOptions = {},
): { messageId: string; raw: string } => buildRawEmailMessageWithAttachments(message, options)

export const buildRawEmailMessageAsync = async (
  message: EmailMessage,
  options: EmailAttachmentLimits = {},
): Promise<{ messageId: string; raw: string }> =>
  buildRawEmailMessageWithAttachments(message, {
    ...options,
    resolvedAttachments: await resolveEmailAttachments(message.attachments, options),
  })
