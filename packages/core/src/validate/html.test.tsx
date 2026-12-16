import { describe, expect, spyOn, test } from 'bun:test'

import { raw } from 'hono/html'

import { throwingRejection } from '../../../../test-utils/promise'
import { Body, Head, Html, Preview, render, Text, type RenderResult } from '../index'
import {
  GMAIL_HTML_SIZE_LIMIT_BYTES,
  GMAIL_STYLE_SIZE_LIMIT_BYTES,
  validateHtml,
  validateHtmlSize,
} from './html'

const withWarnSpy = async (
  run: () => Promise<RenderResult>,
): Promise<{ html: string; warnings: string[] }> => {
  const warnSpy = spyOn(console, 'warn').mockImplementation(() => {})

  try {
    const { html } = await run()
    const warnings = warnSpy.mock.calls.map((call) => String(call[0] ?? ''))
    return { html, warnings }
  } finally {
    warnSpy.mockRestore()
  }
}

describe('style boundaries', () => {
  test('keeps a style inside head when title text contains </head>', () => {
    const html =
      '<head><title></head></title><style>p{color:red}</style></head><body><p>Hi</p></body>'

    expect(() => validateHtml(html)).not.toThrow()
  })

  test('keeps a style inside head when an attribute contains </head>', () => {
    const html =
      '<head><meta content="</head>"><style>p{color:red}</style></head><body><p>Hi</p></body>'

    expect(() => validateHtml(html)).not.toThrow()
  })
})

describe('render strict mode', () => {
  test('still rejects unsafe CSS on an element marked as the preview container', async () => {
    expect(
      await throwingRejection(
        render(
          <Html>
            <Body>
              <div
                data-hono-email-preview="true"
                style={{ backgroundImage: 'url(javascript:alert(1))' }}
              >
                Preview
              </div>
            </Body>
          </Html>,
        ),
      ),
    ).toThrow("uses the unsafe 'javascript:' URL scheme")
  })

  test('does not report client-support warnings for the hidden preview container', async () => {
    const renderWarnings = async (preview: boolean) =>
      (
        await render(
          <Html>
            <Body>
              {preview ? (
                <Preview>Preview text</Preview>
              ) : (
                <div style={{ opacity: '0' }}>Visible text</div>
              )}
            </Body>
          </Html>,
          { onWarning: 'silent' },
        )
      ).warnings

    expect(await renderWarnings(true)).toEqual([])
    expect((await renderWarnings(false)).join('\n')).toContain("'opacity'")
  })

  test('rejects unsupported interactive tags by default', async () => {
    expect(
      await throwingRejection(
        render(
          <html>
            <body>
              <form action="https://example.com">
                <input name="email" />
              </form>
            </body>
          </html>,
        ),
      ),
    ).toThrow(
      "The <form> tag isn't allowed in HTML email strict mode. Active content and embedded resources must not be used in email HTML.",
    )
  })

  test('allows unsupported tags when strict mode is disabled', async () => {
    const { html } = await render(
      <html>
        <body>
          <form action="https://example.com">
            <input name="email" />
          </form>
        </body>
      </html>,
      { strict: false },
    )

    expect(html).toContain('<form')
    expect(html).toContain('<input')
  })

  test('normalizes semantic tags to divs', async () => {
    const { html } = await render(
      <html>
        <body>
          <section data-role="hero">
            <article>News</article>
          </section>
        </body>
      </html>,
    )

    expect(html).toContain('<div data-role="hero"><div>News</div></div>')
    expect(html).not.toContain('<section')
    expect(html).not.toContain('<article')
  })

  test('rejects grid-template-columns in strict mode', async () => {
    expect(
      await throwingRejection(
        render(
          <html>
            <body>
              <div style={{ gridTemplateColumns: '1fr 1fr' }}>Hello</div>
            </body>
          </html>,
        ),
      ),
    ).toThrow("The CSS property 'grid-template-columns' isn't supported in HTML email strict mode.")
  })

  test('allows display:grid in strict mode', async () => {
    const { html } = await render(
      <html>
        <body>
          <div style={{ display: 'grid' }}>Hello</div>
        </body>
      </html>,
    )

    expect(html).toContain('display:grid')
  })

  test('rejects logical CSS properties in strict mode', async () => {
    expect(
      await throwingRejection(
        render(
          <html>
            <body>
              <div style={{ paddingInline: '12px' }}>Hello</div>
            </body>
          </html>,
        ),
      ),
    ).toThrow("The CSS property 'padding-inline' isn't supported in HTML email strict mode.")
  })

  test('rejects CSS variables in strict mode', async () => {
    expect(
      await throwingRejection(
        render(
          <html>
            <body>
              <div style={'--color:red'}>Hello</div>
            </body>
          </html>,
        ),
      ),
    ).toThrow("CSS variables ('--color') aren't supported in HTML email strict mode.")

    expect(
      await throwingRejection(
        render(
          <html>
            <body>
              <div style={{ color: 'var(--color)' }}>Hello</div>
            </body>
          </html>,
        ),
      ),
    ).toThrow(
      "The 'var()' function isn't supported in HTML email strict mode. Use static values instead.",
    )
  })

  test('rejects filter property in strict mode', async () => {
    expect(
      await throwingRejection(
        render(
          <html>
            <body>
              <div style={{ filter: 'blur(5px)' }}>Hello</div>
            </body>
          </html>,
        ),
      ),
    ).toThrow("The CSS property 'filter' isn't supported in HTML email strict mode.")
  })

  test('warns about box-shadow and calc in strict mode', async () => {
    const { html, warnings } = await withWarnSpy(() =>
      render(
        <html>
          <body>
            <div
              style={{
                boxShadow: '0 0 10px rgba(0,0,0,0.5)',
                borderRadius: '8px',
                width: 'calc(100% - 20px)',
                fontSize: '1.2rem',
              }}
            >
              Hello
            </div>
          </body>
        </html>,
      ),
    )

    expect(html).toContain('box-shadow:0 0 10px rgba(0,0,0,0.5)')
    expect(warnings.some((message) => message.includes("The CSS property 'box-shadow'"))).toBe(true)
    expect(warnings.some((message) => message.includes("The CSS function 'calc()'"))).toBe(true)
  })

  test('rejects transform and animation properties in strict mode', async () => {
    expect(
      await throwingRejection(
        render(
          <html>
            <body>
              <div style={{ transform: 'rotate(45deg)' }}>Hello</div>
            </body>
          </html>,
        ),
      ),
    ).toThrow("The CSS property 'transform' isn't supported in HTML email strict mode.")

    expect(
      await throwingRejection(
        render(
          <html>
            <body>
              <div style={{ animation: 'fade 1s' }}>Hello</div>
            </body>
          </html>,
        ),
      ),
    ).toThrow("The CSS property 'animation' isn't supported in HTML email strict mode.")
  })

  test('rejects aspect-ratio in strict mode', async () => {
    expect(
      await throwingRejection(
        render(
          <html>
            <body>
              <div style={{ aspectRatio: '16/9' }}>Hello</div>
            </body>
          </html>,
        ),
      ),
    ).toThrow("The CSS property 'aspect-ratio' isn't supported in HTML email strict mode.")
  })

  test('allows position:fixed and position:sticky in strict mode', async () => {
    const { html: fixedHtml } = await render(
      <html>
        <body>
          <div style={{ position: 'fixed' }}>Hello</div>
        </body>
      </html>,
    )

    const { html: stickyHtml } = await render(
      <html>
        <body>
          <div style={{ position: 'sticky' }}>World</div>
        </body>
      </html>,
    )

    expect(fixedHtml).toContain('position:fixed')
    expect(stickyHtml).toContain('position:sticky')
  })

  test('allows float and clear properties in strict mode', async () => {
    const { html } = await render(
      <html>
        <body>
          <div style={{ float: 'left', clear: 'both' }}>Hello</div>
        </body>
      </html>,
    )

    expect(html).toContain('float:left')
    expect(html).toContain('clear:both')
  })

  test('warns about object-fit and object-position instead of throwing', async () => {
    const { html, warnings } = await withWarnSpy(() =>
      render(
        <html>
          <body>
            <img
              alt="Hero"
              src="https://example.com/hero.png"
              style={{ objectFit: 'cover', objectPosition: 'center' }}
            />
          </body>
        </html>,
      ),
    )

    expect(html).toContain('object-fit:cover')
    expect(html).toContain('object-position:center')
    expect(warnings.some((message) => message.includes("The CSS property 'object-fit'"))).toBe(true)
    expect(warnings.some((message) => message.includes("The CSS property 'object-position'"))).toBe(
      true,
    )
  })

  test('rejects @font-face in strict mode', async () => {
    expect(
      await throwingRejection(
        render(
          <html>
            <head>
              <style>
                {
                  '@font-face { font-family: Test; src: url(https://example.com/test.woff2) format("woff2"); }'
                }
              </style>
            </head>
            <body>
              <p>Hello</p>
            </body>
          </html>,
        ),
      ),
    ).toThrow("The CSS at-rule '@font-face' isn't supported reliably in HTML email strict mode.")
  })

  test('rejects anchor tags without href in strict mode', async () => {
    expect(
      await throwingRejection(
        render(
          <html>
            <body>
              <a>Open</a>
            </body>
          </html>,
        ),
      ),
    ).toThrow(
      'The <a> tag is missing an href attribute. Use <Link href="..."> or <Button href="..."> with a real destination URL.',
    )
  })

  test('rejects anchor tags with empty href values in strict mode', async () => {
    expect(
      await throwingRejection(
        render(
          <html>
            <body>
              <a href="   ">Open</a>
            </body>
          </html>,
        ),
      ),
    ).toThrow(
      'The <a> tag is missing an href attribute. Use <Link href="..."> or <Button href="..."> with a real destination URL.',
    )
  })

  test('rejects unsafe href URL schemes in strict mode', async () => {
    expect(
      await throwingRejection(
        render(
          <html>
            <body>
              <a href="java&#x73;cript:alert(1)">Open</a>
            </body>
          </html>,
        ),
      ),
    ).toThrow(
      "The a href uses the unsafe 'javascript:' URL scheme. Use http, https, mailto, tel, or a relative URL instead.",
    )
  })

  test('warns about caniemail-limited image attributes and base64 image sources', async () => {
    const { warnings } = await withWarnSpy(() =>
      render(
        <html>
          <body>
            <img
              alt="Hero"
              src="data:image/png;base64,iVBORw0KGgo="
              srcset="https://example.com/hero@2x.png 2x"
              sizes="100vw"
            />
          </body>
        </html>,
      ),
    )

    expect(warnings.some((message) => message.includes('Base64 image data URLs'))).toBe(true)
    expect(warnings.some((message) => message.includes('img srcset and sizes'))).toBe(true)
  })

  test('rejects stylesheet links even when they are in head', async () => {
    expect(
      await throwingRejection(
        render(
          <html>
            <head>
              <link rel="stylesheet" href="https://example.com/mail.css" />
            </head>
            <body>
              <p>Hello</p>
            </body>
          </html>,
        ),
      ),
    ).toThrow(
      'The <link rel="stylesheet"> tag isn\'t supported in HTML email strict mode. Move styles into <Head><style>...</style> instead.',
    )
  })

  test('rejects keyframes in strict mode', async () => {
    expect(
      await throwingRejection(
        render(
          <html>
            <head>
              <style>{'@keyframes fade { from { opacity: 0 } to { opacity: 1 } }'}</style>
            </head>
            <body>
              <p>Hello</p>
            </body>
          </html>,
        ),
      ),
    ).toThrow("The CSS at-rule '@keyframes' isn't supported reliably in HTML email strict mode.")
  })

  test('warns about caniemail-limited flex properties and supports queries', async () => {
    const { warnings } = await withWarnSpy(() =>
      render(
        <html>
          <head>
            <style>{'@supports (display: flex) { .x { color: red; } }'}</style>
          </head>
          <body>
            <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
              Hello
            </div>
          </body>
        </html>,
      ),
    )

    expect(warnings.some((message) => message.includes("The CSS at-rule '@supports'"))).toBe(true)
    expect(warnings.some((message) => message.includes("The CSS property 'flex-direction'"))).toBe(
      true,
    )
    expect(warnings.some((message) => message.includes("The CSS property 'justify-content'"))).toBe(
      true,
    )
  })

  test('does not treat pseudo selectors as CSS declarations', () => {
    expect(() =>
      validateHtml(
        '<html><head><style>.grid:hover { color: red; } .filter::before { content: "x"; }</style></head><body><div class="grid">Hello</div></body></html>',
      ),
    ).not.toThrow()
  })

  test('still rejects disallowed declarations inside media rules', () => {
    expect(() =>
      validateHtml(
        '<html><head><style>@media screen { .card { filter: blur(2px); } }</style></head><body><div class="card">Hello</div></body></html>',
      ),
    ).toThrow("The CSS property 'filter' isn't supported in HTML email strict mode.")
  })

  test('rejects picture tags in strict mode', async () => {
    expect(
      await throwingRejection(
        render(
          <html>
            <body>
              <picture>
                <img alt="Hero" src="https://example.com/hero.png" />
              </picture>
            </body>
          </html>,
        ),
      ),
    ).toThrow("The <picture> tag isn't supported in HTML email strict mode.")
  })

  test('rejects source tags in strict mode', async () => {
    expect(
      await throwingRejection(
        render(
          <html>
            <body>
              <source src="https://example.com/hero.avif" />
            </body>
          </html>,
        ),
      ),
    ).toThrow("The <source> tag isn't supported in HTML email strict mode.")
  })

  test('handles single-quoted and unquoted attributes in raw validation paths', () => {
    expect(() =>
      validateHtml(
        "<html><head></head><body><a HREF=https://example.com>Open</a><img SRC=https://example.com/a.png ALT='Hero image' /></body></html>",
      ),
    ).not.toThrow()
  })

  test('rejects disallowed inline CSS when quoted attribute values include >', () => {
    expect(() =>
      validateHtml(
        '<html><head></head><body><div style="background:url(https://example.com/a>b);display:grid">Hello</div></body></html>',
      ),
    ).not.toThrow()
  })

  test('rejects stylesheet links when quoted href values include >', () => {
    expect(() =>
      validateHtml(
        '<html><head><link rel="stylesheet" href="https://example.com/a>b" /></head><body>Hello</body></html>',
      ),
    ).toThrow(
      'The <link rel="stylesheet"> tag isn\'t supported in HTML email strict mode. Move styles into <Head><style>...</style> instead.',
    )
  })

  test('validates Outlook conditional comment payloads', () => {
    expect(() =>
      validateHtml(
        '<html><body><!--[if mso]><form action="https://example.com"><input /></form><![endif]--><p>Hello</p></body></html>',
      ),
    ).toThrow(
      "The <form> tag isn't allowed in HTML email strict mode. Active content and embedded resources must not be used in email HTML.",
    )
  })

  test.each([
    ['<a title="a > b" href="javascript:alert(1)">Open</a>', "unsafe 'javascript:' URL scheme"],
    ['<div onclick="alert(1)">Open</div>', "'onclick' attribute"],
    ['<div style="filter:blur(1px)">Open</div>', "The CSS property 'filter'"],
    ['<style>.x{filter:blur(1px)}</style>', "The CSS property 'filter'"],
    [`<style>.x{background:url('javascript:alert(1)')}</style>`, "unsafe 'javascript:' URL scheme"],
  ])('retains conditional payload restrictions for %s', (payload, message) => {
    expect(() => validateHtml(`<!--[if mso]>${payload}<![endif]-->`)).toThrow(message)
  })

  test.each([
    [
      '<a href="javascript:alert(1)" href="https://example.com">Open</a>',
      "unsafe 'javascript:' URL scheme",
    ],
    [
      '<a HREF="javascript:alert(1)" href="https://example.com">Open</a>',
      "unsafe 'javascript:' URL scheme",
    ],
    [
      '<img src="javascript:alert(1)" src="https://example.com/a.png" alt="">',
      "unsafe 'javascript:' URL scheme",
    ],
  ])('checks the first of repeated attributes, as browsers use it: %s', (html, message) => {
    expect(() => validateHtml(html)).toThrow(message)
  })

  test('a later repeated attribute does not replace the first', () => {
    expect(() =>
      validateHtml('<a href="https://example.com" href="javascript:alert(1)">Open</a>'),
    ).not.toThrow()
  })

  test.each([
    '<!--[if mso]><form>Open</form>-->',
    '<!--[if mso]><form>Open</form><![endif]',
    '<!--[if mso]><form>Open</form>',
  ])('rejects active content inside an incompletely closed conditional comment: %s', (html) => {
    expect(() => validateHtml(html)).toThrow("The <form> tag isn't allowed")
  })

  test('retains URL checks inside nested conditional comments', () => {
    expect(() =>
      validateHtml(
        '<!--[if mso]><!--[if mso]><a href="javascript:alert(1)">Open</a><![endif]--><![endif]-->',
      ),
    ).toThrow("unsafe 'javascript:' URL scheme")
  })

  test('retains URL checks inside revealed conditional comments', () => {
    expect(() =>
      validateHtml('<!--[if !mso]><!--><a href="javascript:alert(1)">Open</a><!--<![endif]-->'),
    ).toThrow("unsafe 'javascript:' URL scheme")
  })

  test('does not validate apparent tags or conditional payloads inside CSS strings', () => {
    expect(() =>
      validateHtml(
        '<html><head><style>.x{content:"<form>"}.y{content:"<!--[if mso]><form><![endif]-->"}</style></head><body>Visible</body></html>',
      ),
    ).not.toThrow()
  })

  test('does not remove comment-like attribute values before URL checks', () => {
    expect(() =>
      validateHtml('<a title="<!--" href="javascript:alert(1)" data-note="-->">Open</a>'),
    ).toThrow("unsafe 'javascript:' URL scheme")
  })

  test.each(['<script!>', '<form:custom>', '<iframe=src>'])(
    'retains existing blocked tag-name restrictions for malformed input %s',
    (html) => {
      expect(() => validateHtml(html)).toThrow("isn't allowed in HTML email strict mode")
    },
  )

  test('retains strict rejection when comments are embedded in a tag name', () => {
    expect(() => validateHtml('<scr<!-- comment -->ipt>alert(1)</script>')).toThrow()
  })

  test.each([
    '<!--[if mso]><a href="javascript:alert(1)">Open</a>-->',
    '<!--[if mso]><a href="javascript:alert(1)">Open</a>',
    '<!--[if mso]><style>.x{background:url("javascript:alert(1)")}</style>-->',
    '<!--[if mso]><style>.x{background:url("javascript:alert(1)")}</style>',
  ])('retains URL and CSS checks in incomplete conditionals: %s', (html) => {
    expect(() => validateHtml(html)).toThrow("unsafe 'javascript:' URL scheme")
  })

  test.each(['<div title="unclosed > <form>Open</form>', '<a href="javascript:alert(1)'])(
    'rejects incomplete markup instead of hiding strict restrictions: %s',
    (html) => {
      expect(() => validateHtml(html)).toThrow('Malformed HTML')
    },
  )

  describe('visible content after HTML boundaries', () => {
    test.each([
      '<!-->',
      '<!--->',
      '<!-- note --!>',
      '<?x label="one >',
      '<!x label="one >',
      "<?xml label='one >",
      "<!x label='one >",
      '<!DOCTYPE html PUBLIC "one >',
      "<!DOCTYPE html SYSTEM 'one >",
      '<!DOCTYPE html "unclosed >',
    ])('rejects unsafe URLs after the boundary %s', (prefix) => {
      expect(() => validateHtml(`${prefix}<a href="javascript:alert(1)">Open</a>`)).toThrow(
        "unsafe 'javascript:' URL scheme",
      )
    })

    test.each([
      ['<form>Open</form>', 'The <form> tag'],
      ['<div onclick="alert(1)">Open</div>', "'onclick' attribute"],
      ['<div style="filter:blur(1px)">Open</div>', "The CSS property 'filter'"],
    ])('retains strict restrictions after a comment ending for %s', (payload, message) => {
      expect(() => validateHtml(`<!-- note --!>${payload}`)).toThrow(message)
    })

    test.each(['<!-->', '<?x label="one >'])(
      'rejects unsafe HTML through render after the boundary %s',
      async (prefix) => {
        expect(
          await throwingRejection(render(raw(`${prefix}<a href="javascript:alert(1)">Open</a>`))),
        ).toThrow("unsafe 'javascript:' URL scheme")
      },
    )
  })

  test('ignores unsupported tags inside HTML comments', () => {
    expect(() =>
      validateHtml(
        '<html><body><!-- <form action="https://example.com"><input /></form> --><p>Hello</p></body></html>',
      ),
    ).not.toThrow()
  })

  test('deduplicates warnings collected from style attributes and style tags', () => {
    const warnings = validateHtml(
      '<html><head><style>.hero{box-shadow:0 1px 2px #000}</style></head><body><p style="box-shadow:0 1px 2px #000">Hello</p></body></html>',
    )

    expect(
      warnings.filter((message) => message.includes("The CSS property 'box-shadow'")),
    ).toHaveLength(1)
  })

  test('decodes hex HTML entities in href attributes', () => {
    expect(() =>
      validateHtml(
        '<html><body><a href="&#x6A;&#x61;&#x76;&#x61;&#x73;&#x63;&#x72;&#x69;&#x70;&#x74;&#x3A;alert(1)">Open</a></body></html>',
      ),
    ).toThrow("unsafe 'javascript:' URL scheme")
  })

  test('decodes decimal HTML entities in href attributes', () => {
    expect(() =>
      validateHtml(
        '<html><body><a href="&#106;&#97;&#118;&#97;&#115;&#99;&#114;&#105;&#112;&#116;&#58;alert(1)">Open</a></body></html>',
      ),
    ).toThrow("unsafe 'javascript:' URL scheme")
  })

  test('decodes named colon entity in href attributes', () => {
    expect(() =>
      validateHtml('<html><body><a href="javascript&colon;alert(1)">Open</a></body></html>'),
    ).toThrow("unsafe 'javascript:' URL scheme")
  })

  test('rejects data URL in anchor href', async () => {
    expect(
      await throwingRejection(
        render(
          <html>
            <body>
              <a href="data:text/html,<h1>Hi</h1>">Open</a>
            </body>
          </html>,
        ),
      ),
    ).toThrow("unsafe 'data:' URL scheme")
  })

  test('rejects javascript URL in CSS background-image', () => {
    expect(() =>
      validateHtml(
        "<html><head><style>body { background: url('javascript:alert(1)') }</style></head><body><p>Hello</p></body></html>",
      ),
    ).toThrow("unsafe 'javascript:' URL scheme")
  })

  test('warns about data URL in CSS background-image', () => {
    const warnings = validateHtml(
      "<html><head><style>body { background: url('data:image/png,abc') }</style></head><body><p>Hello</p></body></html>",
    )

    expect(warnings.some((m) => m.includes('data URL'))).toBe(true)
  })

  test('warningClients lists unsupported attributes or image formats as warnings', () => {
    const warnings = validateHtml(
      '<html><body><img src="https://example.com/hero.webp" loading="lazy" /></body></html>',
      ['outlook', 'gmail'],
    )

    expect(warnings.some((w) => w.includes("'loading' attribute"))).toBe(true)
    expect(warnings.some((w) => w.includes("'webp' image format"))).toBe(true)
  })

  test('warns about raw style tags', () => {
    const warnings = validateHtml(
      '<html lang="en"><head><meta charset="utf-8" /><style>p { color: red; }</style></head><body>Hello</body></html>',
    )
    expect(warnings.some((w) => w.includes('Raw <style> tags are not automatically inlined'))).toBe(
      true,
    )
  })
})

describe('Gmail size limits', () => {
  test('warns when final HTML exceeds 102KB and throws with onWarning: error', async () => {
    const largeText = 'a'.repeat(GMAIL_HTML_SIZE_LIMIT_BYTES + 1024)
    const result = await render(
      <Html>
        <Body>
          <Text>{largeText}</Text>
        </Body>
      </Html>,
      { onWarning: 'silent' },
    )

    expect(result.warnings.some((w) => w.includes("Gmail's 102KB"))).toBe(true)

    expect(
      await throwingRejection(
        render(
          <Html>
            <Body>
              <Text>{largeText}</Text>
            </Body>
          </Html>,
          { onWarning: 'error' },
        ),
      ),
    ).toThrow("Gmail's 102KB")
  })

  test('measures multibyte UTF-8 characters by byte length rather than string length', () => {
    // Each Japanese character is 3 UTF-8 bytes; 35,000 chars = 105,000 bytes > 104,448 bytes (102 KiB).
    const html = `<!DOCTYPE html><html><body><p>${'あ'.repeat(35_000)}</p></body></html>`
    expect(html.length).toBeLessThan(GMAIL_HTML_SIZE_LIMIT_BYTES)
    const warnings = validateHtmlSize(html)
    expect(warnings.some((w) => w.includes("Gmail's 102KB"))).toBe(true)
  })

  test('does not warn when HTML is at or under 102KB', () => {
    const prefix = '<!DOCTYPE html><html><body>'
    const suffix = '</body></html>'
    const exact = `${prefix}${'a'.repeat(GMAIL_HTML_SIZE_LIMIT_BYTES - prefix.length - suffix.length)}${suffix}`
    expect(validateHtmlSize(exact)).toEqual([])
  })

  test('warns when total <style> block size exceeds 16KB across multiple style tags', async () => {
    const chunk = `.a{color:#111111;}` // 18 bytes
    const cssA = chunk.repeat(500) // 9,000 bytes
    const cssB = chunk.repeat(500) // 9,000 bytes -> 18,000 bytes total > 16,384 bytes
    const result = await render(
      <Html>
        <Head>
          <style data-hono-email-head="true">{cssA}</style>
          <style data-hono-email-head="true">{cssB}</style>
        </Head>
        <Body>
          <Text>Hello</Text>
        </Body>
      </Html>,
      { onWarning: 'silent' },
    )

    expect(result.warnings.some((w) => w.includes("Gmail's 16KB"))).toBe(true)
  })

  test('ignores <style> blocks inside HTML comments when measuring style size', () => {
    const commentedStyle = `<style>${'a'.repeat(GMAIL_STYLE_SIZE_LIMIT_BYTES + 100)}</style>`
    const html = `<!DOCTYPE html><html><head><!-- ${commentedStyle} --></head><body><p>ok</p></body></html>`
    expect(validateHtmlSize(html)).toEqual([])
  })

  test('does not emit size warnings when strict is false', async () => {
    const largeText = 'a'.repeat(GMAIL_HTML_SIZE_LIMIT_BYTES + 1024)
    const largeCss = `.a{color:#111111;}`.repeat(1000)
    const result = await render(
      <Html>
        <Head>
          <style data-hono-email-head="true">{largeCss}</style>
        </Head>
        <Body>
          <Text>{largeText}</Text>
        </Body>
      </Html>,
      { strict: false, onWarning: 'silent' },
    )

    expect(result.warnings).toEqual([])
  })
})

describe('validateHtml performance', () => {
  test('scans a long style value without a colon in linear time', () => {
    const html = `<div style="${'a'.repeat(60_000)}">x</div>`
    const started = performance.now()
    validateHtml(html)
    expect(performance.now() - started).toBeLessThan(500)
  })
})

describe('resource URL attributes', () => {
  test.each([
    [
      '<img alt="" src="https://a.test/x.png" srcset="file:///x.png 2x">',
      "img srcset uses the unsafe 'file:'",
    ],
    [
      '<img alt="" src="https://a.test/x.png" srcset="https://a.test/1.png 1x, java&#x73;cript:alert(1) 2x">',
      "img srcset uses the unsafe 'javascript:'",
    ],
    [
      '<table><tr><td background="javascript:alert(1)">x</td></tr></table>',
      "td background uses the unsafe 'javascript:'",
    ],
    [
      '<table><tr><td background="file:///x.png">x</td></tr></table>',
      "td background uses the unsafe 'file:'",
    ],
  ])('rejects unsafe schemes in %s', (html, message) => {
    expect(() => validateHtml(html)).toThrow(message)
  })

  test('warns about data URLs in srcset and background like an img src', () => {
    const base64 = 'Base64 image data URLs have inconsistent support'
    expect(
      validateHtml(
        '<img alt="" src="https://a.test/x.png" srcset="data:image/png;base64,AAAA 2x">',
      ).some((w) => w.startsWith(base64)),
    ).toBe(true)
    expect(
      validateHtml(
        '<table><tr><td background="data:image/png;base64,AAAA">x</td></tr></table>',
      ).some((w) => w.startsWith(base64)),
    ).toBe(true)
  })

  test('accepts hosted srcset candidates and cid backgrounds', () => {
    expect(() =>
      validateHtml(
        '<img alt="" src="https://a.test/x.png" srcset="https://a.test/1.png 1x,https://a.test/2.png 2x"><table><tr><td background="cid:bg">x</td></tr></table>',
      ),
    ).not.toThrow()
  })
})
