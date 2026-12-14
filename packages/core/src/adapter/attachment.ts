import type {
  EmailAdapter,
  EmailAttachment,
  EmailAttachmentDisposition,
  EmailAttachmentEncoding,
  EmailAttachmentLimits,
  EmailHeaders,
  EmailMessage,
  EmailSendOptions,
  SendEmailReceipt,
} from '../email'
import {
  EmailValidationError,
  base64ToBytes,
  bytesToBase64,
  isInvalidFetchHeaderValue,
} from './utils'

const DATA_URI_PATTERN = /^data:([^,]*?),(.*)$/is
const DEFAULT_CONTENT_TYPE = 'application/octet-stream'
const MIME_TYPES_BY_EXTENSION: Record<string, string> = {
  avif: 'image/avif',
  css: 'text/css',
  csv: 'text/csv',
  gif: 'image/gif',
  htm: 'text/html',
  html: 'text/html',
  ico: 'image/x-icon',
  ics: 'text/calendar',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  js: 'text/javascript',
  json: 'application/json',
  pdf: 'application/pdf',
  png: 'image/png',
  svg: 'image/svg+xml',
  txt: 'text/plain',
  webp: 'image/webp',
  xml: 'application/xml',
  zip: 'application/zip',
}

export type ResolvedEmailAttachment = {
  content: Uint8Array
  contentDisposition: EmailAttachmentDisposition
  contentType: string
  filename?: string
  cid?: string
  headers?: EmailHeaders
}

type AttachmentContentSource = {
  content: Uint8Array
  contentType?: string
}

const isReadableStream = (value: unknown): value is ReadableStream<Uint8Array> =>
  value instanceof ReadableStream

const decodeAttachmentBase64 = (value: string): Uint8Array =>
  base64ToBytes(value, 'Attachment content contains invalid base64 data.')

const hexToBytes = (value: string): Uint8Array => {
  const sanitized = value.replace(/\s+/g, '')
  if (sanitized.length % 2 !== 0 || /[^0-9a-f]/iu.test(sanitized)) {
    throw new EmailValidationError('Attachment content contains invalid hex data.')
  }

  const output = new Uint8Array(sanitized.length / 2)
  for (let index = 0; index < output.length; index += 1) {
    output[index] = Number.parseInt(sanitized.slice(index * 2, index * 2 + 2), 16)
  }
  return output
}

export const encodeAttachmentContentBase64 = (content: Uint8Array): string => bytesToBase64(content)

const decodeStringContent = (
  content: string,
  encoding: EmailAttachmentEncoding | undefined,
): Uint8Array => {
  if (encoding === 'base64') {
    return decodeAttachmentBase64(content)
  }

  if (encoding === 'hex') {
    return hexToBytes(content)
  }

  return new TextEncoder().encode(content)
}

const inferContentType = (filename: string | undefined): string | undefined => {
  if (filename === undefined) {
    return undefined
  }

  const dotIndex = filename.lastIndexOf('.')
  if (dotIndex < 0 || dotIndex === filename.length - 1) {
    return undefined
  }

  return MIME_TYPES_BY_EXTENSION[filename.slice(dotIndex + 1).toLowerCase()]
}

const filenameFromPath = (path: string): string | undefined => {
  const segments = (path.split(/[?#]/u, 1)[0] ?? '').split(/[\\/]/u)
  for (let index = segments.length - 1; index >= 0; index--) {
    const segment = segments[index]
    if (segment) return segment
  }
  return undefined
}

const attachmentLabel = (attachment: EmailAttachment): string => {
  const filename = attachment.filename ?? filenameFromPath(attachment.path ?? attachment.href ?? '')
  return `Email attachment${filename === undefined ? '' : ` ${filename}`}`
}

const getAttachmentSizeLimit = (limits: EmailAttachmentLimits | undefined): number | undefined => {
  const limit = limits?.maxAttachmentSize
  if (limit === undefined) {
    return undefined
  }

  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new EmailValidationError('maxAttachmentSize must be a positive integer.')
  }

  return limit
}

const assertAttachmentSizeBytes = (
  byteLength: number,
  attachment: EmailAttachment,
  limit: number | undefined,
): void => {
  if (limit !== undefined && byteLength > limit) {
    throw new EmailValidationError(`${attachmentLabel(attachment)} exceeds maxAttachmentSize.`)
  }
}

const parseDataUri = (value: string): AttachmentContentSource | undefined => {
  const match = DATA_URI_PATTERN.exec(value)
  if (match === null) {
    return undefined
  }

  const metadata = match[1] ?? ''
  const data = match[2] ?? ''
  const metadataParts = metadata.split(';').filter((part) => part !== '')
  const contentType = metadataParts.find((part) => !part.includes('=') && part !== 'base64')
  const isBase64 = metadataParts.some((part) => part.toLowerCase() === 'base64')
  // RFC 2397 percent-escapes are raw octets, so `%FF` is valid even though it is not UTF-8.
  const bytes = percentDecodeBytes(data)

  return {
    content: isBase64 ? decodeAttachmentBase64(new TextDecoder('latin1').decode(bytes)) : bytes,
    ...(contentType !== undefined ? { contentType } : {}),
  }
}

const percentDecodeBytes = (data: string): Uint8Array => {
  // A UTF-16 code unit encodes to at most 3 UTF-8 bytes, and `%XX` shrinks to 1.
  const bytes = new Uint8Array(data.length * 3)
  const encoder = new TextEncoder()
  let length = 0
  let literalStart = 0
  const flushLiteral = (end: number) => {
    length += encoder.encodeInto(data.slice(literalStart, end), bytes.subarray(length)).written
  }
  for (let index = data.indexOf('%'); index !== -1; index = data.indexOf('%', literalStart)) {
    const hex = data.slice(index + 1, index + 3)
    if (!/^[\da-f]{2}$/i.test(hex)) {
      throw new EmailValidationError('Attachment data URI contains invalid percent-encoding.')
    }
    flushLiteral(index)
    bytes[length] = Number.parseInt(hex, 16)
    length += 1
    literalStart = index + 3
  }
  flushLiteral(data.length)
  return bytes.slice(0, length)
}

const consumedOneShotStreams = new WeakSet()

const readReadableStream = async (
  stream: ReadableStream,
  attachment: EmailAttachment,
  limit: number | undefined,
): Promise<Uint8Array> => {
  const reader = stream.getReader()
  // releaseLock() after a finished read lets a later reader observe an empty stream.
  consumedOneShotStreams.add(stream)
  const chunks: Uint8Array[] = []
  let totalLength = 0

  try {
    while (true) {
      const result = await reader.read()
      if (result.done) {
        break
      }

      if (!(result.value instanceof Uint8Array)) {
        throw new EmailValidationError('Attachment stream must return Uint8Array chunks.')
      }
      chunks.push(result.value)
      totalLength += result.value.byteLength
      assertAttachmentSizeBytes(totalLength, attachment, limit)
    }
  } finally {
    reader.releaseLock()
  }

  const output = new Uint8Array(totalLength)
  let offset = 0
  for (const chunk of chunks) {
    output.set(chunk, offset)
    offset += chunk.byteLength
  }
  return output
}

const fetchAttachment = async (
  href: string,
  attachment: EmailAttachment,
  headers: EmailHeaders | undefined,
  limit: number | undefined,
): Promise<AttachmentContentSource> => {
  if (globalThis.fetch === undefined) {
    throw new EmailValidationError('Fetching attachment URLs requires a fetch implementation.')
  }

  let response: Response
  try {
    response = await globalThis.fetch(
      href,
      headers === undefined
        ? undefined
        : {
            headers,
          },
    )
  } catch (error) {
    if (isInvalidFetchHeaderValue(error)) {
      throw new EmailValidationError(
        'Attachment HTTP header values must be ByteStrings (code points 0-255).',
        { cause: error },
      )
    }
    throw error
  }
  // An unread body keeps the connection open until it is drained or cancelled.
  try {
    if (!response.ok) {
      throw new Error(`Attachment URL returned ${response.status} ${response.statusText}.`)
    }

    const contentLength = response.headers.get('content-length')
    if (contentLength !== null && /^\d+$/.test(contentLength)) {
      assertAttachmentSizeBytes(Number(contentLength), attachment, limit)
    }

    const contentType = response.headers.get('content-type') ?? undefined
    const content =
      response.body === null
        ? new Uint8Array(await response.arrayBuffer())
        : await readReadableStream(response.body, attachment, limit)
    assertAttachmentSizeBytes(content.byteLength, attachment, limit)
    return {
      content,
      ...(contentType !== undefined ? { contentType } : {}),
    }
  } catch (error) {
    await response.body?.cancel().catch(() => undefined)
    throw error
  }
}

const resolveAttachmentContent = async (
  attachment: EmailAttachment,
  limits: EmailAttachmentLimits | undefined,
): Promise<AttachmentContentSource> => {
  const limit = getAttachmentSizeLimit(limits)
  if (attachment.content !== undefined) {
    if (typeof attachment.content === 'string') {
      return {
        content: decodeStringContent(attachment.content, attachment.encoding),
      }
    }

    if (attachment.content instanceof Uint8Array) {
      return { content: attachment.content }
    }

    if (attachment.content instanceof ArrayBuffer) {
      return { content: new Uint8Array(attachment.content) }
    }

    if (isReadableStream(attachment.content)) {
      return { content: await readReadableStream(attachment.content, attachment, limit) }
    }
  }

  if (attachment.path !== undefined) {
    const dataUri = parseDataUri(attachment.path)
    if (dataUri !== undefined) {
      return dataUri
    }

    if (/^https?:\/\//iu.test(attachment.path)) {
      return fetchAttachment(attachment.path, attachment, attachment.httpHeaders, limit)
    }

    throw new EmailValidationError(
      'Local attachment paths are not read by hono-email. Read the file in user code and pass it as attachment content instead.',
    )
  }

  if (attachment.href !== undefined) {
    return fetchAttachment(attachment.href, attachment, attachment.httpHeaders, limit)
  }

  throw new EmailValidationError('Email attachment requires content, path, or href.')
}

const resolveAttachmentContentSync = (attachment: EmailAttachment): AttachmentContentSource => {
  if (attachment.content !== undefined) {
    if (typeof attachment.content === 'string') {
      return {
        content: decodeStringContent(attachment.content, attachment.encoding),
      }
    }

    if (attachment.content instanceof Uint8Array) {
      return { content: attachment.content }
    }

    if (attachment.content instanceof ArrayBuffer) {
      return { content: new Uint8Array(attachment.content) }
    }
  }

  if (attachment.path !== undefined) {
    const dataUri = parseDataUri(attachment.path)
    if (dataUri !== undefined) {
      return dataUri
    }
  }

  throw new EmailValidationError(
    'This attachment source requires async resolution. Use sendEmail() or buildRawEmailMessageAsync().',
  )
}

const assertAttachmentSize = (
  content: Uint8Array,
  attachment: EmailAttachment,
  limits: EmailAttachmentLimits | undefined,
): void => {
  assertAttachmentSizeBytes(content.byteLength, attachment, getAttachmentSizeLimit(limits))
}

const buildResolvedAttachment = (
  attachment: EmailAttachment,
  source: AttachmentContentSource,
  limits: EmailAttachmentLimits | undefined,
): ResolvedEmailAttachment => {
  assertAttachmentSize(source.content, attachment, limits)

  const filename = attachment.filename ?? filenameFromPath(attachment.path ?? attachment.href ?? '')
  const contentType =
    attachment.contentType ??
    source.contentType ??
    inferContentType(filename) ??
    DEFAULT_CONTENT_TYPE
  const contentDisposition =
    attachment.contentDisposition ?? (attachment.cid === undefined ? 'attachment' : 'inline')

  return {
    content: source.content,
    contentDisposition,
    contentType,
    ...(filename !== undefined ? { filename } : {}),
    ...(attachment.cid !== undefined ? { cid: attachment.cid } : {}),
    ...(attachment.headers !== undefined ? { headers: attachment.headers } : {}),
  }
}

export const resolveEmailAttachments = async (
  attachments: EmailAttachment[] | undefined,
  limits?: EmailAttachmentLimits,
): Promise<ResolvedEmailAttachment[]> => {
  if (attachments === undefined || attachments.length === 0) {
    return []
  }

  return Promise.all(
    attachments.map(async (attachment) =>
      buildResolvedAttachment(
        attachment,
        await resolveAttachmentContent(attachment, limits),
        limits,
      ),
    ),
  )
}

export const resolveEmailAttachmentsSync = (
  attachments: EmailAttachment[] | undefined,
  limits?: EmailAttachmentLimits,
): ResolvedEmailAttachment[] => {
  if (attachments === undefined || attachments.length === 0) {
    return []
  }

  return attachments.map((attachment) =>
    buildResolvedAttachment(attachment, resolveAttachmentContentSync(attachment), limits),
  )
}

const DATA_URL_MEDIA_TYPE_PATTERN = /^[\w.+-]+\/[\w.+-]+$/u

// Keep only a bare `type/subtype` so the value cannot break out of the HTML attribute.
const toDataUrlMediaType = (contentType: string): string => {
  const mediaType = contentType.split(';')[0]?.trim() ?? ''
  return DATA_URL_MEDIA_TYPE_PATTERN.test(mediaType) ? mediaType : 'application/octet-stream'
}

/**
 * Resolves attachments and replaces `cid:...` references in HTML with `data:<contentType>;base64,...` data URLs.
 * Useful for browser previews where the browser cannot resolve the `cid:` URI scheme.
 *
 * @param html - Rendered HTML string containing possible `cid:...` image sources.
 * @param attachments - Array of attachments that may contain inline `cid` entries.
 * @returns HTML string with `cid:...` replaced by `data:` URLs.
 */
export const inlineCidImagesAsDataUrls = async (
  html: string,
  attachments: EmailAttachment[] | undefined,
): Promise<string> => {
  if (!attachments || attachments.length === 0 || !html.includes('cid:')) {
    return html
  }
  const resolved = await resolveEmailAttachments(attachments)
  const cidAttachments = resolved
    .filter((a): a is typeof a & { cid: string } => typeof a.cid === 'string' && a.cid.length > 0)
    .sort((a, b) => b.cid.length - a.cid.length)

  let output = html
  for (const attachment of cidAttachments) {
    const base64 = encodeAttachmentContentBase64(attachment.content)
    const dataUrl = `data:${toDataUrlMediaType(attachment.contentType)};base64,${base64}`
    output = output
      .replaceAll(`src="cid:${attachment.cid}"`, `src="${dataUrl}"`)
      .replaceAll(`src='cid:${attachment.cid}'`, `src='${dataUrl}'`)
  }
  return output
}

const oneShotAttachmentConsumed = (attachments: EmailAttachment[] | undefined): boolean =>
  (attachments ?? []).some(
    (attachment) =>
      attachment.content instanceof ReadableStream &&
      consumedOneShotStreams.has(attachment.content),
  )

const sealConsumedStreamReceipt = (
  attachments: EmailAttachment[] | undefined,
  receipt: SendEmailReceipt,
): SendEmailReceipt => {
  if (receipt.successful || receipt.permanent === true || !oneShotAttachmentConsumed(attachments)) {
    return receipt
  }
  return { ...receipt, permanent: true }
}

const markConsumedStreamFailure = (error: unknown): unknown => {
  if (
    typeof error === 'object' &&
    error !== null &&
    'permanent' in error &&
    error.permanent === true
  ) {
    return error
  }
  if (typeof error === 'object' && error !== null) {
    try {
      Object.defineProperty(error, 'permanent', {
        configurable: true,
        enumerable: true,
        value: true,
      })
      return error
    } catch {
      // Frozen and non-configurable errors cannot gain a property.
    }
  }
  const wrapped = new Error(error instanceof Error ? error.message : String(error), {
    cause: error,
  })
  Object.defineProperty(wrapped, 'permanent', { enumerable: true, value: true })
  return wrapped
}

/**
 * After a one-shot attachment stream has been read, the same message must not be submitted again.
 * `releaseLock()` leaves the stream closed, so a fallback adapter would send an empty file.
 * An aborted caller is left unchanged: fallback already stops on the signal.
 */
export const preserveOneShotStreams = <TOptions extends EmailSendOptions>(
  adapter: EmailAdapter<TOptions>,
): EmailAdapter<TOptions> => ({
  async send(message: EmailMessage, sendOptions?: TOptions): Promise<SendEmailReceipt> {
    try {
      const receipt = await adapter.send(message, sendOptions)
      if (sendOptions?.signal?.aborted === true) {
        return receipt
      }
      return sealConsumedStreamReceipt(message.attachments, receipt)
    } catch (error) {
      if (
        sendOptions?.signal?.aborted === true ||
        !oneShotAttachmentConsumed(message.attachments)
      ) {
        throw error
      }
      throw markConsumedStreamFailure(error)
    }
  },
})
