import type { EmailDkimOptions } from '../index'
import {
  CRLF,
  EmailValidationError,
  base64ToBytes,
  bytesToBase64,
  normalizeLineEndings,
} from '../utils'

const DEFAULT_HEADER_FIELD_NAMES = [
  'From',
  'To',
  'Cc',
  'Reply-To',
  'Subject',
  'Date',
  'Message-ID',
  'MIME-Version',
  'Content-Type',
]
const DKIM_DOMAIN_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/
const DKIM_SELECTOR_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/
const HEADER_FIELD_NAME_PATTERN = /^[A-Za-z0-9-]+$/

type ParsedHeader = {
  name: string
  raw: string
}

const decodeDkimBase64 = (value: string): Uint8Array =>
  base64ToBytes(value, 'Invalid DKIM private key: PEM contains invalid base64 data.')

const encodeDerLength = (length: number): Uint8Array => {
  if (length < 0x80) {
    return Uint8Array.of(length)
  }

  const octets: number[] = []
  let value = length
  while (value > 0) {
    octets.unshift(value & 0xff)
    value >>= 8
  }

  return Uint8Array.of(0x80 | octets.length, ...octets)
}

const concatBytes = (...arrays: Uint8Array[]): Uint8Array => {
  const totalLength = arrays.reduce((sum, array) => sum + array.length, 0)
  const output = new Uint8Array(totalLength)
  let offset = 0

  for (const array of arrays) {
    output.set(array, offset)
    offset += array.length
  }

  return output
}

const encodeDerSequence = (...items: Uint8Array[]): Uint8Array => {
  const content = concatBytes(...items)
  return concatBytes(Uint8Array.of(0x30), encodeDerLength(content.length), content)
}

const encodeDerIntegerZero = (): Uint8Array => Uint8Array.of(0x02, 0x01, 0x00)

const encodeDerOctetString = (value: Uint8Array): Uint8Array =>
  concatBytes(Uint8Array.of(0x04), encodeDerLength(value.length), value)

const RSA_ENCRYPTION_ALGORITHM_IDENTIFIER = Uint8Array.of(
  0x30,
  0x0d,
  0x06,
  0x09,
  0x2a,
  0x86,
  0x48,
  0x86,
  0xf7,
  0x0d,
  0x01,
  0x01,
  0x01,
  0x05,
  0x00,
)

const wrapPkcs1InPkcs8 = (pkcs1: Uint8Array): Uint8Array =>
  encodeDerSequence(
    encodeDerIntegerZero(),
    RSA_ENCRYPTION_ALGORITHM_IDENTIFIER,
    encodeDerOctetString(pkcs1),
  )

const extractPemBlock = (value: string, label: string): string | undefined => {
  const beginMarker = `-----BEGIN ${label}-----`
  const endMarker = `-----END ${label}-----`
  const bodyStart = value.indexOf(beginMarker)
  if (bodyStart < 0) {
    return undefined
  }

  const contentStart = bodyStart + beginMarker.length
  const bodyEnd = value.indexOf(endMarker, contentStart)
  if (bodyEnd < 0) {
    return undefined
  }

  return value.slice(contentStart, bodyEnd)
}

const decodePemPrivateKey = (pem: string): Uint8Array => {
  const trimmed = pem.trim()

  const pkcs8 = extractPemBlock(trimmed, 'PRIVATE KEY')
  if (pkcs8 !== undefined) {
    return decodeDkimBase64(pkcs8)
  }

  const pkcs1 = extractPemBlock(trimmed, 'RSA PRIVATE KEY')
  if (pkcs1 !== undefined) {
    return wrapPkcs1InPkcs8(decodeDkimBase64(pkcs1))
  }

  throw new EmailValidationError(
    'Invalid DKIM private key: expected PKCS#8 PRIVATE KEY or PKCS#1 RSA PRIVATE KEY PEM.',
  )
}

const getSubtleCrypto = (): SubtleCrypto => {
  const subtle = globalThis.crypto?.subtle
  if (subtle === undefined) {
    throw new EmailValidationError('DKIM signing requires Web Crypto support.')
  }

  return subtle
}

const isEd25519Pkcs8 = (keyData: Uint8Array): boolean => {
  for (let i = 0; i <= keyData.length - 5; i++) {
    if (
      keyData[i] === 0x06 &&
      keyData[i + 1] === 0x03 &&
      keyData[i + 2] === 0x2b &&
      keyData[i + 3] === 0x65 &&
      keyData[i + 4] === 0x70
    ) {
      return true
    }
  }
  return false
}

type ResolvedDkimKey = {
  key: CryptoKey
  algorithm: 'rsa-sha256' | 'ed25519-sha256'
}

const importDkimKey = async (
  privateKey: string,
  configuredAlgorithm?: 'rsa-sha256' | 'ed25519-sha256',
): Promise<ResolvedDkimKey> => {
  try {
    const keyData = decodePemPrivateKey(privateKey)
    const isEdKey = isEd25519Pkcs8(keyData)

    if (configuredAlgorithm === 'ed25519-sha256' && !isEdKey) {
      throw new EmailValidationError(
        "Configured DKIM algorithm 'ed25519-sha256' does not match RSA private key.",
      )
    }

    if (configuredAlgorithm === 'rsa-sha256' && isEdKey) {
      throw new EmailValidationError(
        "Configured DKIM algorithm 'rsa-sha256' does not match Ed25519 private key.",
      )
    }

    const isEd25519 = isEdKey

    const keyBuffer = new Uint8Array(keyData.byteLength)
    keyBuffer.set(keyData)

    if (isEd25519) {
      const key = await getSubtleCrypto().importKey(
        'pkcs8',
        keyBuffer.buffer,
        { name: 'Ed25519' },
        false,
        ['sign'],
      )
      return { key, algorithm: 'ed25519-sha256' }
    }

    const key = await getSubtleCrypto().importKey(
      'pkcs8',
      keyBuffer.buffer,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign'],
    )
    return { key, algorithm: 'rsa-sha256' }
  } catch (error) {
    if (error instanceof EmailValidationError) {
      throw error
    }
    const detail = error instanceof Error && error.message !== '' ? ` ${error.message}` : ''
    throw new EmailValidationError(`Invalid DKIM private key.${detail}`, { cause: error })
  }
}

const splitMessage = (rawMessage: string): { body: string; headers: ParsedHeader[] } => {
  const normalized = normalizeLineEndings(rawMessage)
  const boundary = normalized.indexOf(`${CRLF}${CRLF}`)
  if (boundary < 0) {
    throw new EmailValidationError('Invalid email message: missing header/body separator.')
  }

  const headerBlock = normalized.slice(0, boundary)
  const body = normalized.slice(boundary + 4)
  const lines = headerBlock.split(CRLF)
  const headers: ParsedHeader[] = []
  let current = ''

  for (const line of lines) {
    if (/^[ \t]/.test(line) && current !== '') {
      current += `${CRLF}${line}`
      continue
    }

    if (current !== '') {
      const colonIndex = current.indexOf(':')
      if (colonIndex < 1) {
        throw new EmailValidationError(`Invalid email header: ${current}`)
      }
      headers.push({
        name: current.slice(0, colonIndex),
        raw: current,
      })
    }

    current = line
  }

  if (current !== '') {
    const colonIndex = current.indexOf(':')
    if (colonIndex < 1) {
      throw new EmailValidationError(`Invalid email header: ${current}`)
    }
    headers.push({
      name: current.slice(0, colonIndex),
      raw: current,
    })
  }

  return { body, headers }
}

const canonicalizeBodyRelaxed = (body: string): string => {
  const normalized = normalizeLineEndings(body)
  const lines = normalized
    .split(CRLF)
    .map((line) => line.replace(/[ \t]+/g, ' ').replace(/ $/u, ''))

  while (lines.length > 0 && lines.at(-1) === '') {
    lines.pop()
  }

  if (lines.length === 0) {
    // Relaxed canonicalization uses the null string; simple canonicalization retains CRLF.
    return ''
  }

  return `${lines.join(CRLF)}${CRLF}`
}

const canonicalizeHeaderRelaxed = (rawHeader: string): string => {
  const colonIndex = rawHeader.indexOf(':')
  if (colonIndex < 1) {
    throw new EmailValidationError(`Invalid email header: ${rawHeader}`)
  }

  const name = rawHeader.slice(0, colonIndex).trim().toLowerCase()
  const value = rawHeader
    .slice(colonIndex + 1)
    .replace(/\r\n[ \t]+/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim()

  return `${name}:${value}`
}

const normalizeHeaderFieldNames = (
  options: EmailDkimOptions,
  headers: ParsedHeader[],
): string[] => {
  const skipped = new Set((options.skipFields ?? []).map((field) => field.toLowerCase()))
  const configured = options.headerFieldNames ?? DEFAULT_HEADER_FIELD_NAMES
  const available = new Set(headers.map((header) => header.name.toLowerCase()))

  return configured.filter((fieldName) => {
    const normalized = fieldName.toLowerCase()
    return !skipped.has(normalized) && available.has(normalized)
  })
}

const validateDkimOptions = (options: EmailDkimOptions): void => {
  if (!DKIM_DOMAIN_PATTERN.test(options.domainName)) {
    throw new EmailValidationError(
      'Invalid DKIM domainName: expected a DNS domain without whitespace or separators.',
    )
  }

  if (!DKIM_SELECTOR_PATTERN.test(options.keySelector)) {
    throw new EmailValidationError(
      'Invalid DKIM keySelector: expected a selector without whitespace or separators.',
    )
  }

  const rawAlgorithm: unknown = options.algorithm
  if (
    rawAlgorithm !== undefined &&
    rawAlgorithm !== 'rsa-sha256' &&
    rawAlgorithm !== 'ed25519-sha256'
  ) {
    const displayAlgorithm =
      typeof rawAlgorithm === 'string' ? rawAlgorithm : JSON.stringify(rawAlgorithm)
    throw new EmailValidationError(
      `Invalid DKIM algorithm: ${displayAlgorithm}. Expected 'rsa-sha256' or 'ed25519-sha256'.`,
    )
  }

  for (const fieldName of [...(options.headerFieldNames ?? []), ...(options.skipFields ?? [])]) {
    if (!HEADER_FIELD_NAME_PATTERN.test(fieldName)) {
      throw new EmailValidationError(`Invalid DKIM header field name: ${fieldName}`)
    }
  }
}

const pickHeadersForSigning = (
  headers: ParsedHeader[],
  headerFieldNames: string[],
): ParsedHeader[] => {
  const usage = new Map<string, number>()

  return headerFieldNames.flatMap((fieldName) => {
    const normalized = fieldName.toLowerCase()
    const used = usage.get(normalized) ?? 0
    let seen = 0

    for (let index = headers.length - 1; index >= 0; index -= 1) {
      const header = headers[index]
      if (header?.name.toLowerCase() !== normalized) {
        continue
      }

      if (seen === used) {
        usage.set(normalized, used + 1)
        return [header]
      }

      seen += 1
    }

    return []
  })
}

const digestSha256 = async (value: string): Promise<string> => {
  const bytes = new TextEncoder().encode(value)
  const digest = await getSubtleCrypto().digest('SHA-256', bytes)
  return bytesToBase64(new Uint8Array(digest))
}

const FOLD_WIDTH = 76
const FOLD = `${CRLF}\t`

// Long keys and many signed fields push an unfolded header past the 998-octet line limit
// (RFC 5322 §2.1.1). The signature covers this folded text, so relaxed canonicalization of
// the header as received reproduces the signed bytes.
const foldDkimHeader = (tags: string[]): string => {
  // h= may fold after any ':'; other tags fold only between tags.
  const pieces = tags.flatMap((tag, index) => {
    const parts = tag.startsWith('h=') ? tag.split(/(?<=:)/) : [tag]
    if (index < tags.length - 1) parts[parts.length - 1] += ';'
    return parts.map((text, part) => ({ text, lead: part === 0 ? ' ' : '' }))
  })
  let header = 'DKIM-Signature:'
  let lineLength = header.length
  for (const { text, lead } of pieces) {
    if (lineLength + lead.length + text.length > FOLD_WIDTH) {
      header += `${FOLD}${text}`
      lineLength = 1 + text.length
    } else {
      header += `${lead}${text}`
      lineLength += lead.length + text.length
    }
  }
  return header
}

// FWS inside the b= value is removed with the value itself before verification (RFC 6376 §3.5).
const appendFoldedBase64 = (header: string, value: string): string => {
  const room = Math.max(0, FOLD_WIDTH - (header.length - header.lastIndexOf('\n') - 1))
  const rest = value.slice(room).match(/.{1,72}/g) ?? []
  return [header + value.slice(0, room), ...rest].join(FOLD)
}

export const applyDkimSignature = async (
  rawMessage: string,
  options: EmailDkimOptions,
): Promise<string> => {
  validateDkimOptions(options)
  const { body, headers } = splitMessage(rawMessage)
  const headerFieldNames = normalizeHeaderFieldNames(options, headers)
  if (headerFieldNames.length === 0) {
    throw new EmailValidationError('DKIM signing requires at least one signed header field.')
  }

  const { key, algorithm } = await importDkimKey(options.privateKey, options.algorithm)
  const selectedHeaders = pickHeadersForSigning(headers, headerFieldNames)
  const bodyHash = await digestSha256(canonicalizeBodyRelaxed(body))
  const timestamp = Math.floor(Date.now() / 1000)
  // h= keeps every configured instance: RFC 6376 §5.4.2 treats a missing one as empty, which
  // is what makes oversigning (listing From twice) reject a From header added later.
  const dkimHeader = foldDkimHeader([
    'v=1',
    `a=${algorithm}`,
    'c=relaxed/relaxed',
    `d=${options.domainName}`,
    `s=${options.keySelector}`,
    `t=${timestamp}`,
    `h=${headerFieldNames.join(':')}`,
    `bh=${bodyHash}`,
    'b=',
  ])

  const signingData = `${selectedHeaders
    .map((header) => `${canonicalizeHeaderRelaxed(header.raw)}${CRLF}`)
    .join('')}${canonicalizeHeaderRelaxed(dkimHeader)}`
  const signingBytes = new TextEncoder().encode(signingData)
  // RFC 8463 signs the SHA-256 hash of the header data with PureEdDSA; RSA hashes internally.
  const signature =
    algorithm === 'ed25519-sha256'
      ? await getSubtleCrypto().sign(
          { name: 'Ed25519' },
          key,
          await getSubtleCrypto().digest('SHA-256', signingBytes),
        )
      : await getSubtleCrypto().sign('RSASSA-PKCS1-v1_5', key, signingBytes)

  return `${appendFoldedBase64(dkimHeader, bytesToBase64(new Uint8Array(signature)))}${CRLF}${normalizeLineEndings(rawMessage)}`
}
