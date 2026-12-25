import { describe, expect, test } from 'bun:test'

import { raw } from 'hast-util-raw'

import { buildCssArtifact } from './css/artifact'
import { inlineCssArtifact, wrapGeneratedHeadCss } from './css/inline'
import { collectCssDeclarations } from './css/parser'
import { renderMarkdownHtml } from './markdown/render'
import { ensureSixHex } from './transform/six-hex'
import { validateHtml } from './validate/html'

const parseFragment = (value: string) => {
  const tree = raw({ type: 'root', children: [{ type: 'raw', value }] })
  if (tree.type !== 'root') throw new Error('Expected an HTML fragment')
  return tree
}

const cssHexEscape = (value: string): string =>
  Array.from(value, (char) => `\\${char.codePointAt(0)?.toString(16) ?? '0'} `).join('')

describe('CSS validation cannot be bypassed by CSS escapes, entities, or strings', () => {
  test('applies the same property policy to every mix of literal and escaped letters', () => {
    for (const property of ['filter', 'color']) {
      for (let mask = 0; mask < 2 ** property.length; mask++) {
        const name = Array.from(property, (letter, index) =>
          mask & (1 << index) ? cssHexEscape(letter) : letter,
        ).join('')
        const declaration = `${name}:${property === 'filter' ? 'blur(1px)' : 'red'}`
        for (const html of [
          `<head><style>.x{${declaration}}</style></head>`,
          `<p style="${declaration}">ok</p>`,
        ]) {
          if (property === 'filter') {
            expect(() => validateHtml(html), html).toThrow(
              "The CSS property 'filter' isn't supported",
            )
          } else {
            expect(() => validateHtml(html), html).not.toThrow()
          }
        }
      }
    }
  })

  test('blocks escaped CSS properties, functions, URLs, and at-rules in style tags', () => {
    const payloads = [
      `<style>.x{${cssHexEscape('background')}:url(${cssHexEscape('javascript:alert(1)')})}</style>`,
      `<style>.x{background:url(${cssHexEscape('javascript:alert(1)')})}</style>`,
      `<style>.x{${cssHexEscape('color')}:\\76 ar(--x)}</style>`,
      `<style>@\\69 mport url("https://example.com/a.css");</style>`,
      `<style>.x{${cssHexEscape('filter')}:blur(1px)}</style>`,
    ]

    for (const style of payloads) {
      expect(() => validateHtml(`<head>${style}</head>`)).toThrow()
    }
  })

  test('blocks JavaScript URLs hidden after HTML entities and quoted semicolons in style attributes', () => {
    const payloads = [
      `<p style="background:url(&quot;javascript:alert(1);x&quot;)">x</p>`,
      `<p style="background:url(&#39;javascript:alert(1);x&#39;)">x</p>`,
      `<p style="background:url(&#x6a;avascript:alert(1))">x</p>`,
      `<p style="b\\61 ckground:url(j\\61 vascript:alert(1))">x</p>`,
    ]

    for (const html of payloads) {
      expect(() => validateHtml(html)).toThrow("uses the unsafe 'javascript:' URL scheme")
    }
  })

  test('does not let an escaped quote absorb following declarations', () => {
    expect(() => validateHtml('<head><style>.x{foo:\\";filter:blur(1px)}</style></head>')).toThrow(
      "The CSS property 'filter' isn't supported",
    )
    expect(() => validateHtml(`<p style='foo:\\";filter:blur(1px)'>x</p>`)).toThrow(
      "The CSS property 'filter' isn't supported",
    )
  })

  test('blocks comments inside property names and escapes in at-rules', () => {
    expect(() =>
      validateHtml('<head><style>.x{back/**/ground:url(javascript:alert(1))}</style></head>'),
    ).toThrow("uses the unsafe 'javascript:' URL scheme")
    expect(() =>
      validateHtml('<head><style>@\\69 mport url("https://example.com/a.css");</style></head>'),
    ).toThrow("The CSS at-rule '@import' isn't supported")
  })

  test('does not treat comment-like text inside CSS strings as a comment', () => {
    const style = '<style>.x{content:"/*";background:url(javascript:alert(1));content:"*/"}</style>'
    const attribute =
      "<p style=\"content:'/*';background:url(javascript:alert(1));content:'*/'\">x</p>"

    expect(() => validateHtml(`<head>${style}</head>`)).toThrow(
      "uses the unsafe 'javascript:' URL scheme",
    )
    expect(() => validateHtml(attribute)).toThrow("uses the unsafe 'javascript:' URL scheme")
  })

  test('retains URL rejection and warnings across trailing CSS comments', () => {
    const style = (scheme: string) => `<p style='background:url("${scheme}:example"/**/)'>x</p>`
    expect(() => validateHtml(style('file'))).toThrow("unsafe 'file:' URL scheme")
    expect(validateHtml(style('data')).join(' ')).toContain('data URL')
  })

  test('decodes URL references only at HTML attribute boundaries', () => {
    expect(() =>
      validateHtml('<p style="background:url(file&amp;colon;report.png)">x</p>'),
    ).not.toThrow()
    expect(() => validateHtml('<p style="background:url(file&colon;report.png)">x</p>')).toThrow(
      /file:/,
    )
  })

  test('still allows safe CSS containing semicolons, comments, and URLs', () => {
    expect(() =>
      validateHtml(
        '<head><style>.x{font-family:"a;b";content:"/* note */";background:url(https://example.com/a;b.png)}</style></head><body><p class="x">ok</p></body>',
      ),
    ).not.toThrow()
    expect(() =>
      validateHtml(
        "<p style=\"font-family:'a;b';background:url('https://example.com/a;b.png');color:red\">ok</p>",
      ),
    ).not.toThrow()
  })

  test('parses style attribute declaration lists with the same tokenizer as style tags', () => {
    const css = `font-family:'a;b'; background:url('https://example.com/a;b.png'); color:red}padding:1px`
    expect(
      collectCssDeclarations(css, { declarationList: true }).map(({ property }) => property),
    ).toEqual(['font-family', 'background', 'color', 'padding'])
  })
})

describe('rendering workload', () => {
  test('cyclic references stay unexpanded at increasing fan-out', async () => {
    for (const size of [2, 3, 32, 128]) {
      const references = Array.from({ length: size }, () => 'var(--x)').join(' ')
      for (const body of [`--x:${references}`, `--x:var(--y);--y:${references}`]) {
        const css = `.item{${body};color:var(--x,red)}`
        const { html } = await inlineCssArtifact('<p class=item>ok</p>', buildCssArtifact({ css }))
        expect(html.length).toBeLessThan(css.length + 64)
        expect(html).toContain('color:red')
      }
    }
  })

  const renderParagraphs = async (count: number) => {
    const before = process.memoryUsage().rss
    const css = Array.from({ length: count }, (_, i) => `.item${i}{color:#abc}`).join('')
    const markdown = Array.from({ length: count }, (_, i) => `Message **${i}**`).join('\n\n')
    const content = renderMarkdownHtml(markdown, { markdownStyleMode: 'tailwind' })
    let index = 0
    const source = content.replaceAll('<p>', () => `<p class="item${index++}">`)
    expect(index).toBe(count)
    const { html } = await inlineCssArtifact(source, buildCssArtifact({ css }))
    const output = ensureSixHex(html)
    expect(output.match(/color:#aabbcc/g)).toHaveLength(count)
    expect(() => validateHtml(output)).not.toThrow()
    expect(process.memoryUsage().rss - before).toBeLessThan(128 * 1024 * 1024)
  }

  test.each([32, 128, 512])(
    'processes %i styled paragraphs within the resource budget',
    renderParagraphs,
    5000,
  )
})

describe('HTML structure after serialization', () => {
  test('preserves literal CSS text and decodes existing attribute references exactly once', async () => {
    const artifact = buildCssArtifact({ css: '.item{font-family:"A &amp; B"}' })
    const { html } = await inlineCssArtifact(
      '<p class="item" style="font-family:&quot;A; B&quot;">first</p><p class="item">second</p>',
      artifact,
    )
    const styles = parseFragment(html).children.map((node) =>
      node.type === 'element' ? node.properties.style : undefined,
    )
    expect(styles).toEqual(['font-family:"A; B"', 'font-family:"A &amp; B"'])
  })

  test('keeps selectors and literal text intact while expanding declaration colors', () => {
    for (const scope of ['', '@media (min-width:1px){']) {
      const sheet = (color: string) =>
        `<style>${scope}#abc{content:"#abc; }";background:url(#abc);color:${color}}${scope ? '}' : ''}</style>`
      expect(ensureSixHex(sheet('#abc'))).toBe(sheet('#aabbcc'))
    }
  })

  test('inlining changes only the intended attribute in the parsed HTML', async () => {
    const artifact = buildCssArtifact({ css: '.item{font-family:"Open Sans"}' })
    for (const quote of ['"', "'", '']) {
      for (const separator of [' ', '\t', '\n', '\r\n', '\f']) {
        const html = `<p title="a > b &amp; c"${separator}class=${quote}item${quote}${separator}style=${quote}color:red${quote}>😀 &lt;b&gt;</p>`
        const result = await inlineCssArtifact(html, artifact)
        const tree = parseFragment(result.html)
        expect(tree.children).toHaveLength(1)
        const [element] = tree.children
        if (element?.type !== 'element') throw new Error(result.html)
        expect(element.tagName).toBe('p')
        expect(element.properties).toEqual({
          title: 'a > b & c',
          className: ['item'],
          style: 'font-family:"Open Sans";color:red',
        })
        expect(element.children).toMatchObject([{ type: 'text', value: '😀 <b>' }])
      }
    }
  })

  test('keeps generated CSS in one text node before the following element', () => {
    for (const end of ['style', 'STYLE', 'StYlE']) {
      const css = `p{content:"</${end}><b>text</b>"}`
      const tree = parseFragment(`${wrapGeneratedHeadCss(css)}<p>after</p>`)
      expect(tree.children).toHaveLength(2)
      expect(tree.children).toMatchObject([
        { tagName: 'style', children: [{ type: 'text', value: css.replace('</', '<\\/') }] },
        { tagName: 'p', children: [{ type: 'text', value: 'after' }] },
      ])
    }
  })
})

describe('generated head CSS cannot escape its style element', () => {
  test('escapes closing style tags in CSS strings and identifiers', () => {
    const wrapped = wrapGeneratedHeadCss(
      'p{content:"</style><script>alert(1)</script>"}.x{content:"</STYLE>"}',
    )
    expect(wrapped).toContain('<\\/style><script>alert(1)</script>')
    expect(wrapped).toContain('<\\/STYLE>')
    expect(wrapped.match(/<\/style/gi)).toHaveLength(1)
    expect(wrapped).toEndWith('</style>')
  })
})

describe('Markdown sanitization rejects active content', () => {
  test('preserves escaped markup as text in both styling modes', () => {
    const text = '<b title="A & B">example</b>'
    const escaped = '&lt;b title=&quot;A &amp; B&quot;&gt;example&lt;/b&gt;'
    for (const options of [{}, { markdownStyleMode: 'tailwind' }] as const) {
      for (const markdown of [escaped, `\`${text}\``]) {
        const tree = parseFragment(renderMarkdownHtml(markdown, options))
        const content = { type: 'text', value: text }
        const child = markdown.startsWith('`') ? { tagName: 'code', children: [content] } : content
        expect(tree.children).toMatchObject([
          { tagName: 'div', children: [{ tagName: 'p', children: [child] }] },
        ])
      }
    }
  })

  test('removes scripts, event handlers, and unsafe URLs from raw HTML', () => {
    const payloads = [
      '<script>alert(1)</script>',
      '<img src="x" onerror="alert(1)">',
      '[x](javascript:alert(1))',
      '<a href="jav&#x61;script:alert(1)">x</a>',
      '<div style="background:url(javascript:alert(1))">x</div>',
    ]

    for (const payload of payloads) {
      const html = renderMarkdownHtml(payload, {})
      expect(html).not.toContain('<script')
      expect(html).not.toContain('onerror=')
      expect(html.toLowerCase()).not.toContain('javascript:')
    }
  })
})
