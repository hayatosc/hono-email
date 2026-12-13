import { describe, expect, test } from 'bun:test'

import { CloudflareEmailAdapter } from './adapter'
import { RESTConnector, type CloudflareEmailFetch } from './rest'

const message = {
  from: 'sender@example.com',
  html: '<p>Hello</p>',
  subject: 'Hello',
  text: 'Hello',
  to: 'to@example.com',
}

const sendWith = (fetch: CloudflareEmailFetch) =>
  CloudflareEmailAdapter({
    connector: RESTConnector({ accountId: 'account', apiToken: 'token', fetch }),
  }).send(message)

const bodyThatBreaks = (status: number) =>
  new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"succ'))
        controller.error(new TypeError('socket hang up'))
      },
    }),
    { status },
  )

describe('RESTConnector', () => {
  test('treats a 2xx whose body cannot be read as permanent, since Cloudflare may have accepted', async () => {
    const receipt = await sendWith(async () => bodyThatBreaks(200))

    expect(receipt).toMatchObject({ successful: false, permanent: true, code: 200 })
  })

  test('keeps an unreadable 503 body transient', async () => {
    const receipt = await sendWith(async () => bodyThatBreaks(503))

    expect(receipt).toMatchObject({ successful: false, permanent: false, code: 503 })
  })

  test('treats invalid JSON after a 2xx as permanent', async () => {
    const receipt = await sendWith(async () => new Response('<html>', { status: 200 }))

    expect(receipt).toMatchObject({ successful: false, permanent: true })
  })
})
