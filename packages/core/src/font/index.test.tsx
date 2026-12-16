import { describe, expect, test } from 'bun:test'

import { Body, Font, Head, Html, render } from '../index'
import { renderFontStyleTag } from './index'

describe('Font', () => {
  test('renders global font-family rule with fallbacks', async () => {
    const { html } = await render(
      <Html>
        <Head>
          <Font fontFamily="Roboto" fallbackFontFamily={['Verdana', 'sans-serif']} />
        </Head>
        <Body>
          <p>Hello</p>
        </Body>
      </Html>,
    )

    expect(html).toContain(
      "<style data-hono-email-head=\"true\">* { font-family: 'Roboto', 'Verdana', sans-serif; }</style>",
    )
  })

  test('renders @font-face when webFont is provided', async () => {
    const { html } = await render(
      <Html>
        <Head>
          <Font
            fontFamily="Roboto"
            fallbackFontFamily="Verdana"
            fontWeight={400}
            fontStyle="normal"
            webFont={{
              url: 'https://fonts.gstatic.com/s/roboto/v27/roboto.woff2',
              format: 'woff2',
            }}
          />
        </Head>
        <Body>
          <p>Hello</p>
        </Body>
      </Html>,
      { strict: false },
    )

    expect(html).toContain("@font-face {font-family: 'Roboto';")
    expect(html).toContain(
      "src: url('https://fonts.gstatic.com/s/roboto/v27/roboto.woff2') format('woff2');",
    )
    expect(html).toContain("mso-font-alt: 'Verdana';")
    expect(html).toContain("* { font-family: 'Roboto', 'Verdana'; }")
  })

  test('escapes font css values so they cannot break out of the style tag', async () => {
    const { html } = await render(
      <Html>
        <Head>
          <Font
            fontFamily={'Bad</style><script>alert(1)</script>'}
            fallbackFontFamily="sans-serif"
            webFont={{
              url: "https://example.com/font.woff2');}</style><script>alert(1)</script>",
              format: 'woff2',
            }}
          />
        </Head>
        <Body>
          <p>Hello</p>
        </Body>
      </Html>,
      { strict: false },
    )

    expect(html).not.toContain('<script')
    expect(html).not.toContain('</style><script')
    expect(html).toContain('Bad\\3C /style\\3E \\3C script\\3E alert(1)\\3C /script\\3E')
    expect(html).toContain("src: url('https://example.com/font.woff2\\');}")
    expect(html).toContain('\\3C /style\\3E \\3C script\\3E alert(1)\\3C /script\\3E')
  })

  test('moves Font styles from the body to the head in strict mode', async () => {
    const { html } = await render(
      <Html>
        <Body>
          <Font fontFamily="Inter" fallbackFontFamily="sans-serif" />
        </Body>
      </Html>,
    )
    expect(html).toMatch(/<head>.*<style[^>]*>.*Inter.*<\/style>.*<\/head>/s)
    expect(html).not.toMatch(/<body[^>]*>.*<style/s)
  })

  test.each([0, -100, 1001])('rejects fontWeight %p outside the CSS range', (fontWeight) => {
    expect(() =>
      renderFontStyleTag({ fallbackFontFamily: 'Arial', fontFamily: 'Inter', fontWeight }),
    ).toThrow('Invalid Font fontWeight.')
  })

  test.each([1, 450.5, 1000])('accepts fontWeight %p', (fontWeight) => {
    expect(
      String(
        renderFontStyleTag({
          fallbackFontFamily: 'Arial',
          fontFamily: 'Inter',
          fontWeight,
          webFont: { format: 'woff2', url: 'https://a.test/f.woff2' },
        }),
      ),
    ).toContain(`font-weight: ${fontWeight};`)
  })

  test('names a web font with a string even when it matches a generic family', () => {
    const css = String(
      renderFontStyleTag({
        fallbackFontFamily: 'serif',
        fontFamily: 'system-ui',
        webFont: { format: 'woff2', url: 'https://a.test/f.woff2' },
      }),
    )
    expect(css).toContain("@font-face {font-family: 'system-ui';")
    expect(css).toContain("* { font-family: 'system-ui', serif; }")
  })

  test('keeps a generic family unquoted without a web font', () => {
    expect(
      String(renderFontStyleTag({ fallbackFontFamily: 'serif', fontFamily: 'system-ui' })),
    ).toContain('* { font-family: system-ui, serif; }')
  })
})
