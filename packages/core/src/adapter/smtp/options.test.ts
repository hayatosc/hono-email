import { describe, expect, test } from 'bun:test'

import { throwingRejection } from '../../../../../test-utils/promise'
import {
  parseSmtpUrl,
  resolveIdleTimeout,
  resolveMaxConnections,
  resolveMaxMessages,
  resolveSecureTransport,
  withTimeout,
} from './options'

describe('parseSmtpUrl', () => {
  test('reports an invalid URL without echoing the password', () => {
    let caught: unknown
    try {
      parseSmtpUrl('smtp://user:s3cr3t@exa mple.com:587')
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(Error)
    expect(JSON.stringify(caught, Object.getOwnPropertyNames(caught))).not.toContain('s3cr3t')
  })

  test('parses standard smtp:// URL with credentials and port', () => {
    expect(parseSmtpUrl('smtp://user:pass@smtp.example.com:587')).toEqual({
      hostname: 'smtp.example.com',
      port: 587,
      secure: 'starttls',
      auth: {
        type: 'plain',
        username: 'user',
        password: 'pass',
      },
    })
  })

  test('parses smtps:// URL with default port 465 and secure true', () => {
    expect(parseSmtpUrl('smtps://user:secret@smtp.example.com')).toEqual({
      hostname: 'smtp.example.com',
      port: 465,
      secure: true,
      auth: {
        type: 'plain',
        username: 'user',
        password: 'secret',
      },
    })
  })

  test('parses smtp:// URL without credentials and default port 587', () => {
    expect(parseSmtpUrl('smtp://mail.example.com')).toEqual({
      hostname: 'mail.example.com',
      port: 587,
      secure: 'starttls',
    })
  })

  test('decodes URL-encoded credentials', () => {
    expect(parseSmtpUrl('smtp://user%40example.com:pass%23word@smtp.example.com:2525')).toEqual({
      hostname: 'smtp.example.com',
      port: 2525,
      secure: 'starttls',
      auth: {
        type: 'plain',
        username: 'user@example.com',
        password: 'pass#word',
      },
    })
  })

  test('throws for unsupported protocol', () => {
    expect(() => parseSmtpUrl('http://smtp.example.com')).toThrow(
      'Unsupported SMTP URL protocol: http:',
    )
  })

  test('throws for malformed percent-encoding in username', () => {
    expect(() => parseSmtpUrl('smtp://%E0%A4%A:pass@smtp.example.com:587')).toThrow(
      'Failed to decode SMTP URL username: malformed percent-encoding.',
    )
  })

  test('throws for malformed percent-encoding in password', () => {
    expect(() => parseSmtpUrl('smtp://user:%E0%A4%A@smtp.example.com:587')).toThrow(
      'Failed to decode SMTP URL password: malformed percent-encoding.',
    )
  })
})

describe('resolveSecureTransport', () => {
  test('returns starttls when secure is starttls', () => {
    expect(resolveSecureTransport('starttls', 25)).toBe('starttls')
  })

  test('returns on when secure is true', () => {
    expect(resolveSecureTransport(true, 25)).toBe('on')
  })

  test('returns off when secure is false', () => {
    expect(resolveSecureTransport(false, 465)).toBe('off')
  })

  test('returns on when secure is undefined and port is 465', () => {
    expect(resolveSecureTransport(undefined, 465)).toBe('on')
  })

  test('returns starttls when secure is undefined and port is 587', () => {
    expect(resolveSecureTransport(undefined, 587)).toBe('starttls')
  })

  test('returns starttls when secure is undefined and port is 25', () => {
    expect(resolveSecureTransport(undefined, 25)).toBe('starttls')
  })

  test('returns starttls when secure is undefined and port is not 465 or 587', () => {
    expect(resolveSecureTransport(undefined, 2525)).toBe('starttls')
  })
})

describe('resolveMaxConnections', () => {
  test('returns 1 when undefined', () => {
    expect(resolveMaxConnections(undefined)).toBe(1)
  })

  test('returns the value when valid', () => {
    expect(resolveMaxConnections(5)).toBe(5)
  })

  test('throws for 0', () => {
    expect(() => resolveMaxConnections(0)).toThrow(
      'SMTP pool maxConnections must be a positive integer.',
    )
  })

  test('throws for negative values', () => {
    expect(() => resolveMaxConnections(-1)).toThrow(
      'SMTP pool maxConnections must be a positive integer.',
    )
  })

  test('throws for non-integer values', () => {
    expect(() => resolveMaxConnections(1.5)).toThrow(
      'SMTP pool maxConnections must be a positive integer.',
    )
  })
})

describe('resolveMaxMessages', () => {
  test('returns undefined when undefined', () => {
    expect(resolveMaxMessages(undefined)).toBeUndefined()
  })

  test('returns the value when valid', () => {
    expect(resolveMaxMessages(100)).toBe(100)
  })

  test('throws for 0', () => {
    expect(() => resolveMaxMessages(0)).toThrow('SMTP pool maxMessages must be a positive integer.')
  })

  test('throws for negative values', () => {
    expect(() => resolveMaxMessages(-1)).toThrow(
      'SMTP pool maxMessages must be a positive integer.',
    )
  })

  test('throws for non-integer values', () => {
    expect(() => resolveMaxMessages(1.5)).toThrow(
      'SMTP pool maxMessages must be a positive integer.',
    )
  })
})

describe('resolveIdleTimeout', () => {
  test('returns undefined when undefined', () => {
    expect(resolveIdleTimeout(undefined)).toBeUndefined()
  })

  test('returns the value when valid', () => {
    expect(resolveIdleTimeout(30_000)).toBe(30_000)
  })

  test('throws for 0', () => {
    expect(() => resolveIdleTimeout(0)).toThrow(
      'SMTP pool idleTimeout must be a positive integer no greater than 2147483647.',
    )
  })

  test('throws for negative values', () => {
    expect(() => resolveIdleTimeout(-1)).toThrow(
      'SMTP pool idleTimeout must be a positive integer no greater than 2147483647.',
    )
  })

  test('throws for non-integer values', () => {
    expect(() => resolveIdleTimeout(100.5)).toThrow(
      'SMTP pool idleTimeout must be a positive integer no greater than 2147483647.',
    )
  })

  test('throws for values greater than 2147483647', () => {
    expect(() => resolveIdleTimeout(2147483648)).toThrow(
      'SMTP pool idleTimeout must be a positive integer no greater than 2147483647.',
    )
  })
})

describe('withTimeout', () => {
  test('returns the result when the task completes before timeout', async () => {
    const result = await withTimeout(Promise.resolve(42), 1000, 'Test')
    expect(result).toBe(42)
  })

  test('throws when the task times out', async () => {
    const slow = Bun.sleep(500)
    expect(await throwingRejection(withTimeout(slow, 10, 'Test task'))).toThrow(
      'Test task timed out after 10ms.',
    )
  })

  test('does not apply timeout when undefined', async () => {
    const result = await withTimeout(Promise.resolve('ok'), undefined, 'Test')
    expect(result).toBe('ok')
  })

  test('throws for timeout of 0', () => {
    expect(() => withTimeout(Promise.resolve(), 0, 'Test')).toThrow(
      'Test timeout must be a positive integer.',
    )
  })

  test('throws for negative timeout', () => {
    expect(() => withTimeout(Promise.resolve(), -1, 'Test')).toThrow(
      'Test timeout must be a positive integer.',
    )
  })

  test('throws for non-integer timeout', () => {
    expect(() => withTimeout(Promise.resolve(), 1.5, 'Test')).toThrow(
      'Test timeout must be a positive integer.',
    )
  })

  test('propagates task errors', async () => {
    const failing = Promise.reject(new Error('task failed'))
    expect(await throwingRejection(withTimeout(failing, 1000, 'Test'))).toThrow('task failed')
  })
})
