import { describe, test, expect } from 'bun:test'

import { throwingRejection } from '../../../../test-utils/promise'
import {
  encodeAttachmentContentBase64,
  inlineCidImagesAsDataUrls,
  resolveEmailAttachments,
  resolveEmailAttachmentsSync,
} from './attachment'
import { EmailValidationError } from './utils'

const first = <T>(arr: T[]): T => {
  const item = arr[0]
  if (item === undefined) throw new Error('Expected array to have at least one element')
  return item
}

const at = <T>(arr: T[], index: number): T => {
  const item = arr[index]
  if (item === undefined) throw new Error(`Expected array to have element at index ${index}`)
  return item
}

type MockFetch = {
  (input: string | URL | Request, init?: RequestInit): Promise<Response>
  preconnect: (
    url: string | URL,
    options?: { dns?: boolean; tcp?: boolean; http?: boolean; https?: boolean },
  ) => void
}

const createMockFetch = (
  handler: (url: string | URL | Request, init?: RequestInit) => Promise<Response>,
): MockFetch => {
  return Object.assign(handler, { preconnect: () => {} })
}

describe('encodeAttachmentContentBase64', () => {
  test('empty Uint8Array returns empty string', () => {
    expect(encodeAttachmentContentBase64(new Uint8Array([]))).toBe('')
  })

  test('single byte', () => {
    expect(encodeAttachmentContentBase64(new Uint8Array([0x41]))).toBe('QQ==')
  })

  test('two bytes (one padding)', () => {
    expect(encodeAttachmentContentBase64(new Uint8Array([0x41, 0x42]))).toBe('QUI=')
  })

  test('three bytes (no padding)', () => {
    expect(encodeAttachmentContentBase64(new Uint8Array([0x41, 0x42, 0x43]))).toBe('QUJD')
  })

  test('Hello -> SGVsbG8=', () => {
    const bytes = new TextEncoder().encode('Hello')
    expect(encodeAttachmentContentBase64(bytes)).toBe('SGVsbG8=')
  })

  test('known value: empty bytes', () => {
    expect(encodeAttachmentContentBase64(new Uint8Array([0, 0, 0]))).toBe('AAAA')
  })

  test('known value: 0xFF bytes', () => {
    expect(encodeAttachmentContentBase64(new Uint8Array([0xff, 0xff, 0xff]))).toBe('////')
  })
})

describe('decodeStringContent via resolveEmailAttachments', () => {
  test('base64 encoding decodes correctly', async () => {
    const result = await resolveEmailAttachments([
      { content: 'SGVsbG8=', encoding: 'base64', filename: 'test.txt' },
    ])
    expect(new TextDecoder().decode(first(result).content)).toBe('Hello')
  })

  test('base64 with whitespace decodes correctly', async () => {
    const result = await resolveEmailAttachments([
      { content: 'SGVs\nbG8=', encoding: 'base64', filename: 'test.txt' },
    ])
    expect(new TextDecoder().decode(first(result).content)).toBe('Hello')
  })

  test.each(['SGVs\nbG8=SGVsbG8=', 'SGVsbG8=x', 'SGVsb'])(
    'base64 that would lose data throws (%p)',
    async (content) => {
      expect(
        await throwingRejection(
          resolveEmailAttachments([{ content, encoding: 'base64', filename: 'test.txt' }]),
        ),
      ).toThrow('invalid base64')
    },
  )

  test('unpadded base64 decodes fully', async () => {
    const result = await resolveEmailAttachments([
      { content: 'SGVsbG8', encoding: 'base64', filename: 'test.txt' },
    ])
    expect(new TextDecoder().decode(first(result).content)).toBe('Hello')
  })

  test('invalid base64 throws', async () => {
    expect(
      await throwingRejection(
        resolveEmailAttachments([
          { content: '!!!invalid!!!', encoding: 'base64', filename: 'test.txt' },
        ]),
      ),
    ).toThrow('invalid base64')
  })

  test('hex encoding decodes correctly', async () => {
    const result = await resolveEmailAttachments([
      { content: '48656c6c6f', encoding: 'hex', filename: 'test.txt' },
    ])
    expect(new TextDecoder().decode(first(result).content)).toBe('Hello')
  })

  test('hex with whitespace decodes correctly', async () => {
    const result = await resolveEmailAttachments([
      { content: '4865 6c6c 6f', encoding: 'hex', filename: 'test.txt' },
    ])
    expect(new TextDecoder().decode(first(result).content)).toBe('Hello')
  })

  test('invalid hex characters throw', async () => {
    expect(
      await throwingRejection(
        resolveEmailAttachments([{ content: 'ZZZZ', encoding: 'hex', filename: 'test.txt' }]),
      ),
    ).toThrow('invalid hex')
  })

  test('odd-length hex throws', async () => {
    expect(
      await throwingRejection(
        resolveEmailAttachments([{ content: '48656c6c6', encoding: 'hex', filename: 'test.txt' }]),
      ),
    ).toThrow('invalid hex')
  })

  test('no encoding treats content as UTF-8', async () => {
    const result = await resolveEmailAttachments([{ content: 'Hello UTF-8', filename: 'test.txt' }])
    expect(new TextDecoder().decode(first(result).content)).toBe('Hello UTF-8')
  })

  test('utf8 encoding treats content as UTF-8', async () => {
    const result = await resolveEmailAttachments([
      { content: 'Hello', encoding: 'utf8', filename: 'test.txt' },
    ])
    expect(new TextDecoder().decode(first(result).content)).toBe('Hello')
  })
})

describe('inferContentType', () => {
  test('infers jpg as image/jpeg', async () => {
    const result = await resolveEmailAttachments([{ content: 'x', filename: 'photo.jpg' }])
    expect(first(result).contentType).toBe('image/jpeg')
  })

  test('infers png as image/png', async () => {
    const result = await resolveEmailAttachments([{ content: 'x', filename: 'image.png' }])
    expect(first(result).contentType).toBe('image/png')
  })

  test('infers pdf as application/pdf', async () => {
    const result = await resolveEmailAttachments([{ content: 'x', filename: 'doc.pdf' }])
    expect(first(result).contentType).toBe('application/pdf')
  })

  test('infers html as text/html', async () => {
    const result = await resolveEmailAttachments([{ content: 'x', filename: 'page.html' }])
    expect(first(result).contentType).toBe('text/html')
  })

  test('infers json as application/json', async () => {
    const result = await resolveEmailAttachments([{ content: 'x', filename: 'data.json' }])
    expect(first(result).contentType).toBe('application/json')
  })

  test('unknown extension falls back to application/octet-stream', async () => {
    const result = await resolveEmailAttachments([{ content: 'x', filename: 'file.xyz' }])
    expect(first(result).contentType).toBe('application/octet-stream')
  })

  test('no extension falls back to application/octet-stream', async () => {
    const result = await resolveEmailAttachments([{ content: 'x', filename: 'noext' }])
    expect(first(result).contentType).toBe('application/octet-stream')
  })

  test('extension at end of string with path', async () => {
    const result = await resolveEmailAttachments([{ content: 'x', path: '/tmp/file.csv' }])
    expect(first(result).contentType).toBe('text/csv')
  })

  test('explicit contentType takes precedence', async () => {
    const result = await resolveEmailAttachments([
      { content: 'x', filename: 'file.jpg', contentType: 'custom/type' },
    ])
    expect(first(result).contentType).toBe('custom/type')
  })
})

describe('filenameFromPath', () => {
  test('unix path extracts filename', async () => {
    const result = await resolveEmailAttachments([{ content: 'x', path: '/tmp/docs/report.pdf' }])
    expect(first(result).filename).toBe('report.pdf')
  })

  test('windows path extracts filename', async () => {
    const result = await resolveEmailAttachments([
      { content: 'x', path: 'C:\\Users\\docs\\report.pdf' },
    ])
    expect(first(result).filename).toBe('report.pdf')
  })

  test('path with query string strips query', async () => {
    const result = await resolveEmailAttachments([
      { content: 'x', path: 'https://example.com/file.pdf?token=abc' },
    ])
    expect(first(result).filename).toBe('file.pdf')
  })

  test('path with hash strips hash', async () => {
    const result = await resolveEmailAttachments([
      { content: 'x', path: 'https://example.com/file.pdf#section' },
    ])
    expect(first(result).filename).toBe('file.pdf')
  })

  test('empty path yields no filename', async () => {
    const result = await resolveEmailAttachments([{ content: 'x', path: '' }])
    expect(first(result).filename).toBeUndefined()
  })

  test('explicit filename overrides path', async () => {
    const result = await resolveEmailAttachments([
      { content: 'x', path: '/tmp/original.pdf', filename: 'custom.pdf' },
    ])
    expect(first(result).filename).toBe('custom.pdf')
  })
})

describe('resolveEmailAttachments - content types', () => {
  test('Uint8Array content', async () => {
    const bytes = new Uint8Array([1, 2, 3])
    const result = await resolveEmailAttachments([{ content: bytes, filename: 'test.bin' }])
    expect(first(result).content).toEqual(bytes)
  })

  test('ArrayBuffer content', async () => {
    const buffer = new Uint8Array([1, 2, 3]).buffer
    const result = await resolveEmailAttachments([{ content: buffer, filename: 'test.bin' }])
    expect(first(result).content).toEqual(new Uint8Array([1, 2, 3]))
  })

  test('ReadableStream content', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([72, 101, 108, 108, 111]))
        controller.close()
      },
    })
    const result = await resolveEmailAttachments([{ content: stream, filename: 'test.txt' }])
    expect(new TextDecoder().decode(first(result).content)).toBe('Hello')
  })

  test('ReadableStream with multiple chunks', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([72, 101]))
        controller.enqueue(new Uint8Array([108, 108, 111]))
        controller.close()
      },
    })
    const result = await resolveEmailAttachments([{ content: stream, filename: 'test.txt' }])
    expect(new TextDecoder().decode(first(result).content)).toBe('Hello')
  })
})

describe('resolveEmailAttachments - data URI', () => {
  test('plain text data URI', async () => {
    const result = await resolveEmailAttachments([{ path: 'data:text/plain,Hello%20World' }])
    expect(new TextDecoder().decode(first(result).content)).toBe('Hello World')
    expect(first(result).contentType).toBe('text/plain')
  })

  test('base64 data URI', async () => {
    const result = await resolveEmailAttachments([{ path: 'data:image/png;base64,SGVsbG8=' }])
    expect(new TextDecoder().decode(first(result).content)).toBe('Hello')
    expect(first(result).contentType).toBe('image/png')
  })

  test('data URI without content type', async () => {
    const result = await resolveEmailAttachments([{ path: 'data:;base64,SGVsbG8=' }])
    expect(new TextDecoder().decode(first(result).content)).toBe('Hello')
    expect(first(result).contentType).toBe('application/octet-stream')
  })

  test('data URI without base64 flag', async () => {
    const result = await resolveEmailAttachments([{ path: 'data:text/plain,plain text' }])
    expect(new TextDecoder().decode(first(result).content)).toBe('plain text')
    expect(first(result).contentType).toBe('text/plain')
  })

  test('percent-escapes decode to raw octets even when they are not UTF-8', async () => {
    const result = await resolveEmailAttachments([
      { path: 'data:application/octet-stream,%FF%00a%e2%82%ac' },
    ])
    expect([...first(result).content]).toEqual([0xff, 0x00, 0x61, 0xe2, 0x82, 0xac])
  })

  test('decodes a multi-megabyte data URI without exhausting the call stack', async () => {
    const result = await resolveEmailAttachments([
      { path: `data:text/plain,${'a'.repeat(2_000_000)}%21` },
    ])
    expect(first(result).content.byteLength).toBe(2_000_001)
  })

  test('malformed percent-encoding is a permanent validation error', async () => {
    expect(
      await throwingRejection(resolveEmailAttachments([{ path: 'data:text/plain,%GG' }])),
    ).toThrow(EmailValidationError)
  })
})

describe('resolveEmailAttachments - fetch', () => {
  test('HTTP URL fetches content', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = createMockFetch(async () => {
      return new Response('fetched content', {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      })
    })
    try {
      const result = await resolveEmailAttachments([{ path: 'http://example.com/file.txt' }])
      expect(new TextDecoder().decode(first(result).content)).toBe('fetched content')
      expect(first(result).contentType).toBe('text/plain')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  test('HTTPS URL fetches content', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = createMockFetch(async () => {
      return new Response('secure content', {
        status: 200,
        headers: { 'content-type': 'application/pdf' },
      })
    })
    try {
      const result = await resolveEmailAttachments([{ path: 'https://example.com/file.pdf' }])
      expect(new TextDecoder().decode(first(result).content)).toBe('secure content')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  test('href fetches content', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = createMockFetch(async () => {
      return new Response('href content', {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      })
    })
    try {
      const result = await resolveEmailAttachments([{ href: 'https://example.com/file.txt' }])
      expect(new TextDecoder().decode(first(result).content)).toBe('href content')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  test('non-Latin-1 HTTP header values are permanent validation errors', async () => {
    expect(
      await throwingRejection(
        resolveEmailAttachments([
          {
            filename: 'a.txt',
            href: 'https://example.com/a.txt',
            httpHeaders: { 'X-Token': '你' },
          },
        ]),
      ),
    ).toThrow(EmailValidationError)
  })

  test('fetch with httpHeaders passes headers', async () => {
    const originalFetch = globalThis.fetch
    let capturedInit: RequestInit | undefined
    globalThis.fetch = createMockFetch(async (_url, init) => {
      capturedInit = init
      return new Response('content', {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      })
    })
    try {
      await resolveEmailAttachments([
        { href: 'https://example.com/file.txt', httpHeaders: { Authorization: 'Bearer token' } },
      ])
      expect(capturedInit).toBeDefined()
      const headers = capturedInit?.headers
      if (headers && typeof headers === 'object' && 'Authorization' in headers) {
        expect(headers.Authorization).toBe('Bearer token')
      }
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  test('fetch non-ok response throws', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = createMockFetch(async () => {
      return new Response('not found', { status: 404, statusText: 'Not Found' })
    })
    try {
      expect(
        await throwingRejection(resolveEmailAttachments([{ href: 'https://example.com/missing' }])),
      ).toThrow('404')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  test('fetch with content-length exceeding limit throws', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = createMockFetch(async () => {
      return new Response('content', {
        status: 200,
        headers: { 'content-type': 'text/plain', 'content-length': '1000' },
      })
    })
    try {
      expect(
        await throwingRejection(
          resolveEmailAttachments([{ href: 'https://example.com/large' }], {
            maxAttachmentSize: 100,
          }),
        ),
      ).toThrow('maxAttachmentSize')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  test('fetch with null body uses arrayBuffer', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = createMockFetch(async () => {
      return new Response(null, {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      })
    })
    try {
      const result = await resolveEmailAttachments([{ href: 'https://example.com/empty' }])
      expect(first(result).content).toEqual(new Uint8Array(0))
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  test('fetch undefined throws', async () => {
    const originalFetch = globalThis.fetch
    Object.defineProperty(globalThis, 'fetch', { value: undefined })
    try {
      expect(
        await throwingRejection(
          resolveEmailAttachments([{ href: 'https://example.com/file.txt' }]),
        ),
      ).toThrow('fetch implementation')
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})

describe('resolveEmailAttachments - errors', () => {
  test('local file path throws', async () => {
    expect(
      await throwingRejection(resolveEmailAttachments([{ path: '/tmp/local-file.pdf' }])),
    ).toThrow('Local attachment paths')
  })

  test('missing content/path/href throws', async () => {
    expect(await throwingRejection(resolveEmailAttachments([{ filename: 'test.txt' }]))).toThrow(
      'content, path, or href',
    )
  })

  test('undefined attachments returns empty array', async () => {
    const result = await resolveEmailAttachments(undefined)
    expect(result).toEqual([])
  })

  test('empty attachments array returns empty array', async () => {
    const result = await resolveEmailAttachments([])
    expect(result).toEqual([])
  })
})

describe('resolveEmailAttachments - maxAttachmentSize', () => {
  test('invalid maxAttachmentSize (zero) throws', async () => {
    expect(
      await throwingRejection(
        resolveEmailAttachments([{ content: 'x', filename: 'test.txt' }], { maxAttachmentSize: 0 }),
      ),
    ).toThrow('positive integer')
  })

  test('invalid maxAttachmentSize (negative) throws', async () => {
    expect(
      await throwingRejection(
        resolveEmailAttachments([{ content: 'x', filename: 'test.txt' }], {
          maxAttachmentSize: -1,
        }),
      ),
    ).toThrow('positive integer')
  })

  test('invalid maxAttachmentSize (float) throws', async () => {
    expect(
      await throwingRejection(
        resolveEmailAttachments([{ content: 'x', filename: 'test.txt' }], {
          maxAttachmentSize: 1.5,
        }),
      ),
    ).toThrow('positive integer')
  })

  test('content exceeding limit throws', async () => {
    expect(
      await throwingRejection(
        resolveEmailAttachments([{ content: 'Hello World', filename: 'test.txt' }], {
          maxAttachmentSize: 5,
        }),
      ),
    ).toThrow('maxAttachmentSize')
  })

  test('content within limit succeeds', async () => {
    const result = await resolveEmailAttachments([{ content: 'Hi', filename: 'test.txt' }], {
      maxAttachmentSize: 100,
    })
    expect(new TextDecoder().decode(first(result).content)).toBe('Hi')
  })
})

describe('resolveEmailAttachments - disposition and cid', () => {
  test('default disposition is attachment', async () => {
    const result = await resolveEmailAttachments([{ content: 'x', filename: 'test.txt' }])
    expect(first(result).contentDisposition).toBe('attachment')
  })

  test('cid sets disposition to inline', async () => {
    const result = await resolveEmailAttachments([
      { content: 'x', filename: 'test.png', cid: 'img001' },
    ])
    expect(first(result).contentDisposition).toBe('inline')
    expect(first(result).cid).toBe('img001')
  })

  test('explicit contentDisposition overrides default', async () => {
    const result = await resolveEmailAttachments([
      { content: 'x', filename: 'test.txt', contentDisposition: 'inline' },
    ])
    expect(first(result).contentDisposition).toBe('inline')
  })

  test('explicit contentDisposition overrides cid default', async () => {
    const result = await resolveEmailAttachments([
      { content: 'x', filename: 'test.txt', cid: 'cid1', contentDisposition: 'attachment' },
    ])
    expect(first(result).contentDisposition).toBe('attachment')
    expect(first(result).cid).toBe('cid1')
  })
})

describe('resolveEmailAttachments - headers', () => {
  test('custom headers are preserved', async () => {
    const result = await resolveEmailAttachments([
      { content: 'x', filename: 'test.txt', headers: { 'X-Custom': 'value' } },
    ])
    expect(first(result).headers).toEqual({ 'X-Custom': 'value' })
  })

  test('no headers yields undefined headers', async () => {
    const result = await resolveEmailAttachments([{ content: 'x', filename: 'test.txt' }])
    expect(first(result).headers).toBeUndefined()
  })
})

describe('resolveEmailAttachmentsSync', () => {
  test('string content with base64 encoding', () => {
    const result = resolveEmailAttachmentsSync([
      { content: 'SGVsbG8=', encoding: 'base64', filename: 'test.txt' },
    ])
    expect(new TextDecoder().decode(first(result).content)).toBe('Hello')
  })

  test('string content with hex encoding', () => {
    const result = resolveEmailAttachmentsSync([
      { content: '48656c6c6f', encoding: 'hex', filename: 'test.txt' },
    ])
    expect(new TextDecoder().decode(first(result).content)).toBe('Hello')
  })

  test('string content with no encoding (UTF-8)', () => {
    const result = resolveEmailAttachmentsSync([{ content: 'Hello', filename: 'test.txt' }])
    expect(new TextDecoder().decode(first(result).content)).toBe('Hello')
  })

  test('Uint8Array content', () => {
    const bytes = new Uint8Array([1, 2, 3])
    const result = resolveEmailAttachmentsSync([{ content: bytes, filename: 'test.bin' }])
    expect(first(result).content).toEqual(bytes)
  })

  test('ArrayBuffer content', () => {
    const buffer = new Uint8Array([1, 2, 3]).buffer
    const result = resolveEmailAttachmentsSync([{ content: buffer, filename: 'test.bin' }])
    expect(first(result).content).toEqual(new Uint8Array([1, 2, 3]))
  })

  test('data URI path', () => {
    const result = resolveEmailAttachmentsSync([{ path: 'data:text/plain,Hello%20Sync' }])
    expect(new TextDecoder().decode(first(result).content)).toBe('Hello Sync')
    expect(first(result).contentType).toBe('text/plain')
  })

  test('base64 data URI path', () => {
    const result = resolveEmailAttachmentsSync([{ path: 'data:image/png;base64,SGVsbG8=' }])
    expect(new TextDecoder().decode(first(result).content)).toBe('Hello')
    expect(first(result).contentType).toBe('image/png')
  })

  test('ReadableStream throws (requires async)', () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1]))
        controller.close()
      },
    })
    expect(() => resolveEmailAttachmentsSync([{ content: stream, filename: 'test.bin' }])).toThrow(
      'async',
    )
  })

  test('HTTP URL path throws (requires async)', () => {
    expect(() => resolveEmailAttachmentsSync([{ path: 'http://example.com/file.txt' }])).toThrow(
      'async',
    )
  })

  test('HTTPS URL path throws (requires async)', () => {
    expect(() => resolveEmailAttachmentsSync([{ path: 'https://example.com/file.txt' }])).toThrow(
      'async',
    )
  })

  test('href throws (requires async)', () => {
    expect(() => resolveEmailAttachmentsSync([{ href: 'https://example.com/file.txt' }])).toThrow(
      'async',
    )
  })

  test('local file path throws (requires async)', () => {
    expect(() => resolveEmailAttachmentsSync([{ path: '/tmp/local.pdf' }])).toThrow('async')
  })

  test('missing content/path/href throws', () => {
    expect(() => resolveEmailAttachmentsSync([{ filename: 'test.txt' }])).toThrow('async')
  })

  test('undefined attachments returns empty array', () => {
    expect(resolveEmailAttachmentsSync(undefined)).toEqual([])
  })

  test('empty attachments array returns empty array', () => {
    expect(resolveEmailAttachmentsSync([])).toEqual([])
  })

  test('maxAttachmentSize validation', () => {
    expect(() =>
      resolveEmailAttachmentsSync([{ content: 'Hello World', filename: 'test.txt' }], {
        maxAttachmentSize: 5,
      }),
    ).toThrow('maxAttachmentSize')
  })

  test('content disposition and cid', () => {
    const result = resolveEmailAttachmentsSync([
      { content: 'x', filename: 'test.png', cid: 'img001' },
    ])
    expect(first(result).contentDisposition).toBe('inline')
    expect(first(result).cid).toBe('img001')
  })

  test('content type inference from filename', () => {
    const result = resolveEmailAttachmentsSync([{ content: 'x', filename: 'photo.jpg' }])
    expect(first(result).contentType).toBe('image/jpeg')
  })
})

describe('resolveEmailAttachments - multiple attachments', () => {
  test('resolves multiple attachments', async () => {
    const result = await resolveEmailAttachments([
      { content: 'first', filename: 'a.txt' },
      { content: 'second', filename: 'b.txt' },
      { content: 'third', filename: 'c.txt' },
    ])
    expect(result).toHaveLength(3)
    expect(new TextDecoder().decode(first(result).content)).toBe('first')
    expect(new TextDecoder().decode(at(result, 1).content)).toBe('second')
    expect(new TextDecoder().decode(at(result, 2).content)).toBe('third')
  })
})

describe('inlineCidImagesAsDataUrls', () => {
  test('returns html unchanged if attachments is undefined or empty', async () => {
    const html = '<img src="cid:logo@example.com" />'
    expect(await inlineCidImagesAsDataUrls(html, undefined)).toBe(html)
    expect(await inlineCidImagesAsDataUrls(html, [])).toBe(html)
  })

  test('returns html unchanged if html does not contain cid:', async () => {
    const html = '<img src="https://example.com/logo.png" />'
    const attachments = [{ content: 'image-data', cid: 'logo@example.com', filename: 'logo.png' }]
    expect(await inlineCidImagesAsDataUrls(html, attachments)).toBe(html)
  })

  test('replaces cid:... with data URL', async () => {
    const html = '<img src="cid:logo@example.com" alt="Logo" />'
    const rawData = 'image-bytes'
    const base64Data = encodeAttachmentContentBase64(new TextEncoder().encode(rawData))
    const attachments = [
      {
        content: rawData,
        cid: 'logo@example.com',
        filename: 'logo.png',
        contentType: 'image/png',
      },
    ]

    const result = await inlineCidImagesAsDataUrls(html, attachments)
    expect(result).toBe(`<img src="data:image/png;base64,${base64Data}" alt="Logo" />`)
  })

  test('replaces multiple occurrences and multiple attachments', async () => {
    const html = '<img src="cid:a@test" /><img src="cid:b@test" /><img src="cid:a@test" />'
    const aBase64 = encodeAttachmentContentBase64(new TextEncoder().encode('alpha'))
    const bBase64 = encodeAttachmentContentBase64(new TextEncoder().encode('beta'))
    const attachments = [
      { content: 'alpha', cid: 'a@test', contentType: 'image/png' },
      { content: 'beta', cid: 'b@test', contentType: 'image/jpeg' },
      { content: 'gamma', filename: 'file.pdf' }, // no cid
    ]

    const result = await inlineCidImagesAsDataUrls(html, attachments)
    expect(result).toBe(
      `<img src="data:image/png;base64,${aBase64}" /><img src="data:image/jpeg;base64,${bBase64}" /><img src="data:image/png;base64,${aBase64}" />`,
    )
  })

  test('resolves longest cid first to avoid prefix collisions and preserves non-src text', async () => {
    const html = `<img src="cid:icon" /><img src='cid:icon-large' /><p>Reference cid:icon in text</p>`
    const iconData = encodeAttachmentContentBase64(new TextEncoder().encode('small'))
    const largeData = encodeAttachmentContentBase64(new TextEncoder().encode('large'))
    const attachments = [
      { content: 'small', cid: 'icon', contentType: 'image/png' },
      { content: 'large', cid: 'icon-large', contentType: 'image/png' },
    ]

    const result = await inlineCidImagesAsDataUrls(html, attachments)
    expect(result).toBe(
      `<img src="data:image/png;base64,${iconData}" /><img src='data:image/png;base64,${largeData}' /><p>Reference cid:icon in text</p>`,
    )
  })

  test('falls back to a safe media type when contentType could break the attribute', async () => {
    const html = '<img src="cid:logo" />'
    const base64Data = encodeAttachmentContentBase64(new TextEncoder().encode('x'))
    const attachments = [
      { content: 'x', cid: 'logo', contentType: 'image/png" onerror="alert(1)' },
      { content: 'x', cid: 'other', contentType: 'image/png; name=logo.png' },
    ]

    expect(await inlineCidImagesAsDataUrls(html, attachments)).toBe(
      `<img src="data:application/octet-stream;base64,${base64Data}" />`,
    )
    expect(await inlineCidImagesAsDataUrls('<img src="cid:other" />', attachments)).toBe(
      `<img src="data:image/png;base64,${base64Data}" />`,
    )
  })
})

describe('fetched attachment bodies', () => {
  const cancellableResponse = (
    init: ResponseInit,
    chunks: number,
  ): { response: Response; cancelled: () => boolean } => {
    let cancelled = false
    let sent = 0
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent++ < chunks) controller.enqueue(new Uint8Array(4))
        else controller.close()
      },
      cancel() {
        cancelled = true
      },
    })
    return { response: new Response(body, init), cancelled: () => cancelled }
  }

  const resolveWith = async (response: Response): Promise<unknown> => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = createMockFetch(async () => response)
    try {
      await resolveEmailAttachments([{ filename: 'a.bin', href: 'https://example.com/a.bin' }], {
        maxAttachmentSize: 8,
      })
      return undefined
    } catch (error) {
      return error
    } finally {
      globalThis.fetch = originalFetch
    }
  }

  test.each([
    ['an oversize Content-Length', { headers: { 'content-length': '100' } }, 1],
    ['a body that grows past the limit', {}, 100],
    ['an error status', { status: 500 }, 1],
  ] satisfies [string, ResponseInit, number][])(
    'cancels the body after %s',
    async (_name, init, chunks) => {
      const { response, cancelled } = cancellableResponse(init, chunks)

      expect(await resolveWith(response)).toBeInstanceOf(Error)
      expect(cancelled()).toBe(true)
    },
  )
})
