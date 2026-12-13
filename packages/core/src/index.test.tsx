import { describe, expect, test } from 'bun:test'

import { throwingRejection, rejection } from '../../../test-utils/promise'
import {
  Body,
  Conditional,
  Container,
  Head,
  Heading,
  Html,
  LinkButton,
  Preview,
  Tailwind,
  Text,
  buildTailwindArtifactFromCss,
  render,
} from './index'

describe('render', () => {
  // Mirrors the README Quick Start: the library's own defaults must pass its own strict mode.
  test('renders the README welcome email with no warnings and clean plain text', async () => {
    const result = await render(
      <Html lang="en">
        <Head>
          <title>Welcome</title>
        </Head>
        <Preview>Your account is ready.</Preview>
        <Body style={{ backgroundColor: '#f6f9fc', color: '#1f2937' }}>
          <Container style={{ maxWidth: '560px', margin: '0 auto', padding: '24px' }}>
            <Heading as="h1">Welcome</Heading>
            <Text>Thanks for signing up.</Text>
            <LinkButton href="https://example.com/start">Get started</LinkButton>
          </Container>
        </Body>
      </Html>,
      { onWarning: 'error' },
    )

    expect(result.warnings).toEqual([])
    expect(result.text).toBe(
      'WELCOME\n\nThanks for signing up.\n\nGet started (https://example.com/start)',
    )
  })

  test('returns HTML and plain text by default', async () => {
    const result = await render(
      <html>
        <body>
          <h1>Welcome</h1>
          <p>Hello world</p>
        </body>
      </html>,
      { doctype: false },
    )

    expect(result).toEqual({
      html: '<html><body><h1>Welcome</h1><p>Hello world</p></body></html>',
      text: 'WELCOME\n\nHello world',
      warnings: [],
    })
  })

  test('prepends an HTML5 doctype by default', async () => {
    const { html } = await render(
      <html>
        <body>Hello</body>
      </html>,
    )

    expect(html).toStartWith('<!DOCTYPE html>')
    expect(html).toContain('<body>Hello</body>')
  })

  test('omits the doctype when disabled', async () => {
    const { html } = await render(
      <html>
        <body>Hello</body>
      </html>,
      { doctype: false },
    )

    expect(html).toBe('<html><body>Hello</body></html>')
  })

  test('awaits async components', async () => {
    const AsyncMessage = async () => {
      await Promise.resolve()
      return <p>Done</p>
    }

    const { html } = await render(
      <html>
        <body>
          <AsyncMessage />
        </body>
      </html>,
    )

    expect(html).toContain('<p>Done</p>')
  })

  test.each([false, true])('rejects component failures (async: %p)', async (isAsync) => {
    const error = new Error('Email render failed')
    const Broken = (): never => {
      throw error
    }
    const AsyncBroken = async (): Promise<never> => {
      await Promise.resolve()
      throw error
    }

    expect(await rejection(render(isAsync ? <AsyncBroken /> : <Broken />))).toBe(error)
  })

  test.each([false, true])('rejects failures inside Conditional (async: %p)', async (isAsync) => {
    const error = new Error('Conditional render failed')
    const Broken = (): never => {
      throw error
    }
    const AsyncBroken = async (): Promise<never> => {
      await Promise.resolve()
      throw error
    }

    expect(
      await rejection(render(<Conditional>{isAsync ? <AsyncBroken /> : <Broken />}</Conditional>)),
    ).toBe(error)
  })

  test('rejects Tailwind classes missing from the build artifact', async () => {
    const artifact = buildTailwindArtifactFromCss({ css: '.known { color: #123456; }' })

    expect(
      await throwingRejection(
        render(
          <Tailwind artifact={artifact}>
            <p className="missing">Draft</p>
          </Tailwind>,
        ),
      ),
    ).toThrow("Tailwind class 'missing' is missing from the build artifact.")
  })

  describe('warnings', () => {
    const WithWarning = () => (
      <html>
        <body>
          <p style={{ flexDirection: 'column' }}>Hello</p>
        </body>
      </html>
    )

    test('collects compatibility warnings on the result', async () => {
      const { warnings } = await render(<WithWarning />, { onWarning: 'silent' })

      expect(warnings.length).toBeGreaterThan(0)
      expect(warnings.some((warning) => warning.includes("'flex-direction'"))).toBe(true)
    })

    test('throws when onWarning is "error"', async () => {
      expect(await throwingRejection(render(<WithWarning />, { onWarning: 'error' }))).toThrow(
        'email warning(s)',
      )
    })

    test('routes each warning to a callback', async () => {
      const collected: string[] = []
      const { warnings } = await render(<WithWarning />, {
        onWarning: (warning) => collected.push(warning),
      })

      expect(collected).toEqual(warnings)
    })

    test('returns no warnings for compatible markup', async () => {
      const { warnings } = await render(
        <html>
          <body>
            <p>Hello</p>
          </body>
        </html>,
        { onWarning: 'silent' },
      )

      expect(warnings).toEqual([])
    })
  })
})
