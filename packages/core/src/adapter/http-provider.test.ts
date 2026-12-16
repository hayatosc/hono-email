import { describe, expect, test } from 'bun:test'

import type { EmailMessage } from '../index'
import { sendHttpProviderEmail, type HttpProvider } from './http-provider'

const message: EmailMessage = {
  from: 'sender@example.com',
  to: 'to@example.com',
  subject: 'Hi',
  html: '<p>Hi</p>',
  text: 'Hi',
}

const fakeProvider = (
  response: Response,
  overrides: Partial<HttpProvider<string>> = {},
): {
  provider: HttpProvider<string>
  requests: { url: string; headers: Record<string, string> }[]
} => {
  const requests: { url: string; headers: Record<string, string> }[] = []
  const provider: HttpProvider<string> = {
    name: 'Fake',
    defaultApiBaseUrl: 'https://api.example.com/',
    options: {
      retry: false,
      fetch: async (url, init) => {
        requests.push({ url, headers: init.headers })
        return response
      },
    },
    buildRequest: async () => ({ path: '/send', body: '{}', headers: { 'X-Key': 'k' } }),
    readResponse: (res, data) =>
      res.ok && typeof data === 'object' && data !== null && 'id' in data
        ? { accepted: true, messageId: String(data.id), response: 'ok' }
        : { accepted: false, errorMessages: ['rejected'], unconfirmed: res.ok },
    ...overrides,
  }
  return { provider, requests }
}

describe('sendHttpProviderEmail', () => {
  test('posts to the joined URL and returns the provider message id', async () => {
    const { provider, requests } = fakeProvider(Response.json({ id: 'm1' }))
    const receipt = await sendHttpProviderEmail(provider, message)

    expect(receipt).toMatchObject({
      successful: true,
      messageId: 'm1',
      accepted: ['to@example.com'],
    })
    expect(requests).toEqual([
      {
        url: 'https://api.example.com/send',
        headers: { 'User-Agent': 'hono-email', 'X-Key': 'k' },
      },
    ])
  })

  test('treats an unconfirmed 2xx as a permanent failure so it is not resent', async () => {
    const { provider } = fakeProvider(new Response('<html>', { status: 200 }))
    const receipt = await sendHttpProviderEmail(provider, message)

    expect(receipt).toMatchObject({ successful: false, permanent: true, category: 'provider' })
  })

  test('keeps a 503 transient and reports Retry-After', async () => {
    const { provider } = fakeProvider(
      new Response('busy', { status: 503, headers: { 'retry-after': '2' } }),
    )
    const receipt = await sendHttpProviderEmail(provider, message)

    expect(receipt).toMatchObject({ successful: false, permanent: false, retryAfterMs: 2000 })
  })

  test('returns validation failures without sending', async () => {
    const { provider, requests } = fakeProvider(Response.json({ id: 'm1' }), {
      validate: () => 'bad key',
    })
    const receipt = await sendHttpProviderEmail(provider, message)

    expect(receipt).toMatchObject({
      successful: false,
      permanent: true,
      errorMessages: ['bad key'],
    })
    expect(requests).toEqual([])
  })
})
