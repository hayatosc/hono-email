import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { extname, isAbsolute, relative, resolve } from 'node:path'

import { Hono } from 'hono'

export const STATIC_ASSET_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf',
}

export function createStaticRoutes(staticDir: string): Hono {
  const resolvedRoot = resolve(staticDir)

  return new Hono().get('/static/*', (c) => {
    const rawSubpath = c.req.path.slice('/static/'.length)
    if (!rawSubpath) {
      return c.text('Not found', 404)
    }

    let decodedSubpath: string
    try {
      decodedSubpath = decodeURIComponent(rawSubpath)
    } catch {
      return c.text('Bad request', 400)
    }

    if (decodedSubpath.includes('\0') || decodedSubpath.includes('\\')) {
      return c.text('Forbidden', 403)
    }

    const segments = decodedSubpath.split('/')
    if (segments.some((segment) => segment === '..')) {
      return c.text('Forbidden', 403)
    }

    if (!existsSync(resolvedRoot) || !statSync(resolvedRoot).isDirectory()) {
      return c.text('Not found', 404)
    }

    const filePath = resolve(resolvedRoot, decodedSubpath)
    const rel = relative(resolvedRoot, filePath)
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
      return c.text('Forbidden', 403)
    }

    if (!existsSync(filePath) || !statSync(filePath).isFile()) {
      return c.text('Not found', 404)
    }

    // Resolve symlinks to ensure targets cannot escape the configured static root.
    const realRoot = realpathSync(resolvedRoot)
    const realFile = realpathSync(filePath)
    const realRel = relative(realRoot, realFile)
    if (realRel === '' || realRel.startsWith('..') || isAbsolute(realRel)) {
      return c.text('Forbidden', 403)
    }

    const contentType =
      STATIC_ASSET_MIME[extname(realFile).toLowerCase()] ?? 'application/octet-stream'
    const body = readFileSync(realFile)
    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'X-Content-Type-Options': 'nosniff',
      },
    })
  })
}
