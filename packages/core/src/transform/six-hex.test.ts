import { describe, expect, test } from 'bun:test'

import { ensureSixHex, expandShortHex } from './six-hex'

describe('expandShortHex', () => {
  test('expands three-digit hex to six digits', () => {
    expect(expandShortHex('color:#abc')).toBe('color:#aabbcc')
  })

  test('leaves six-digit hex untouched', () => {
    expect(expandShortHex('color:#aabbcc')).toBe('color:#aabbcc')
  })

  test('leaves four-digit hex untouched', () => {
    expect(expandShortHex('color:#abcd')).toBe('color:#abcd')
  })

  test('does not expand hash fragments inside url()', () => {
    expect(expandShortHex('filter:url(#abc)')).toBe('filter:url(#abc)')
    expect(expandShortHex("src:url('font.woff2#abc')")).toBe("src:url('font.woff2#abc')")
  })

  test('expands colors but leaves url() fragments alone in the same value', () => {
    expect(expandShortHex('color:#abc;background:url(#def)')).toBe(
      'color:#aabbcc;background:url(#def)',
    )
  })
})

describe('ensureSixHex', () => {
  test('leaves short hex text inside CSS strings alone', () => {
    expect(
      ensureSixHex(
        `<style>.o::before{content:"Order #123";color:#abc}.q{content:'#fff \\' #abc'}</style>`,
      ),
    ).toBe(
      `<style>.o::before{content:"Order #123";color:#aabbcc}.q{content:'#fff \\' #abc'}</style>`,
    )
  })

  test('uses decoded CSS boundaries without reserializing other character references', () => {
    const style = 'font-family:&quot;Font #123&quot;;background:url(&quot;a)#abc&quot;);/* #123 */'
    expect(ensureSixHex(`<p style="${style}color:&#35;abc">x</p>`)).toBe(
      `<p style="${style}color:#aabbcc">x</p>`,
    )
  })

  test('distinguishes escaped hashes and URL tokens from short colors', () => {
    const literals = String.raw`font-family:Font\#123;background-image:u\72l(https://example.com/icon.svg#abc)`
    expect(ensureSixHex(`<p style="${literals};color:#abc">x</p>`)).toBe(
      `<p style="${literals};color:#aabbcc">x</p>`,
    )
  })

  test('leaves character references in style attributes alone', () => {
    expect(ensureSixHex('<p style="content:&#160;;color:#abc;quotes:&#x201C;">x</p>')).toBe(
      '<p style="content:&#160;;color:#aabbcc;quotes:&#x201C;">x</p>',
    )
  })

  test('expands only attributes named style', () => {
    expect(
      ensureSixHex(
        `<img alt="Use style='color:#abc'" data-style="color:#abc" STYLE='color:#abc' style=color:#def>`,
      ),
    ).toBe(
      `<img alt="Use style='color:#abc'" data-style="color:#abc" STYLE='color:#aabbcc' style=color:#ddeeff>`,
    )
  })

  test('expands hex inside style attributes', () => {
    expect(ensureSixHex('<p style="color:#abc">Hi</p>')).toBe('<p style="color:#aabbcc">Hi</p>')
  })

  test('expands hex inside style blocks', () => {
    expect(ensureSixHex('<style>.a{color:#abc}</style>')).toBe('<style>.a{color:#aabbcc}</style>')
  })

  test('does not expand hex inside a quoted style tag', () => {
    expect(
      ensureSixHex(
        '<div title="a><style>x{color:#abc}</style>">Keep</div><style>a{color:#def}</style>',
      ),
    ).toBe('<div title="a><style>x{color:#abc}</style>">Keep</div><style>a{color:#ddeeff}</style>')
  })

  test('expands declaration values without changing id selectors', () => {
    expect(
      ensureSixHex(
        '<style>#abc { color: #def; } @media screen { #abc { border: 1px solid #abc; } }</style>',
      ),
    ).toBe(
      '<style>#abc { color: #ddeeff; } @media screen { #abc { border: 1px solid #aabbcc; } }</style>',
    )
  })

  test('does not touch non-css hex such as anchors', () => {
    expect(ensureSixHex('<a href="#abc">Jump</a>')).toBe('<a href="#abc">Jump</a>')
  })

  test('expands hex inside an Outlook conditional payload', () => {
    expect(ensureSixHex('<!--[if mso]><p style="color:#abc">Hi</p><![endif]-->')).toBe(
      '<!--[if mso]><p style="color:#aabbcc">Hi</p><![endif]-->',
    )
    expect(ensureSixHex('<!--[if mso]><style>.a{color:#abc}</style><![endif]-->')).toBe(
      '<!--[if mso]><style>.a{color:#aabbcc}</style><![endif]-->',
    )
  })

  test('leaves ordinary comments and quoted conditionals unchanged', () => {
    const comment = '<!-- color:#abc -->'
    expect(ensureSixHex(comment)).toBe(comment)
    const quoted = '<div title="<!--[if mso]><style>.a{color:#abc}</style><![endif]-->">Keep</div>'
    expect(ensureSixHex(quoted)).toBe(quoted)
  })

  test('recovers after a malformed declaration without expanding selectors', () => {
    expect(ensureSixHex('<style>#abc { broken; color: #def; border: 1px solid #123</style>')).toBe(
      '<style>#abc { broken; color: #ddeeff; border: 1px solid #112233</style>',
    )
  })
})
