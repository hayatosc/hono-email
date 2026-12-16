import { describe, expect, test } from 'bun:test'

import { throwingRejection } from '../../../../test-utils/promise'
import {
  Body,
  Head,
  Html,
  Markdown,
  Tailwind,
  buildTailwindArtifactFromCss,
  render,
} from '../index'

describe('Markdown', () => {
  test('renders markdown tables and safe raw html', async () => {
    const { html } = await render(
      <Html>
        <Head />
        <Body>
          <Markdown>{`
# Hello

| Name | Role |
| --- | --- |
| Taro | Builder |

<div><a href="https://example.com">Safe raw link</a></div>
          `}</Markdown>
        </Body>
      </Html>,
    )

    expect(html).toContain('<h1')
    expect(html).toContain('<table')
    expect(html).toContain('Safe raw link')
    expect(html).toContain('href="https://example.com"')
  })

  test('numeric custom styles get px like element style props', async () => {
    const { html } = await render(
      <Markdown
        markdownContainerStyles={{ padding: 12 }}
        markdownCustomStyles={{ p: { marginBottom: 8, lineHeight: 1.5 }, h1: { fontSize: 20 } }}
      >
        {'# T\n\ntext'}
      </Markdown>,
      { onWarning: 'silent' },
    )

    expect(html).toContain('padding:12px')
    expect(html).toContain('font-size:20px')
    expect(html).toContain('margin-bottom:8px;line-height:1.5')
  })

  test('keeps GFM column alignment over the default th text-align', async () => {
    const { html } = await render(
      <Markdown>{'| L | C | R | D |\n|:--|:-:|--:|---|\n| 1 | 2 | 3 | 4 |'}</Markdown>,
      { onWarning: 'silent' },
    )
    const cells = html.match(/<t[hd][\s>][^>]*>/g) ?? []
    const alignOf = (tag: string) => tag.match(/text-align:([a-z]+)/)?.[1]

    expect(cells.map(alignOf)).toEqual([
      'left',
      'center',
      'right',
      'left',
      'left',
      'center',
      'right',
      undefined,
    ])
  })

  test('sanitizes unsafe raw html and applies custom styles', async () => {
    const { html } = await render(
      <Html>
        <Head />
        <Body>
          <Markdown
            markdownContainerStyles={{
              padding: '12px',
              border: '1px solid #111827',
            }}
            markdownCustomStyles={{
              h1: { color: '#dc2626' },
              p: { margin: '0' },
              codeInline: {
                backgroundColor: '#e5e7eb',
                padding: '2px 4px',
              },
            }}
          >{`
# Styled

Paragraph with \`code\`

<script>alert('xss')</script>
          `}</Markdown>
        </Body>
      </Html>,
    )

    expect(html).toContain('padding:12px')
    expect(html).toContain('border:1px solid #111827')
    expect(html).toContain('color:#dc2626')
    expect(html).toContain('background-color:#e5e7eb')
    expect(html).not.toContain('<script')
    expect(html).not.toContain("alert('xss')")
  })

  test.each(['inline', 'tailwind'] as const)(
    'renders fenced code, footnotes and task lists inside <Tailwind> in %s mode',
    async (mode) => {
      const artifact = buildTailwindArtifactFromCss({ css: '.note{color:red}' })
      const { html } = await render(
        <Html>
          <Head />
          <Body>
            <Tailwind artifact={artifact}>
              <Markdown markdownStyleMode={mode} markdownCustomClassNames={{ li: 'note' }}>
                {'```js\nconst a = 1\n```\n\nText[^1]\n\n- [x] done\n\n[^1]: Note'}
              </Markdown>
            </Tailwind>
          </Body>
        </Html>,
        { onWarning: 'silent' },
      )

      expect(html).not.toMatch(
        /language-|contains-task-list|task-list-item|data-footnote-backref"|sr-only/,
      )
      expect(html).toContain('class="note"')
      expect(html).toContain('☑ done')
    },
  )

  test('allows opting out of sanitization', async () => {
    const { html } = await render(
      <Html>
        <Head />
        <Body>
          <Markdown sanitize={false}>{`
# Unsafe

<script>alert('xss')</script>
          `}</Markdown>
        </Body>
      </Html>,
      { strict: false },
    )

    expect(html).toContain("<script>alert('xss')</script>")
  })

  test('supports class-based markdown styling mode without default inline styles', async () => {
    const artifact = buildTailwindArtifactFromCss({
      css: `
@layer utilities {
  .md-root { color: #0f172a; }
  .md-h1 { font-size: 1.25rem; line-height: 1.75rem; }
  .md-p { margin-bottom: 0.75rem; }
  .md-code { background-color: #e2e8f0; padding: 2px 4px; }
}
`,
    })

    const { html } = await render(
      <Html>
        <Head />
        <Tailwind artifact={artifact}>
          <Body>
            <Markdown
              markdownStyleMode="tailwind"
              markdownContainerClassName="md-root"
              markdownCustomClassNames={{
                h1: 'md-h1',
                p: 'md-p',
                codeInline: 'md-code',
              }}
            >{`
# Class based

Paragraph with \`code\`
            `}</Markdown>
          </Body>
        </Tailwind>
      </Html>,
    )

    expect(html).toContain('class="md-root"')
    expect(html).toContain('class="md-h1"')
    expect(html).toContain('class="md-p"')
    expect(html).toContain('class="md-code"')
    expect(html).not.toContain('font-size:30px')
    expect(html).not.toContain('line-height:36px')
    expect(html).not.toContain('background-color:#f1f5f9')
  })

  test('keeps cid: images and unwraps whitespace-only links in strict mode', async () => {
    const { html } = await render(
      <Html>
        <Body>
          <Markdown>{'![Logo](cid:logo)\n\n<a href=" ">plain</a> <a href="&#9;">tab</a>'}</Markdown>
        </Body>
      </Html>,
    )

    expect(html).toContain('src="cid:logo"')
    expect(html).not.toContain('href=')
    expect(html).toContain('plain')
  })

  test('keeps footnote links pointing at their sanitized targets', async () => {
    const { html } = await render(
      <Html>
        <Body>
          <Markdown>{'Hi[^1]\n\n[^1]: note'}</Markdown>
        </Body>
      </Html>,
    )
    const hrefs = [...html.matchAll(/href="#([^"]+)"/g)].map((match) => match[1])
    expect(hrefs.length).toBeGreaterThan(0)
    for (const target of hrefs) {
      expect(html).toContain(`id="${target}"`)
    }
  })

  test('links to user-written anchors reach their sanitized ids, and a bare # is left alone', async () => {
    const { html } = await render(
      <Html>
        <Body>
          <Markdown>
            {'<a href="#user-content-y">y</a> <a href="#">top</a>\n\n<p id="user-content-y">t</p>'}
          </Markdown>
        </Body>
      </Html>,
    )
    const [first, second] = [...html.matchAll(/href="(#[^"]*)"/g)].map((match) => match[1])
    expect(html).toContain(`id="${first?.slice(1)}"`)
    expect(second).toBe('#')
  })

  test('does not treat the Tailwind-parent marker name in text as the marker', async () => {
    const { text } = await render(
      <Html>
        <Body>
          <Markdown>{'data-hono-email-markdown-tailwind-parent-required'}</Markdown>
        </Body>
      </Html>,
    )
    expect(text).toBe('data-hono-email-markdown-tailwind-parent-required')
  })

  test('throws when tailwind markdown mode is used without a Tailwind parent', async () => {
    expect(
      await throwingRejection(
        render(
          <Html>
            <Head />
            <Body>
              <Markdown markdownStyleMode="tailwind">{`
# Tailwind mode
            `}</Markdown>
            </Body>
          </Html>,
        ),
      ),
    ).toThrow('<Markdown markdownStyleMode="tailwind"> requires a <Tailwind> parent.')
  })

  test('sanitizes dangerous attributes, urls, and styles while keeping safe content', async () => {
    const { html } = await render(
      <Html>
        <Head />
        <Body>
          <Markdown>{`
<div onclick="alert('xss')" style="color: red; background-image: url(https://bad.test/x.png); /*x*/ width: 100%">
  <custom-tag><a href=" jAvascript:alert(1)" target="_blank" rel="external noopener" title="safe">Click</a></custom-tag>
  <a href="https://example.com" target="_blank" rel="external nofollow">Safe Link</a>
  <img src="//evil.example/image.png" onerror="alert(1)" width="100%" height="240" />
  <table role="presentation" cellpadding="8" cellspacing="4" border="1" align="center"><tr><td colspan="2" rowspan="3">Cell</td></tr></table>
</div>
          `}</Markdown>
        </Body>
      </Html>,
    )

    expect(html).not.toContain('onclick=')
    expect(html).not.toContain('onerror=')
    expect(html).not.toContain('javascript:alert')
    expect(html).not.toContain('style="color: red; background-image')
    expect(html).not.toContain('<custom-tag')
    expect(html).toContain('> Click <')
    expect(html).toContain('href="https://example.com"')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="external nofollow"')
    expect(html).toContain('<img')
    expect(html).not.toContain('onerror=')
    expect(html).toContain('role="presentation"')
    expect(html).toContain('cellpadding="8"')
    expect(html).toContain('colspan="2"')
    expect(html).toContain('Cell')
  })

  test('drops unsafe attribute values and removes comments', async () => {
    const { html } = await render(
      <Html>
        <Head />
        <Body>
          <Markdown>{`
<!-- remove me -->
<a href="?tab=welcome" name="valid-anchor" target="popup" rel="noopener nonsense">Query Link</a>
<img src="/safe.png" width="100vw" height="auto" />
<td align="middle" colspan="2.5">Bad values</td>
<span style="be/**/havior:url(test.htc); color: blue">Styled</span>
          `}</Markdown>
        </Body>
      </Html>,
    )

    expect(html).not.toContain('remove me')
    expect(html).toContain('href="?tab=welcome"')
    expect(html).toContain('name="user-content-valid-anchor"')
    expect(html).toContain('target="popup"')
    expect(html).toContain('rel="noopener nonsense"')
    expect(html).toContain('width="100vw"')
    expect(html).toContain('height="auto"')
    expect(html).not.toContain('style="be/**/havior:url(test.htc); color: blue"')
    expect(html).toContain('Styled')
  })

  test('removes links without href and images without src after sanitization', async () => {
    const { html } = await render(
      <Html>
        <Head />
        <Body>
          <Markdown>{`
<a>Link without href</a>
<a href="https://example.com">Link with href</a>
<img />
<img src="https://example.com/img.png" alt="safe" />
          `}</Markdown>
        </Body>
      </Html>,
    )

    expect(html).toContain('Link without href')
    expect(html).not.toContain('<a>')
    expect(html).toContain('href="https://example.com"')
    expect(html).toContain('Link with href')
    expect(html).toContain('src="https://example.com/img.png"')
    const imgTags = html.match(/<img /g) ?? []
    expect(imgTags).toHaveLength(1)
  })

  test('renders task lists as distinguishable text markers in strict mode', async () => {
    const { html, text } = await render(
      <Html>
        <Head />
        <Body>
          <Markdown>{`
- [ ] todo
- [x] done

<input type="checkbox" checked>
          `}</Markdown>
        </Body>
      </Html>,
    )

    expect(html).not.toContain('<input')
    expect(html).toContain('\u2610 todo')
    expect(html).toContain('\u2611 done')
    expect(text).toContain('\u2610 todo')
    expect(text).toContain('\u2611 done')
  })

  test('unwraps picture to its fallback image in strict mode', async () => {
    const { html } = await render(
      <Html>
        <Head />
        <Body>
          <Markdown>{`
<picture>
  <source srcset="https://example.com/img.webp" type="image/webp">
  <img src="https://example.com/img.png" alt="fallback">
</picture>
          `}</Markdown>
        </Body>
      </Html>,
    )

    expect(html).not.toContain('<picture')
    expect(html).not.toContain('<source')
    expect(html).not.toContain('img.webp')
    expect(html).toContain('src="https://example.com/img.png"')
    expect(html).toContain('alt="fallback"')
  })

  test('applies custom styles merged with defaults in inline mode', async () => {
    const { html } = await render(
      <Html>
        <Head />
        <Body>
          <Markdown
            markdownCustomStyles={{
              p: { color: 'red' },
              blockquote: { borderLeft: '2px solid blue' },
            }}
          >{`
Paragraph

> Blockquote
          `}</Markdown>
        </Body>
      </Html>,
    )

    expect(html).toContain('color:red')
    expect(html).toContain('margin:0 0 16px')
    expect(html).toContain('border-left:2px solid blue')
    expect(html).toContain('margin:16px 0')
  })

  test('applies tailwind mode with container styles and no inline defaults', async () => {
    const artifact = buildTailwindArtifactFromCss({
      css: `
@layer utilities {
  .wrapper { padding: 8px; }
  .heading { font-size: 2rem; }
}
`,
    })

    const { html } = await render(
      <Html>
        <Head />
        <Tailwind artifact={artifact}>
          <Body>
            <Markdown
              markdownStyleMode="tailwind"
              markdownContainerStyles={{ padding: '8px' }}
              markdownContainerClassName="wrapper"
              markdownCustomClassNames={{ h1: 'heading' }}
            >{`
# Heading
            `}</Markdown>
          </Body>
        </Tailwind>
      </Html>,
    )

    expect(html).toContain('padding:8px')
    expect(html).not.toContain('color:#0f172a')
    expect(html).not.toContain('font-size:14px')
    expect(html).toContain('class="wrapper"')
    expect(html).toContain('class="heading"')
    expect(html).not.toContain('font-size:30px')
  })
})
