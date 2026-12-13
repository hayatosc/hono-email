import { describe, expect, test } from 'bun:test'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const pluginOf = async (load: () => Promise<{ default: () => unknown }>): Promise<unknown> =>
  (await load()).default()

describe('bundler entry points', () => {
  // Each entry must hand its bundler the hook shape that bundler calls, not just any function.
  test.each([
    ['vite', () => import('./vite'), 'transform'],
    ['rollup', () => import('./rollup'), 'transform'],
    ['rolldown', () => import('./rolldown'), 'transform'],
    ['farm', () => import('./farm'), 'transform'],
  ] as const)('%s plugin exposes a named transform hook', async (_name, load, hook) => {
    const plugin = await pluginOf(load)
    expect(isRecord(plugin) && plugin.name).toBe('hono-email-tailwind')
    const transform = isRecord(plugin) ? plugin[hook] : undefined
    // Rollup-style hooks may be `{ handler, filter }`; Farm's are `{ filters, executor }`.
    const handler = isRecord(transform) ? (transform.handler ?? transform.executor) : transform
    expect(typeof handler).toBe('function')
  })

  test.each([
    ['esbuild', () => import('./esbuild')],
    ['bun', () => import('./bun')],
  ] as const)('%s plugin exposes a named setup hook', async (_name, load) => {
    const plugin = await pluginOf(load)
    expect(isRecord(plugin) && plugin.name).toBe('hono-email-tailwind')
    expect(isRecord(plugin) && typeof plugin.setup).toBe('function')
  })

  test.each([
    ['webpack', () => import('./webpack')],
    ['rspack', () => import('./rspack')],
  ] as const)('%s plugin is an apply-able compiler plugin', async (_name, load) => {
    const plugin = await pluginOf(load)
    expect(isRecord(plugin) && typeof plugin.apply).toBe('function')
  })
})
