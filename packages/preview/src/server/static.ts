import { readFileSync, realpathSync, statSync } from 'node:fs'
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

function isPathOutsideRoot(rel: string): boolean {
  return (
    rel === '' || rel === '..' || rel.startsWith('../') || rel.startsWith('..\\') || isAbsolute(rel)
  )
}

function getFsErrorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const { code } = error
    return typeof code === 'string' ? code : undefined
  }
  return undefined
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

    let realRoot: string
    try {
      if (!statSync(resolvedRoot).isDirectory()) {
        return c.text('Not found', 404)
      }
      realRoot = realpathSync(resolvedRoot)
    } catch (error) {
      const code = getFsErrorCode(error)
      return code === 'EACCES' || code === 'EPERM'
        ? c.text('Forbidden', 403)
        : c.text('Not found', 404)
    }

    const filePath = resolve(resolvedRoot, decodedSubpath)
    const rel = relative(resolvedRoot, filePath)
    if (isPathOutsideRoot(rel)) {
      return c.text('Forbidden', 403)
    }

    // Resolve symlinks to ensure targets cannot escape the configured static root.
    let realFile: string
    try {
      realFile = realpathSync(filePath)
      if (!statSync(realFile).isFile()) {
        return c.text('Not found', 404)
      }
    } catch (error) {
      const code = getFsErrorCode(error)
      return code === 'EACCES' || code === 'EPERM'
        ? c.text('Forbidden', 403)
        : c.text('Not found', 404)
    }

    const realRel = relative(realRoot, realFile)
    if (isPathOutsideRoot(realRel)) {
      return c.text('Forbidden', 403)
    }

    const contentType =
      STATIC_ASSET_MIME[extname(realFile).toLowerCase()] ?? 'application/octet-stream'
    try {
      const body = readFileSync(realFile)
      return new Response(body, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'X-Content-Type-Options': 'nosniff',
        },
      })
    } catch (error) {
      const code = getFsErrorCode(error)
      return code === 'EACCES' || code === 'EPERM'
        ? c.text('Forbidden', 403)
        : c.text('Not found', 404)
    }
  })
}
