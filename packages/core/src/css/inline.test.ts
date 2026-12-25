import { describe, expect, test } from 'bun:test'

import { throwingRejection } from '../../../../test-utils/promise'
import { buildCssArtifact } from './artifact'
import { collectCssClassesFromHtml, inlineCssArtifact, wrapGeneratedHeadCss } from './inline'

describe('inlineCssArtifact', () => {
  test('leaves class-like markup inside raw text untouched', async () => {
    const artifact = buildCssArtifact({ css: '.a{color:red}' })
    for (const tag of ['xmp', 'iframe', 'noembed', 'noframes']) {
      const html = `<${tag}><p class="a">literal</p></${tag}>`
      expect(await collectCssClassesFromHtml(html)).toEqual([])
      expect((await inlineCssArtifact(html, artifact)).html).toBe(html)
    }
  })

  test('uses CSS declaration order and preserves explicit style precedence', async () => {
    const artifact = buildCssArtifact({
      css: '.padding { padding: 1rem; color: red; } .top { padding-top: 2rem; }',
    })

    expect(
      await inlineCssArtifact(
        '<p class="top padding custom" style="color:blue">Hello</p>',
        artifact,
      ),
    ).toEqual({
      html: '<p class="top padding custom" style="padding:16px;padding-top:32px;color:blue">Hello</p>',
      headCss: '',
      droppedClasses: [],
    })
  })

  test('lets important class declarations win like the browser cascade', async () => {
    const artifact = buildCssArtifact({
      css: '.\\!text-red { color: red !important; } .text-blue { color: blue; } .\\!px-4 { padding-inline: 1rem !important; }',
    })

    const { html } = await inlineCssArtifact(
      [
        '<p class="!text-red text-blue">a</p>',
        '<p class="!text-red" style="color:green">b</p>',
        '<p class="!text-red" style="color:green !important">c</p>',
        '<p class="!px-4" style="padding-left:0">d</p>',
      ].join(''),
      artifact,
    )

    expect(html).toBe(
      [
        '<p class="!text-red text-blue" style="color:red !important">a</p>',
        '<p class="!text-red" style="color:red !important">b</p>',
        '<p class="!text-red" style="color:green !important">c</p>',
        '<p class="!px-4" style="padding-left:16px !important;padding-right:16px !important">d</p>',
      ].join(''),
    )
  })

  test('keeps important declarations across repeated properties and class rules', async () => {
    const artifact = buildCssArtifact({
      css: '.x{color:blue!important/**/;color:red}.x{color:green}',
    })
    const { html } = await inlineCssArtifact(
      '<p class="x">a</p><p class="x" style="color:black!important/**/;color:red">b</p>',
      artifact,
    )
    expect(html).toBe(
      '<p class="x" style="color:blue !important">a</p><p class="x" style="color:black!important/**/">b</p>',
    )
  })

  test('handles class names that match Object.prototype members as plain classes', async () => {
    const artifact = buildCssArtifact({
      css: '.toString{color:red} .constructor{padding:4px} .__proto__{margin:0}',
    })
    expect(
      await inlineCssArtifact('<p class="toString constructor __proto__">x</p>', artifact),
    ).toEqual({
      html: '<p class="toString constructor __proto__" style="color:red;padding:4px;margin:0">x</p>',
      headCss: '',
      droppedClasses: [],
    })
  })

  test('keeps used head rules in stylesheet order and renames pseudo-class tokens', async () => {
    const artifact = buildCssArtifact({
      css: `
.hover\\:brand:hover { color: red; }
@media (width >= 40rem) { .wide { color: blue; } }
.unused:focus { color: green; }
`,
    })

    expect(
      await inlineCssArtifact(
        '<p class="wide hover:brand">Hello</p><p class="hover:brand wide">Again</p>',
        artifact,
      ),
    ).toEqual({
      html: '<p class="wide hover-brand">Hello</p><p class="hover-brand wide">Again</p>',
      headCss:
        '.hover-brand:hover{color:red !important}@media (min-width:640px){.wide{color:blue !important}}',
      droppedClasses: [],
    })
  })

  test('reports only used unsupported classes once, in document order', async () => {
    const artifact = buildCssArtifact({
      css: '.parent > .child { color: red; } .before::before { content: "x"; } .unused::after { content: "y"; }',
    })

    expect(
      await inlineCssArtifact(
        '<p class="before child custom">Hello</p><p class="child before">Again</p>',
        artifact,
      ),
    ).toEqual({
      html: '<p class="custom">Hello</p><p>Again</p>',
      headCss: '',
      droppedClasses: ['before', 'child'],
    })
  })

  test('preserves markers by default and removes only an explicitly requested attribute', async () => {
    const artifact = buildCssArtifact({ css: '' })
    const html = '<p data-parent-required="" data-other="keep">Hello</p>'

    expect(await inlineCssArtifact(html, artifact)).toEqual({
      html,
      headCss: '',
      droppedClasses: [],
    })
    expect(
      await inlineCssArtifact(html, artifact, { removeAttribute: 'data-parent-required' }),
    ).toEqual({
      html: '<p data-other="keep">Hello</p>',
      headCss: '',
      droppedClasses: [],
    })
  })

  test('keeps whitespace outside rewritten attributes stable', async () => {
    const artifact = buildCssArtifact({ css: '.a{color:red}' })
    expect((await inlineCssArtifact('<p class="a" >x</p>', artifact)).html).toBe(
      '<p class="a" style="color:red" >x</p>',
    )
  })

  test('only rewrites real attributes and preserves quoted values, entities and tag boundaries', async () => {
    const artifact = buildCssArtifact({
      css: '.item {font-family: "Open Sans"} .skip::before {content: "x"}',
    })
    const opaque =
      '<!--<b class="skip">--><style>/* <i class="skip"> */</style><textarea><p class="skip"></textarea>'
    const html = `${opaque}<IMG alt='x > class="fake" &amp; y' hidden data-marker CLASS=item src="cid:pic"/><p class="skip" class="item">Text</p>`
    expect(await collectCssClassesFromHtml(html)).toEqual(['item', 'skip'])
    const result = await inlineCssArtifact(html, artifact, { removeAttribute: 'data-marker' })
    expect(result.html).toBe(
      `${opaque}<IMG alt='x > class="fake" &amp; y' hidden CLASS=item src="cid:pic" style="font-family:&quot;Open Sans&quot;"/><p>Text</p>`,
    )
    expect(result.droppedClasses).toEqual(['skip'])
  })

  test('lets callers reject missing classes with their own error', async () => {
    expect(
      await throwingRejection(
        inlineCssArtifact('<p class="missing">Hello</p>', buildCssArtifact({ css: '' }), {
          onMissingClass(className) {
            throw new Error(`Unknown CSS class: ${className}`)
          },
        }),
      ),
    ).toThrow('Unknown CSS class: missing')
  })
})

test('collects decoded class tokens in document order', async () => {
  expect(
    await collectCssClassesFromHtml(
      '<p class="second first second">Hi</p><p class="third&#32;first">Again</p>',
    ),
  ).toEqual(['second', 'first', 'third'])
})

test('decodes numeric references with HTML attribute semantics before merging styles', async () => {
  const artifact = buildCssArtifact({ css: '.item{color:red}' })
  const html = '<p class="it&#101;m" style="font-family:\'&#128; &#65B\'">x</p>'
  const result = await inlineCssArtifact(html, artifact)
  expect(result.html).toBe('<p class="it&#101;m" style="color:red;font-family:\'€ AB\'">x</p>')
})

test('matches decoded classes and preserves unrelated tokens through renaming', async () => {
  const artifact = buildCssArtifact({ css: '.item{color:red}.hover\\:brand:hover{color:blue}' })
  const html = '<p class="it&#101;m hover&#58;brand A&amp;amp;B">x</p>'
  const result = await inlineCssArtifact(html, artifact)
  expect(result.html).toBe('<p class="item hover-brand A&amp;amp;B" style="color:red">x</p>')
})

test('wraps only nonempty head CSS', () => {
  expect(wrapGeneratedHeadCss('')).toBe('')
  expect(wrapGeneratedHeadCss('.brand:hover{color:red}')).toBe(
    '<style data-hono-email-head="true">.brand:hover{color:red}</style>',
  )
})

test('escapes closing style tags embedded in generated CSS', () => {
  expect(wrapGeneratedHeadCss('p{content:"</style><script>alert(1)</script>"}')).toBe(
    '<style data-hono-email-head="true">p{content:"<\\/style><script>alert(1)</script>"}</style>',
  )
})
