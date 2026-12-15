import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { createServer as createHttpServer, type ServerResponse } from 'node:http'
import { dirname, extname, isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { getRequestListener } from '@hono/node-server'
import {
  createServer as createViteServer,
  isRunnableDevEnvironment,
  normalizePath,
  type PluginOption,
} from 'vite'

import { invalidateTemplateDiscovery } from '../discovery/index.js'
import { getLiveUpdateType } from './hmr.js'
import { createApiRoutes } from './routes.js'
import { createStaticRoutes } from './static.js'
import { loadEmailTailwindPlugins } from './tailwind.js'

export type PreviewServerOptions = {
  dir: string
  port: number
  host?: string | undefined
  file?: string | undefined
  /** Select email Tailwind integration; auto detects project dependencies and Tailwind configs. */
  tailwind?: boolean | 'auto' | undefined
  /** Directory served at `/static/*` (defaults to `<dir>/static`). Pass `false` to disable. */
  staticDir?: string | false | undefined
}

export type PreviewServer = {
  close: () => Promise<void>
}

export {
  detectPostCssConfig,
  detectTailwindConfig,
  detectTailwindInFile,
  detectTailwindInPackageJson,
  detectViteConfigHasTailwind,
  isObject,
} from './tailwind.js'

function resolvePackageRoot(): string {
  let dir = fileURLToPath(new URL('..', import.meta.url))
  while (dir !== dirname(dir)) {
    if (existsSync(resolve(dir, 'package.json'))) {
      return dir
    }
    dir = dirname(dir)
  }
  throw new Error('Could not resolve preview package root')
}

// `prebuilt` is false when serving raw client sources from `src/client` (this
// repo's dev workflow, where Vite transforms `.tsx` on the fly), and true when
// serving the compiled assets shipped in `dist/client` (the published package).
function resolveClient(): { dir: string; prebuilt: boolean } {
  const packageRoot = resolvePackageRoot()
  const srcClient = resolve(packageRoot, 'src/client')
  if (existsSync(resolve(srcClient, 'index.html'))) {
    return { dir: srcClient, prebuilt: false }
  }
  const distClient = resolve(packageRoot, 'dist/client')
  if (existsSync(resolve(distClient, 'index.html'))) {
    return { dir: distClient, prebuilt: true }
  }
  throw new Error('Could not resolve preview client assets')
}

export function prepareClientHtml(clientDir: string, html: string): string {
  const fsPath = clientDir.replace(/\\/g, '/')
  const base = `/@fs${fsPath.startsWith('/') ? '' : '/'}${fsPath}`

  return rewriteOutsideComments(html, (segment) =>
    segment
      .replace(/<link\b[^>]*?\shref=["']\.\/styles\.css["'][^>]*?>/g, (match) =>
        match.replace('./styles.css', `${base}/styles.css`),
      )
      .replace(/<script\b[^>]*?\ssrc=["']\.\/app\.tsx["'][^>]*?>/g, (match) =>
        match.replace('./app.tsx', `${base}/app.tsx`),
      ),
  )
}

// Comments are copied unchanged, so a commented-out tag with the same attribute is not
// rewritten. They are found by string search; `<!-->` and an unterminated `<!--` end where
// the HTML parser ends them.
const rewriteOutsideComments = (html: string, rewrite: (segment: string) => string): string => {
  let output = ''
  let cursor = 0
  while (cursor < html.length) {
    const open = html.indexOf('<!--', cursor)
    if (open < 0) {
      output += rewrite(html.slice(cursor))
      break
    }
    output += rewrite(html.slice(cursor, open))
    const close = html.indexOf('-->', open + 2)
    const end = close < 0 ? html.length : close + 3
    output += html.slice(open, end)
    cursor = end
  }
  return output
}

const STATIC_MIME: Record<string, string> = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
}

// The subset of `ServerResponse` that `serveStaticAsset` writes to, kept minimal
// so it can be exercised with a plain object in tests.
type AssetResponse = {
  writeHead(status: number, headers?: Record<string, string>): void
  end(chunk?: string | Buffer): void
}

// Serve a compiled client asset from `dist/client`. `resolve` normalizes any
// `..` segments; the relative-path check rejects anything that escapes the root
// (including sibling directories that merely share its prefix).
export function serveStaticAsset(rootDir: string, pathname: string, res: AssetResponse): void {
  const filePath = resolve(rootDir, `.${pathname}`)
  const rel = relative(rootDir, filePath)
  if (
    rel.startsWith('..') ||
    isAbsolute(rel) ||
    !existsSync(filePath) ||
    !statSync(filePath).isFile()
  ) {
    res.writeHead(404)
    res.end('Not found')
    return
  }
  res.writeHead(200, {
    'Content-Type': STATIC_MIME[extname(filePath)] ?? 'application/octet-stream',
  })
  res.end(readFileSync(filePath))
}

const TEMPLATE_EXTENSION = /\.(tsx|jsx)$/

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

// DNS rebinding: a page on an attacker's domain that resolves to 127.0.0.1 reaches the
// server with its own name in Host. A loopback-bound server only answers to local names
// and IP literals; binding another host is an explicit choice to be reachable by name.
export function isAllowedPreviewHost(hostHeader: string | undefined, bindHost: string): boolean {
  if (!LOOPBACK_HOSTS.has(bindHost)) return true
  if (hostHeader === undefined) return true
  const hostname = hostHeader.trim().toLowerCase().replace(/:\d+$/, '')
  return (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) ||
    /^\[[0-9a-f:.]+\]$/.test(hostname)
  )
}

export async function startPreviewServer(options: PreviewServerOptions): Promise<PreviewServer> {
  const { dir, port, host = '127.0.0.1', file, tailwind = 'auto', staticDir } = options

  const rootDir = process.cwd()
  const templateDir = resolve(rootDir, dir)
  const viteConfigFile = file ? resolve(rootDir, file) : null
  if (viteConfigFile) {
    if (!existsSync(viteConfigFile)) {
      throw new Error(`Vite config file "${viteConfigFile}" does not exist.`)
    }
    if (!statSync(viteConfigFile).isFile()) {
      throw new Error(`Vite config file "${viteConfigFile}" is not a file.`)
    }
  }
  if (!existsSync(templateDir)) {
    throw new Error(`Template directory "${templateDir}" does not exist.`)
  }

  // Vite normalizes module paths to forward slashes and resolves symlinks;
  // compare canonical paths so loader and HMR checks use the same root.
  const normalizedTemplateDir = normalizePath(realpathSync(templateDir))
  // Match on the directory boundary so a sibling like `emails-backup/` whose
  // path shares the prefix is not mistaken for a template.
  const templateDirPrefix = normalizedTemplateDir.endsWith('/')
    ? normalizedTemplateDir
    : `${normalizedTemplateDir}/`
  const isTemplateFile = (file: string | null): boolean =>
    typeof file === 'string' &&
    normalizePath(file).startsWith(templateDirPrefix) &&
    TEMPLATE_EXTENSION.test(file)

  const { dir: clientDir, prebuilt: clientPrebuilt } = resolveClient()
  // Open SSE connections used to push template-update events to the browser.
  // This replaces Vite's HMR channel so the published (compiled) client, which
  // has no `import.meta.hot`, still live-reloads when a template changes.
  const liveClients = new Set<ServerResponse>()
  const plugins: PluginOption[] = []

  plugins.push(
    ...(await loadEmailTailwindPlugins({ rootDir, tailwind, viteConfigFile, isTemplateFile })),
  )

  plugins.push({
    name: 'hono-email-preview-hmr',
    hotUpdate(options) {
      // Only react to SSR module-graph changes. Edits to the preview shell live
      // in the client environment and are handled by Vite's normal client HMR.
      if (this.environment.name !== 'ssr') {
        return
      }

      // `options.file` covers direct template edits even when the template is
      // not yet in the module graph; the importer walk covers shared components
      // a template imports (which live outside `templateDir`).
      const updateType = getLiveUpdateType(options.file, options.modules, isTemplateFile)
      if (!updateType) {
        return
      }

      if (updateType === 'templates-changed') {
        invalidateTemplateDiscovery(templateDir)
      }

      for (const res of liveClients) {
        try {
          res.write(`event: ${updateType}\ndata: update\n\n`)
        } catch {
          liveClients.delete(res)
        }
      }
      options.server.config.logger.info(
        `template updated: ${relative(rootDir, resolve(options.file))}`,
        { timestamp: true },
      )
      // Return nothing so Vite still applies its default SSR invalidation; the
      // module runner then re-evaluates on the next `runner.import`.
    },
  })

  const server = createHttpServer()

  const vite = await createViteServer({
    root: rootDir,
    // The preview server's plugin set is intentionally self-contained (see
    // `plugins` above), so a user's vite.config.* is never auto-detected —
    // it must be opted into explicitly via `--file`, since merging it in
    // can inject plugins that break the preview.
    configFile: viteConfigFile ?? false,
    server: {
      middlewareMode: true,
      hmr: { server },
      fs: {
        allow: [rootDir, templateDir, clientDir, resolvePackageRoot()],
      },
    },
    ssr: {
      noExternal: ['hono-email', /@hono-email/],
      // Vite defaults to Node conditions even when its module runner uses Bun.
      ...(process.versions.bun ? { resolve: { externalConditions: ['bun', 'node'] } } : {}),
    },
    appType: 'custom',
    logLevel: 'info',
    plugins,
  })

  const ssrEnv = vite.environments.ssr
  if (!isRunnableDevEnvironment(ssrEnv)) {
    await vite.close()
    throw new Error('Vite SSR environment is not runnable')
  }
  const honoApp = createApiRoutes((url) => ssrEnv.runner.import(url), templateDir)
  // The adapter's replacement Response can lock streams used by htmlrewriter.
  const honoHandler = getRequestListener(honoApp.fetch.bind(honoApp), {
    overrideGlobalObjects: false,
  })

  const resolvedStaticDir =
    staticDir === false
      ? null
      : typeof staticDir === 'string' && staticDir.length > 0
        ? resolve(rootDir, staticDir)
        : resolve(templateDir, 'static')
  const staticApp = resolvedStaticDir ? createStaticRoutes(resolvedStaticDir) : null
  const staticHandler = staticApp
    ? getRequestListener(staticApp.fetch.bind(staticApp), {
        overrideGlobalObjects: false,
      })
    : null

  server.on('request', (req, res) => {
    let pathname: string
    try {
      // The Host header is client-controlled; a malformed one must not throw out of the listener.
      pathname = new URL(req.url ?? '/', 'http://localhost').pathname
    } catch {
      res.writeHead(400).end()
      return
    }

    if (req.headers.host !== undefined && !URL.canParse(`http://${req.headers.host}`)) {
      res.writeHead(400).end()
      return
    }
    if (!isAllowedPreviewHost(req.headers.host, host)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' }).end('Forbidden host')
      return
    }

    if (pathname === '/__live') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      })
      res.write(':ok\n\n')
      liveClients.add(res)
      req.on('close', () => liveClients.delete(res))
      return
    }

    if (pathname === '/' || pathname === '') {
      const html = readFileSync(resolve(clientDir, 'index.html'), 'utf-8')
      if (clientPrebuilt) {
        res.writeHead(200, { 'Content-Type': 'text/html' })
        res.end(html)
        return
      }
      const prepared = prepareClientHtml(clientDir, html)
      vite
        .transformIndexHtml(pathname, prepared)
        .then((transformed) => {
          res.writeHead(200, { 'Content-Type': 'text/html' })
          res.end(transformed)
        })
        .catch((err: unknown) => {
          console.error('Failed to transform index.html:', err)
          res.writeHead(500, { 'Content-Type': 'text/plain' })
          res.end('Internal server error')
        })
      return
    }

    if (pathname.startsWith('/api')) {
      void honoHandler(req, res)
      return
    }

    if (staticHandler && pathname.startsWith('/static/')) {
      void staticHandler(req, res)
      return
    }

    if (clientPrebuilt) {
      serveStaticAsset(clientDir, pathname, res)
      return
    }

    vite.middlewares(req, res, () => {
      res.writeHead(404)
      res.end('Not found')
    })
  })

  try {
    await new Promise<void>((resolve, reject) => {
      server.on('error', reject)
      server.listen(port, host, () => resolve())
    })
  } catch (err) {
    // Vite's watchers would otherwise keep the process alive after a failed start.
    await vite.close()
    throw err
  }

  vite.config.logger.info(
    `\n  hono-email preview ready → http://${host === '0.0.0.0' ? 'localhost' : host}:${port}\n`,
    {
      timestamp: false,
    },
  )

  return {
    close: async () => {
      for (const res of liveClients) {
        try {
          res.end()
        } catch {
          // ignore errors from already-closed connections
        }
      }
      liveClients.clear()
      invalidateTemplateDiscovery(templateDir)
      if ('closeAllConnections' in server && typeof server.closeAllConnections === 'function') {
        server.closeAllConnections()
      }
      await new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) {
            if (typeof err === 'object' && 'code' in err && err.code === 'ERR_SERVER_NOT_RUNNING') {
              resolve()
            } else {
              reject(err)
            }
          } else {
            resolve()
          }
        })
      })
      await vite.close()
    },
  }
}
