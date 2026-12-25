import { expect, test } from 'bun:test'

import { isGeneratorClass } from './config'
import { renderMarkdownHtml } from './render'

test('only removes generated classes from their corresponding tags', () => {
  expect(isGeneratorClass('code', 'language-js')).toBe(true)
  expect(isGeneratorClass('p', 'language-js')).toBe(false)
  const html = renderMarkdownHtml(
    '<p class="language-js keep"><code class="language-js keep">x</code></p>',
    {
      sanitize: false,
      markdownCustomClassNames: { p: 'keep extra', codeInline: 'snippet' },
    },
  )
  expect(html).toContain('class="language-js keep extra"')
  expect(html).toContain('class="keep snippet"')
})

test('formats descendants of unwrapped elements and scopes code styles to pre ancestors', () => {
  const html = renderMarkdownHtml('<pre><b><code>x</code></b></pre>\n\n<a><code>y</code></a>', {
    markdownCustomClassNames: { code: 'block', codeInline: 'inline' },
  })
  expect(html).not.toContain('<a>')
  expect(html).toContain('class="block">x</code>')
  expect(html).toContain('class="inline">y</code>')
})

test('serializes custom attributes once without creating additional markup', () => {
  const html = renderMarkdownHtml('A &amp; B', {
    markdownContainerClassName: 'a"b',
    markdownCustomStyles: { p: { fontFamily: '"Open Sans"' } },
  })
  expect(html).toContain('class="a&#x22;b"')
  expect(html).toContain('font-family:&#x22;Open Sans&#x22;')
  expect(html).toContain('A &#x26; B')
})
