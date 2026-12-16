import { expect, test } from 'bun:test'

import * as cli from './index'

// The package's programmatic API; a missing re-export breaks consumers without a type error
// in this package.
test('exposes the documented programmatic API', () => {
  expect(Object.keys(cli).sort()).toEqual([
    'checkTemplates',
    'definePreviewProps',
    'discoverTemplates',
    'exportTemplates',
    'extractPropsSchema',
    'mergePropsWithDefaults',
    'resolveComponent',
    'startPreviewServer',
  ])
  for (const value of Object.values(cli)) expect(typeof value).toBe('function')
})
