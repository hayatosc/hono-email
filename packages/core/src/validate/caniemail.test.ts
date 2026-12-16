import { describe, expect, test } from 'bun:test'

import { classifyRatio, computeSupportRatio } from './caniemail'

describe('computeSupportRatio', () => {
  test('uses the numerically latest version of each platform', () => {
    // '10' sorts before '9' as text; the latest Gmail here no longer supports the feature.
    const ratio = computeSupportRatio({
      gmail: { desktop: { '9': 'y', '10': 'n' } },
      outlook: { windows: { '2019': 'y' } },
    })
    expect(ratio).toBe(0.5)
  })

  test('counts partial support with notes as supported and skips empty platforms', () => {
    const ratio = computeSupportRatio({
      apple: { ios: { '17': 'a #1' } },
      yahoo: { web: {} },
      gmail: { android: { '2024': 'N' } },
    })
    expect(ratio).toBe(0.5)
  })

  test('is 0 with no data rather than NaN', () => {
    expect(computeSupportRatio({})).toBe(0)
  })
})

describe('classifyRatio', () => {
  test('applies the 80% and 50% thresholds inclusively', () => {
    expect(classifyRatio(0.8)).toBe('supported')
    expect(classifyRatio(0.79)).toBe('warn')
    expect(classifyRatio(0.5)).toBe('warn')
    expect(classifyRatio(0.49)).toBe('unsupported')
  })
})
