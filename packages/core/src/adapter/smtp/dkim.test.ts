import { describe, expect, test } from 'bun:test'

import { throwingRejection } from '../../../../../test-utils/promise'
import { applyDkimSignature } from './dkim'

const CRLF = '\r\n'
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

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

const createPkcs8Key = async (): Promise<string> => {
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

const createEd25519Pkcs8Key = async (): Promise<string> => {
  const keyPair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey)
  return toPem('PRIVATE KEY', new Uint8Array(pkcs8))
}

const createSampleMessage = (): string =>
  `From: sender@example.com\r\nTo: recipient@example.com\r\nSubject: Test\r\n\r\nHello world`

// An independent RFC 6376 verifier (relaxed/relaxed), so signing is checked against the
// spec rather than against the signer's own helpers.
const canonicalHeader = (raw: string): string => {
  const colon = raw.indexOf(':')
  const value = raw
    .slice(colon + 1)
    .replace(/\r\n(?=[ \t])/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim()
  return `${raw.slice(0, colon).trim().toLowerCase()}:${value}`
}

const splitHeaderFields = (headerBlock: string): string[] =>
  headerBlock.split(/\r\n(?![ \t])/).filter((field) => field !== '')

const verifyDkim = async (signed: string, publicKey: CryptoKey): Promise<boolean> => {
  const [dkimField = '', ...fields] = splitHeaderFields(signed.slice(0, signed.indexOf('\r\n\r\n')))
  const tags = new Map(
    dkimField
      .slice(dkimField.indexOf(':') + 1)
      .split(';')
      .map((tag) => tag.replace(/[ \t\r\n]+/g, ''))
      .map((tag) => [tag.slice(0, tag.indexOf('=')), tag.slice(tag.indexOf('=') + 1)] as const),
  )
  const used = new Set<string>()
  let data = ''
  for (const name of (tags.get('h') ?? '').split(':')) {
    // Signing consumes instances from the bottom up.
    const field = [...fields]
      .reverse()
      .find(
        (candidate) =>
          !used.has(candidate) &&
          candidate.slice(0, candidate.indexOf(':')).trim().toLowerCase() === name.toLowerCase(),
      )
    // Oversigned names with no remaining instance contribute nothing.
    if (field === undefined) continue
    used.add(field)
    data += `${canonicalHeader(field)}\r\n`
  }
  data += canonicalHeader(dkimField.replace(/(;[ \t\r\n]*b=)[^;]*$/, '$1'))
  const signature = Uint8Array.from(atob(tags.get('b') ?? ''), (char) => char.charCodeAt(0))
  const bytes = new TextEncoder().encode(data)
  return tags.get('a') === 'ed25519-sha256'
    ? crypto.subtle.verify(
        { name: 'Ed25519' },
        publicKey,
        signature,
        await crypto.subtle.digest('SHA-256', bytes),
      )
    : crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, signature, bytes)
}

const createRsaKeyPair = async (modulusLength: number) => {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      hash: 'SHA-256',
      modulusLength,
      publicExponent: new Uint8Array([1, 0, 1]),
    },
    true,
    ['sign', 'verify'],
  )
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey)
  return { publicKey: keyPair.publicKey, privateKey: toPem('PRIVATE KEY', new Uint8Array(pkcs8)) }
}

describe('applyDkimSignature', () => {
  test('signs a message with a PKCS#8 private key', async () => {
    const privateKey = await createPkcs8Key()
    const result = await applyDkimSignature(createSampleMessage(), {
      domainName: 'example.com',
      keySelector: 'test',
      privateKey,
    })

    expect(result).toStartWith('DKIM-Signature: ')
    expect(result).toContain('d=example.com')
    expect(result).toContain('s=test')
    expect(result).toContain('a=rsa-sha256')
    expect(result).toContain('c=relaxed/relaxed')
    expect(result).toContain('h=From:To:Subject')
    expect(result).toContain('bh=')
    expect(result).toContain('b=')
    expect(result).toContain(CRLF + createSampleMessage())
  })

  test('signs a message with an Ed25519 private key (RFC 8463)', async () => {
    const privateKey = await createEd25519Pkcs8Key()
    const result = await applyDkimSignature(createSampleMessage(), {
      domainName: 'example.com',
      keySelector: 'ed25519-key',
      privateKey,
    })

    expect(result).toStartWith('DKIM-Signature: ')
    expect(result).toContain('d=example.com')
    expect(result).toContain('s=ed25519-key')
    expect(result).toContain('a=ed25519-sha256')
    expect(result).toContain('c=relaxed/relaxed')
    expect(result).toContain('h=From:To:Subject')
    expect(result).toContain('bh=')
    expect(result).toContain('b=')
  })

  test('Ed25519 signature verifies over the SHA-256 hash of the signed headers (RFC 8463)', async () => {
    const keyPair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
    const pkcs8 = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey)
    const result = await applyDkimSignature(createSampleMessage(), {
      domainName: 'example.com',
      keySelector: 'ed25519-key',
      privateKey: toPem('PRIVATE KEY', new Uint8Array(pkcs8)),
    })

    expect(await verifyDkim(result, keyPair.publicKey)).toBe(true)
  })

  test('folds a large RSA-4096 signature so no line exceeds 78 octets, and it still verifies', async () => {
    const { publicKey, privateKey } = await createRsaKeyPair(4096)
    const names = Array.from({ length: 13 }, (_, index) => `X-Long-Header-Name-${index}`)
    const message = `${names.map((name) => `${name}: v\r\n`).join('')}${createSampleMessage()}`
    const result = await applyDkimSignature(message, {
      domainName: 'example.com',
      keySelector: 'default',
      privateKey,
      headerFieldNames: ['From', 'To', ...names],
    })

    const dkimLines = result.slice(0, result.indexOf('\r\nX-Long')).split('\r\n')
    expect(Math.max(...dkimLines.map((line) => line.length))).toBeLessThanOrEqual(78)
    expect(await verifyDkim(result, publicKey)).toBe(true)
  })

  test('oversigning keeps the extra From in h= so a From added later breaks the signature', async () => {
    const { publicKey, privateKey } = await createRsaKeyPair(1024)
    const result = await applyDkimSignature(createSampleMessage(), {
      domainName: 'example.com',
      keySelector: 'default',
      privateKey,
      headerFieldNames: ['From', 'From', 'Subject'],
    })

    expect(result).toMatch(/h=From:\s*From:\s*Subject;/)
    expect(await verifyDkim(result, publicKey)).toBe(true)
    const tampered = result.replace(
      'From: sender@example.com',
      'From: attacker@evil.test\r\nFrom: sender@example.com',
    )
    expect(await verifyDkim(tampered, publicKey)).toBe(false)
  })

  test('signs with explicit algorithm: ed25519-sha256', async () => {
    const privateKey = await createEd25519Pkcs8Key()
    const result = await applyDkimSignature(createSampleMessage(), {
      algorithm: 'ed25519-sha256',
      domainName: 'example.com',
      keySelector: 'ed25519-key',
      privateKey,
    })

    expect(result).toContain('a=ed25519-sha256')
  })

  test('throws for unsupported algorithm', async () => {
    const privateKey = await createPkcs8Key()
    const result: unknown = Reflect.apply(applyDkimSignature, undefined, [
      createSampleMessage(),
      {
        algorithm: 'unknown-alg',
        domainName: 'example.com',
        keySelector: 'test',
        privateKey,
      },
    ])
    expect(await throwingRejection(Promise.resolve(result))).toThrow(
      "Invalid DKIM algorithm: unknown-alg. Expected 'rsa-sha256' or 'ed25519-sha256'.",
    )
  })

  test('throws when ed25519-sha256 is configured with RSA private key', async () => {
    const privateKey = await createPkcs8Key()
    expect(
      await throwingRejection(
        applyDkimSignature(createSampleMessage(), {
          algorithm: 'ed25519-sha256',
          domainName: 'example.com',
          keySelector: 'test',
          privateKey,
        }),
      ),
    ).toThrow("Configured DKIM algorithm 'ed25519-sha256' does not match RSA private key.")
  })

  test('throws when rsa-sha256 is configured with Ed25519 private key', async () => {
    const privateKey = await createEd25519Pkcs8Key()
    expect(
      await throwingRejection(
        applyDkimSignature(createSampleMessage(), {
          algorithm: 'rsa-sha256',
          domainName: 'example.com',
          keySelector: 'test',
          privateKey,
        }),
      ),
    ).toThrow("Configured DKIM algorithm 'rsa-sha256' does not match Ed25519 private key.")
  })

  test('uses custom headerFieldNames', async () => {
    const privateKey = await createPkcs8Key()
    const result = await applyDkimSignature(createSampleMessage(), {
      domainName: 'example.com',
      keySelector: 'test',
      headerFieldNames: ['From', 'Subject'],
      privateKey,
    })

    expect(result).toContain('h=From:Subject')
    expect(result).not.toContain('h=From:To:Subject')
  })

  test('skips fields listed in skipFields', async () => {
    const privateKey = await createPkcs8Key()
    const result = await applyDkimSignature(createSampleMessage(), {
      domainName: 'example.com',
      keySelector: 'test',
      privateKey,
      skipFields: ['To'],
    })

    expect(result).toContain('h=From:Subject')
  })

  test('handles multiline header folding', async () => {
    const privateKey = await createPkcs8Key()
    const message =
      'From: sender@example.com\r\nTo: recipient@example.com\r\nSubject: A very long\r\n subject line\r\n\r\nBody text'

    const result = await applyDkimSignature(message, {
      domainName: 'example.com',
      keySelector: 'test',
      privateKey,
    })

    expect(result).toStartWith('DKIM-Signature: ')
  })

  test('normalizes LF line endings to CRLF', async () => {
    const privateKey = await createPkcs8Key()
    const message =
      'From: sender@example.com\nTo: recipient@example.com\nSubject: Test\n\nHello world'

    const result = await applyDkimSignature(message, {
      domainName: 'example.com',
      keySelector: 'test',
      privateKey,
    })

    expect(result).toStartWith('DKIM-Signature: ')
    const afterSignature = result.slice(result.indexOf('\r\n') + 2)
    expect(afterSignature).not.toMatch(/(?<!\r)\n/)
  })

  test('canonicalizes body with trailing whitespace and blank lines', async () => {
    const privateKey = await createPkcs8Key()
    const message = 'From: sender@example.com\r\nSubject: Test\r\n\r\nHello   \r\nWorld\r\n\r\n\r\n'

    const result = await applyDkimSignature(message, {
      domainName: 'example.com',
      keySelector: 'test',
      privateKey,
    })

    expect(result).toStartWith('DKIM-Signature: ')
  })

  test('throws for invalid domainName', async () => {
    const privateKey = await createPkcs8Key()
    expect(
      await throwingRejection(
        applyDkimSignature(createSampleMessage(), {
          domainName: 'invalid domain',
          keySelector: 'test',
          privateKey,
        }),
      ),
    ).toThrow('Invalid DKIM domainName')
  })

  test('throws for invalid keySelector', async () => {
    const privateKey = await createPkcs8Key()
    expect(
      await throwingRejection(
        applyDkimSignature(createSampleMessage(), {
          domainName: 'example.com',
          keySelector: 'invalid selector',
          privateKey,
        }),
      ),
    ).toThrow('Invalid DKIM keySelector')
  })

  test('throws for invalid header field name', async () => {
    const privateKey = await createPkcs8Key()
    expect(
      await throwingRejection(
        applyDkimSignature(createSampleMessage(), {
          domainName: 'example.com',
          keySelector: 'test',
          headerFieldNames: ['Invalid Field'],
          privateKey,
        }),
      ),
    ).toThrow('Invalid DKIM header field name: Invalid Field')
  })

  test('throws for invalid header field name in skipFields', async () => {
    const privateKey = await createPkcs8Key()
    expect(
      await throwingRejection(
        applyDkimSignature(createSampleMessage(), {
          domainName: 'example.com',
          keySelector: 'test',
          skipFields: ['Invalid Field'],
          privateKey,
        }),
      ),
    ).toThrow('Invalid DKIM header field name: Invalid Field')
  })

  test('throws when no headers match for signing', async () => {
    const privateKey = await createPkcs8Key()
    expect(
      await throwingRejection(
        applyDkimSignature(createSampleMessage(), {
          domainName: 'example.com',
          keySelector: 'test',
          headerFieldNames: ['X-Nonexistent'],
          privateKey,
        }),
      ),
    ).toThrow('DKIM signing requires at least one signed header field.')
  })

  test('throws for message without header/body separator', async () => {
    const privateKey = await createPkcs8Key()
    expect(
      await throwingRejection(
        applyDkimSignature('no separator here', {
          domainName: 'example.com',
          keySelector: 'test',
          privateKey,
        }),
      ),
    ).toThrow('missing header/body separator')
  })

  test('throws for PEM without valid markers', async () => {
    expect(
      await throwingRejection(
        applyDkimSignature(createSampleMessage(), {
          domainName: 'example.com',
          keySelector: 'test',
          privateKey: 'not a pem',
        }),
      ),
    ).toThrow('expected PKCS#8 PRIVATE KEY or PKCS#1 RSA PRIVATE KEY PEM')
  })

  test('throws for PEM with invalid base64 data', async () => {
    expect(
      await throwingRejection(
        applyDkimSignature(createSampleMessage(), {
          domainName: 'example.com',
          keySelector: 'test',
          privateKey: '-----BEGIN PRIVATE KEY-----\n!!!invalid!!!\n-----END PRIVATE KEY-----',
        }),
      ),
    ).toThrow('Invalid DKIM private key')
  })

  test('handles duplicate headers by signing them in reverse order', async () => {
    const privateKey = await createPkcs8Key()
    const message =
      'From: first@example.com\r\nFrom: second@example.com\r\nTo: recipient@example.com\r\nSubject: Test\r\n\r\nBody'

    const result = await applyDkimSignature(message, {
      domainName: 'example.com',
      keySelector: 'test',
      headerFieldNames: ['From', 'From'],
      privateKey,
    })

    expect(result).toStartWith('DKIM-Signature: ')
    expect(result).toContain('h=From:From')
  })

  test('handles empty body', async () => {
    const privateKey = await createPkcs8Key()
    const message = 'From: sender@example.com\r\nSubject: Test\r\n\r\n'

    const result = await applyDkimSignature(message, {
      domainName: 'example.com',
      keySelector: 'test',
      privateKey,
    })

    expect(result).toStartWith('DKIM-Signature: ')
    expect(result).toContain('bh=47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=')
  })
})
