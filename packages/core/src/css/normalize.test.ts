import { describe, expect, test } from 'bun:test'

import {
  escapeSelector,
  normalizeCssValue,
  normalizeDeclarations,
  normalizeMediaQuery,
  resolveCssVariables,
} from './normalize'

describe('normalizeCssValue', () => {
  test.each([
    ['.5rem', '8px'],
    ['-.5rem', '-8px'],
    ['calc(.25rem * 4)', '16px'],
    ['calc(1.25 / .875)', '1.4285714285714286'],
  ])('normalizes a decimal without a leading zero: %s', (value, expected) => {
    expect(normalizeCssValue(value)).toBe(expected)
  })

  test('converts 1rem to 16px', () => {
    expect(normalizeCssValue('1rem')).toBe('16px')
  })

  test('converts 0.5rem to 8px', () => {
    expect(normalizeCssValue('0.5rem')).toBe('8px')
  })

  test('evaluates calc() with multiplication', () => {
    expect(normalizeCssValue('calc(4px * 3)')).toBe('12px')
  })

  test('evaluates calc() with division', () => {
    expect(normalizeCssValue('calc(12px / 3)')).toBe('4px')
  })

  test('evaluates calc() with unitless operands', () => {
    expect(normalizeCssValue('calc(6 * 7)')).toBe('42')
  })

  test('normalizes whitespace', () => {
    expect(normalizeCssValue('  1rem   2rem  ')).toBe('16px 32px')
  })
})

describe('resolveCssVariables', () => {
  test('keeps literals intact in nested fallbacks', () => {
    const css = 'var(--missing, var(--other, "A ) var(--label)  B"))'
    expect(resolveCssVariables(css, { '--label': 'red' })).toBe('"A ) var(--label)  B"')
  })

  test('resolves simple variable', () => {
    expect(resolveCssVariables('var(--color)', { '--color': 'red' })).toBe('red')
  })

  test('resolves nested variable', () => {
    expect(resolveCssVariables('var(--a)', { '--a': 'var(--b)', '--b': 'deep' })).toBe('deep')
  })

  test('uses fallback value for unknown variable', () => {
    expect(resolveCssVariables('var(--missing, blue)', {})).toBe('blue')
  })

  test('leaves unknown variable as-is when no fallback', () => {
    expect(resolveCssVariables('var(--unknown)', {})).toBe('var(--unknown)')
  })

  test('leaves the original reference intact when acyclic expansion exceeds its budget', () => {
    const vars = { '--a': 'var(--b) '.repeat(256), '--b': 'x'.repeat(256) }
    expect(resolveCssVariables('var(--a)', vars)).toBe('var(--a)')
  })

  test('stops at maximum depth (8 levels)', () => {
    const vars: Record<string, string> = {}
    for (let i = 0; i < 10; i++) {
      vars[`--v${i}`] = i < 9 ? `var(--v${i + 1})` : 'final'
    }
    const result = resolveCssVariables('var(--v0)', vars)
    expect(result).not.toBe('final')
  })
})

describe('normalizeMediaQuery', () => {
  test('converts width >= to min-width', () => {
    expect(normalizeMediaQuery('(width >= 768px)')).toBe('(min-width:768px)')
  })

  test('converts width <= to max-width', () => {
    expect(normalizeMediaQuery('(width <= 1024px)')).toBe('(max-width:1024px)')
  })

  test('leaves other queries as-is', () => {
    expect(normalizeMediaQuery('(hover: hover)')).toBe('(hover: hover)')
  })
})

describe('normalizeDeclarations', () => {
  test('normalizes oklch chroma without a leading zero', () => {
    expect(normalizeDeclarations({ color: 'oklch(63.7% .237 25.331)' }, {})).toEqual({
      color: '#fb2c36',
    })
  })

  test('expands border-block to border-top and border-bottom', () => {
    const result = normalizeDeclarations({ 'border-block': '1px' }, {})
    expect(result['border-top']).toBe('1px')
    expect(result['border-bottom']).toBe('1px')
    expect(result['border-block']).toBeUndefined()
  })

  test('a custom property set in the rule wins over the @property initial value', () => {
    const result = normalizeDeclarations(
      {
        '--tw-shadow': '0 4px 6px -1px #0000001a',
        'box-shadow': 'var(--tw-inset-shadow, 0 0 #0000), var(--tw-shadow)',
      },
      { '--tw-shadow': '0 0 #0000' },
    )

    expect(result['box-shadow']).toBe('0 0 #0000, 0 4px 6px -1px #0000001a')
  })

  test('expands logical border longhands emitted by Tailwind v4', () => {
    expect(
      normalizeDeclarations(
        {
          'border-inline-width': '1px',
          'border-inline-style': 'solid',
          'border-block-start-color': '#111111',
        },
        {},
      ),
    ).toEqual({
      'border-left-width': '1px',
      'border-right-width': '1px',
      'border-left-style': 'solid',
      'border-right-style': 'solid',
      'border-top-color': '#111111',
      // Existing rule: any border width implies a style for clients without a default.
      'border-style': 'solid',
    })
  })

  test('splits a two-value logical axis shorthand into start and end', () => {
    expect(normalizeDeclarations({ 'padding-block': '4px 8px' }, {})).toEqual({
      'padding-top': '4px',
      'padding-bottom': '8px',
    })
    expect(normalizeDeclarations({ 'border-inline': '1px solid red' }, {})).toEqual({
      'border-left': '1px solid red',
      'border-right': '1px solid red',
    })
  })

  test('expands margin-inline to margin-left and margin-right', () => {
    const result = normalizeDeclarations({ 'margin-inline': '10px' }, {})
    expect(result['margin-left']).toBe('10px')
    expect(result['margin-right']).toBe('10px')
  })

  test('aliases text-decoration-line to text-decoration', () => {
    const result = normalizeDeclarations({ 'text-decoration-line': 'underline' }, {})
    expect(result['text-decoration']).toBe('underline')
    expect(result['text-decoration-line']).toBeUndefined()
  })

  test('normalizes rgb color on color property', () => {
    const result = normalizeDeclarations({ color: 'rgb(255 0 0)' }, {})
    expect(result['color']).toBe('#ff0000')
  })

  test('normalizes rgb with alpha 1 to hex', () => {
    const result = normalizeDeclarations({ 'background-color': 'rgb(0 128 255 / 1)' }, {})
    expect(result['background-color']).toBe('#0080ff')
  })

  test('normalizes oklch color', () => {
    const result = normalizeDeclarations({ color: 'oklch(50% 0.15 180)' }, {})
    expect(result['color']).toMatch(/^#[0-9a-f]{6}$/)
  })

  test('resolves --tw-* variables and removes them', () => {
    const result = normalizeDeclarations(
      {
        '--tw-border-opacity': '0.5',
        'border-color': 'var(--tw-border-opacity)',
      },
      {},
    )
    expect(result['--tw-border-opacity']).toBeUndefined()
    expect(result['border-color']).toBe('0.5')
  })

  test('skips empty property', () => {
    const result = normalizeDeclarations({ '': 'value' }, {})
    expect(Object.keys(result)).toHaveLength(0)
  })

  test('skips empty value', () => {
    const result = normalizeDeclarations({ color: '' }, {})
    expect(result['color']).toBeUndefined()
  })

  test('auto-inserts border-style when border-width is present', () => {
    const result = normalizeDeclarations({ 'border-width': '1px' }, {})
    expect(result['border-style']).toBe('solid')
  })

  test('does not auto-insert border-style if already set', () => {
    const result = normalizeDeclarations({ 'border-width': '1px', 'border-style': 'dashed' }, {})
    expect(result['border-style']).toBe('dashed')
  })

  test('resolves theme variables via resolveCssVariables', () => {
    const result = normalizeDeclarations(
      { color: 'var(--theme-color)' },
      { '--theme-color': '#abc123' },
    )
    expect(result['color']).toBe('#abc123')
  })
})

describe('escapeSelector', () => {
  test('escapes special characters', () => {
    expect(escapeSelector('a.b:c@d')).toBe('a\\.b\\:c\\@d')
  })

  test('leaves normal characters unchanged', () => {
    expect(escapeSelector('abc-123_XYZ')).toBe('abc-123_XYZ')
  })
})
