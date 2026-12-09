import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { startPreviewServer } from './index'
import { createStaticRoutes } from './static'

describe('createStaticRoutes', () => {
  let rootDir: string
  let staticDir: string

  beforeEach(() => {
    rootDir = mkdtempSync(join(tmpdir(), 'preview-static-'))
    staticDir = join(rootDir, 'static')
    mkdirSync(join(staticDir, 'images'), { recursive: true })
    writeFileSync(join(staticDir, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    writeFileSync(join(staticDir, 'banner.jpg'), 'jpg-bytes')
    writeFileSync(join(staticDir, 'photo.jpeg'), 'jpeg-bytes')
    writeFileSync(join(staticDir, 'anim.gif'), 'gif-bytes')
    writeFileSync(join(staticDir, 'hero.webp'), 'webp-bytes')
    writeFileSync(join(staticDir, 'icon.svg'), '<svg></svg>')
    writeFileSync(join(staticDir, 'images', 'nested.png'), 'nested-png')
    writeFileSync(join(rootDir, 'secret.txt'), 'top-secret')
  })

  afterEach(() => {
    rmSync(rootDir, { recursive: true, force: true })
  })

  test.each([
    ['/static/logo.png', 'image/png'],
    ['/static/banner.jpg', 'image/jpeg'],
    ['/static/photo.jpeg', 'image/jpeg'],
    ['/static/anim.gif', 'image/gif'],
    ['/static/hero.webp', 'image/webp'],
    ['/static/icon.svg', 'image/svg+xml; charset=utf-8'],
    ['/static/images/nested.png', 'image/png'],
  ])('serves %s with Content-Type %s', async (path, expectedMime) => {
    const app = createStaticRoutes(staticDir)
    const res = await app.request(path)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe(expectedMime)
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  })

  test('returns 404 for missing files and missing static root', async () => {
    const app = createStaticRoutes(staticDir)
    const missing = await app.request('/static/missing.png')
    expect(missing.status).toBe(404)

    const noRootApp = createStaticRoutes(join(rootDir, 'does-not-exist'))
    const fromMissingRoot = await noRootApp.request('/static/logo.png')
    expect(fromMissingRoot.status).toBe(404)
  })

  test('rejects directory traversal attempts', async () => {
    const app = createStaticRoutes(staticDir)

    const encodedTraversal = await app.request('/static/%2e%2e/secret.txt')
    expect([400, 403, 404]).toContain(encodedTraversal.status)
    expect(await encodedTraversal.text()).not.toContain('top-secret')

    const backslashTraversal = await app.request('/static/..%5csecret.txt')
    expect([400, 403, 404]).toContain(backslashTraversal.status)
    expect(await backslashTraversal.text()).not.toContain('top-secret')

    const malformedEncoding = await app.request('/static/%E0%A4%A')
    expect(malformedEncoding.status).toBe(400)
  })

  test('rejects symlinks that escape the static root', async () => {
    const escapeLink = join(staticDir, 'escape.txt')
    symlinkSync(join(rootDir, 'secret.txt'), escapeLink)

    const app = createStaticRoutes(staticDir)
    const res = await app.request('/static/escape.txt')
    expect(res.status).toBe(403)
    expect(await res.text()).not.toContain('top-secret')
  })

  test('serves legitimate filenames starting with double dots', async () => {
    writeFileSync(join(staticDir, '..logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    const app = createStaticRoutes(staticDir)
    const res = await app.request('/static/..logo.png')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
  })

  test('returns 404 for dangling symlinks instead of throwing 500', async () => {
    symlinkSync(join(staticDir, 'does-not-exist.png'), join(staticDir, 'dangling.png'))
    const app = createStaticRoutes(staticDir)
    const res = await app.request('/static/dangling.png')
    expect(res.status).toBe(404)
  })
})

async function getFreePort(): Promise<number> {
  return await new Promise<number>((resolvePort, rejectPort) => {
    const srv = createServer()
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close((err) => (err ? rejectPort(err) : resolvePort(port)))
    })
  })
}

describe('startPreviewServer /static integration', () => {
  let rootDir: string
  let originalCwd: string

  beforeEach(() => {
    originalCwd = process.cwd()
    rootDir = mkdtempSync(join(tmpdir(), 'preview-server-static-'))
    mkdirSync(join(rootDir, 'emails', 'static'), { recursive: true })
    writeFileSync(
      join(rootDir, 'emails', 'welcome.tsx'),
      'export default function Welcome() { return <img src="/static/logo.png" alt="Logo" /> }',
    )
    writeFileSync(
      join(rootDir, 'emails', 'static', 'logo.png'),
      Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    )
    writeFileSync(join(rootDir, 'emails', 'secret.txt'), 'secret-outside-static')
    process.chdir(rootDir)
  })

  afterEach(() => {
    process.chdir(originalCwd)
    rmSync(rootDir, { recursive: true, force: true })
  })

  test('serves <dir>/static/* alongside /api/* without conflicts and blocks traversal', async () => {
    const port = await getFreePort()
    const server = await startPreviewServer({ dir: 'emails', port, tailwind: false })
    try {
      const assetRes = await fetch(`http://127.0.0.1:${port}/static/logo.png`)
      expect(assetRes.status).toBe(200)
      expect(assetRes.headers.get('content-type')).toBe('image/png')

      const apiRes = await fetch(`http://127.0.0.1:${port}/api/templates`)
      expect(apiRes.status).toBe(200)
      expect(await apiRes.json()).toEqual([{ name: 'Welcome' }])

      const traversalRes = await fetch(`http://127.0.0.1:${port}/static/%2e%2e/secret.txt`)
      expect([400, 403, 404]).toContain(traversalRes.status)
      expect(await traversalRes.text()).not.toContain('secret-outside-static')
    } finally {
      await server.close()
    }
  })

  test('disables /static/* when staticDir is false', async () => {
    const port = await getFreePort()
    const server = await startPreviewServer({
      dir: 'emails',
      port,
      tailwind: false,
      staticDir: false,
    })
    try {
      const assetRes = await fetch(`http://127.0.0.1:${port}/static/logo.png`)
      expect(assetRes.status).toBe(404)
    } finally {
      await server.close()
    }
  })
})
