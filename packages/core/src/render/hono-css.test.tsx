import { describe, expect, test } from 'bun:test'

import { Style, css, cx } from 'hono/css'

import { throwingRejection } from '../../../../test-utils/promise'
import {
  Body,
  Head,
  Html,
  Markdown,
  Tailwind,
  Text,
  buildTailwindArtifactFromCss,
  render,
} from '../index'
import { extractTailwindWarnings } from '../tailwind'
import { transformHonoCssOutput } from './hono-css'

const StyledEmail = ({ includeStyle = true }: { includeStyle?: boolean } = {}) => {
  const titleClassName = css`
    color: #0f172a;
    padding-inline: 1rem;
    @media (width >= 40rem) {
      color: #3b82f6;
    }
  `

  return (
    <Html>
      <Head>{includeStyle ? <Style /> : null}</Head>
      <Body>
        <Text className={titleClassName}>Hello</Text>
      </Body>
    </Html>
  )
}

describe('hono/css integration', () => {
  test('preserves warning text, class renaming, and parent markers when using generic CSS helpers', async () => {
    const transformed = await transformHonoCssOutput(
      '<html><head><style id="hono-css">' +
        '.css-base { color: red; } .css-drop::before { content: "x"; }' +
        '.css-unused::after { content: "y"; } .hover\\:css-base:hover { color: blue; }' +
        '</style></head><body><p class="css-base css-drop hover:css-base external" ' +
        'data-hono-email-markdown-tailwind-parent-required="">Hello</p></body></html>',
    )

    expect(extractTailwindWarnings(transformed)).toEqual({
      html:
        '<style data-hono-email-head="true">.hover-css-base:hover{color:blue !important}</style>' +
        '<html><head></head><body><p class="css-base hover-css-base external" ' +
        'data-hono-email-markdown-tailwind-parent-required="" style="color:red">Hello</p></body></html>',
      warnings: [
        "Tailwind class 'css-drop' uses an unsupported selector (combinator or pseudo-element) and was dropped.",
      ],
    })
  })

  test('inlines hono/css classes during render', async () => {
    const { html } = await render(<StyledEmail />)

    expect(html).not.toContain('id="hono-css"')
    expect(html).toContain('color:#0f172a')
    expect(html).toContain('padding-left:16px')
    expect(html).toContain('padding-right:16px')
    expect(html).toMatch(
      /<head[^>]*>[\s\S]*<style[^>]*data-hono-email-head="true"[^>]*>[\s\S]*@media[\s\S]*<\/style>[\s\S]*<\/head>/i,
    )
  })

  test('inlines hono/css from async components after awaiting their callbacks', async () => {
    const AsyncMessage = async () => {
      await Promise.resolve()
      const className = css`
        color: #123456;
      `
      return <Text className={className}>Async styled message</Text>
    }

    const { html, text } = await render(
      <Html>
        <Head>
          <Style />
        </Head>
        <Body>
          <AsyncMessage />
        </Body>
      </Html>,
    )

    expect(html).toContain('color:#123456')
    expect(html).not.toContain('id="hono-css"')
    expect(html).not.toContain('<script')
    expect(text).toBe('Async styled message')
  })

  test('keeps declarations after an escaped quote in runtime-injected hono/css', async () => {
    const styles = '.a{font-family:"Helvetica Neue",Arial;color:red}'
    const html = await transformHonoCssOutput(
      `<html><head><style id="hono-css"></style></head><body><script>document.querySelector('#hono-css').textContent+=${JSON.stringify(styles)}</script><p class="a">Hi</p></body></html>`,
    )

    expect(html).toContain('font-family:&quot;Helvetica Neue&quot;,Arial;color:red')
  })

  test('escapes a closing style tag injected through runtime hono/css', async () => {
    const styles =
      '@media (width>=1px){.x{content:"</style><img src=x onerror=alert(1)>";color:red}}'
    const html = await transformHonoCssOutput(
      `<html><head><style id="hono-css"></style></head><body><script>document.querySelector('#hono-css').textContent+=${JSON.stringify(styles)}</script><p class="x">Hi</p></body></html>`,
    )

    expect(html).toContain('<\\/style><img src=x onerror=alert(1)>')
    expect(html.match(/<\/style/gi)).toHaveLength(1)
  })

  test('throws a clear error when hono/css is used without <Head><Style /></Head>', async () => {
    expect(await throwingRejection(render(<StyledEmail includeStyle={false} />))).toThrow(
      'hono/css styles require <Head><Style /></Head> in hono-email.',
    )
  })

  test('accepts non-hono-css class names while applying hono/css inline styles', async () => {
    const className = cx(
      css`
        color: #111827;
      `,
      'custom-class',
    )

    const { html } = await render(
      <Html>
        <Head>
          <Style />
        </Head>
        <Body>
          <Text className={className}>Mixed classes</Text>
        </Body>
      </Html>,
    )

    expect(html).toContain('custom-class')
    expect(html).toContain('color:#111827')
  })

  test('applies style-tag CSS before runtime-script CSS when the script comes first', async () => {
    const transformed = await transformHonoCssOutput(
      '<html><head>' +
        '<script>document.querySelector("#hono-css").textContent+=".a{color:blue}"</script>' +
        '<style id="hono-css">.a{color:red}</style>' +
        '</head><body><p class="a">Hi</p></body></html>',
    )

    expect(transformed).toContain('style="color:blue"')
    expect(transformed).not.toContain('color:red')
  })

  test('ignores a quoted </head> when deciding that Style is inside Head', async () => {
    const transformed = await transformHonoCssOutput(
      '<div title="</head>"><head><style id="hono-css">.a{color:red}</style></head><p class="a">Hi</p>',
    )

    expect(transformed).toContain('style="color:red"')
    expect(transformed).toContain('title="</head>"')
    expect(transformed).not.toContain('id="hono-css"')
  })

  test('requires hono/css Style to be inside Head', async () => {
    const className = css`
      color: #0f172a;
    `

    expect(
      await throwingRejection(
        render(
          <Html>
            <Body>
              <Style />
              <Text className={className}>Hello</Text>
            </Body>
          </Html>,
        ),
      ),
    ).toThrow('must be inside <Head>')
  })

  test('preserves quoted CSS and Markdown text through both inlining passes', async () => {
    const artifact = buildTailwindArtifactFromCss({ css: '.brand{color:#abc}' })
    const className = cx(
      css`
        padding: 1px;
      `,
      'brand',
    )
    const { html, text } = await render(
      <Html>
        <Head>
          <Style />
        </Head>
        <Tailwind artifact={artifact}>
          <Body>
            <p className={className} style={{ fontFamily: '"A; B & C #123"' }}>
              Hello
            </p>
            <Markdown>{'`<b>literal</b>`'}</Markdown>
          </Body>
        </Tailwind>
      </Html>,
    )
    expect(html).toContain('font-family:&quot;A; B &amp; C #123&quot;')
    expect(html).toContain('color:#aabbcc')
    expect(html).toContain('padding:1px')
    expect(html).not.toContain('<b>literal</b>')
    expect(text).toContain('<b>literal</b>')
  })

  test('coexists with Tailwind when hono/css classes are used inside <Tailwind>', async () => {
    const artifact = buildTailwindArtifactFromCss({
      css: `
@layer utilities {
  .text-brand { color: #0f172a; }
  .px-4 { padding-inline: 1rem; }
}
`,
    })
    const className = cx(
      css`
        background-color: #e2e8f0;
      `,
      'text-brand px-4',
    )

    const { html } = await render(
      <Html>
        <Head>
          <Style />
        </Head>
        <Tailwind artifact={artifact}>
          <Body>
            <Text className={className}>Mixed Tailwind and hono/css</Text>
          </Body>
        </Tailwind>
      </Html>,
    )

    expect(html).toContain('color:#0f172a')
    expect(html).toContain('padding-left:16px')
    expect(html).toContain('padding-right:16px')
    expect(html).toContain('background-color:#e2e8f0')
  })

  test('keeps markdown tailwind parent guard active while processing hono/css styles', async () => {
    const className = css`
      color: #0f172a;
    `

    expect(
      await throwingRejection(
        render(
          <Html>
            <Head>
              <Style />
            </Head>
            <Body>
              <Text className={className}>Styled</Text>
              <Markdown markdownStyleMode="tailwind">{`
# Tailwind mode
            `}</Markdown>
            </Body>
          </Html>,
        ),
      ),
    ).toThrow('<Markdown markdownStyleMode="tailwind"> requires a <Tailwind> parent.')
  })
})
