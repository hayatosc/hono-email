import { describe, expect, test, beforeAll, afterAll } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync, rmSync, symlinkSync } from 'node:fs'
import { createRequire } from 'node:module'
import { connect, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'

import { throwingRejection } from '../../../../test-utils/promise'
import {
  detectTailwindConfig,
  detectPostCssConfig,
  detectViteConfigHasTailwind,
  detectTailwindInFile,
  detectTailwindInPackageJson,
  isAllowedPreviewHost,
  prepareClientHtml,
  serveStaticAsset,
  isObject,
  startPreviewServer,
} from './index'

describe('isObject', () => {
  test('returns true for plain objects', () => {
    expect(isObject({})).toBe(true)
    expect(isObject({ a: 1 })).toBe(true)
  })

  test('returns false for null', () => {
    expect(isObject(null)).toBe(false)
  })

  test('returns false for arrays', () => {
    expect(isObject([])).toBe(false)
    expect(isObject([1, 2])).toBe(false)
  })

  test('returns false for primitives', () => {
    expect(isObject(42)).toBe(false)
    expect(isObject('string')).toBe(false)
    expect(isObject(true)).toBe(false)
    expect(isObject(undefined)).toBe(false)
  })
})

describe('detectTailwindConfig', () => {
  let tempDir: string

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'preview-detect-tw-'))
  })

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  test('returns path when tailwind.config.js exists', () => {
    const dir = mkdtempSync(join(tempDir, 'tw-js-'))
    writeFileSync(join(dir, 'tailwind.config.js'), 'module.exports = {}')
    const result = detectTailwindConfig(dir)
    expect(result).toBe(join(dir, 'tailwind.config.js'))
  })

  test('returns path when tailwind.config.ts exists', () => {
    const dir = mkdtempSync(join(tempDir, 'tw-ts-'))
    writeFileSync(join(dir, 'tailwind.config.ts'), 'export default {}')
    const result = detectTailwindConfig(dir)
    expect(result).toBe(join(dir, 'tailwind.config.ts'))
  })

  test('returns null when no config exists', () => {
    const dir = mkdtempSync(join(tempDir, 'tw-none-'))
    const result = detectTailwindConfig(dir)
    expect(result).toBeNull()
  })
})

describe('detectPostCssConfig', () => {
  let tempDir: string

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'preview-detect-postcss-'))
  })

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  test('returns false for a generic PostCSS config', () => {
    const dir = mkdtempSync(join(tempDir, 'postcss-yes-'))
    writeFileSync(join(dir, 'postcss.config.js'), 'module.exports = {}')
    expect(detectPostCssConfig(dir)).toBe(false)
  })

  test('returns true for a PostCSS config referencing Tailwind', () => {
    const dir = mkdtempSync(join(tempDir, 'postcss-tailwind-'))
    writeFileSync(
      join(dir, 'postcss.config.mjs'),
      "export default { plugins: { '@tailwindcss/postcss': {} } }",
    )
    expect(detectPostCssConfig(dir)).toBe(true)
  })

  test('returns false when no config exists', () => {
    const dir = mkdtempSync(join(tempDir, 'postcss-no-'))
    expect(detectPostCssConfig(dir)).toBe(false)
  })
})

describe('detectViteConfigHasTailwind', () => {
  let tempDir: string

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'preview-detect-vite-'))
  })

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  test('returns true when vite.config.ts contains tailwindcss', () => {
    const dir = mkdtempSync(join(tempDir, 'vite-tw-'))
    writeFileSync(join(dir, 'vite.config.ts'), "import tailwindcss from 'tailwindcss'")
    expect(detectViteConfigHasTailwind(dir)).toBe(true)
  })

  test('returns true when vite.config.ts contains @tailwindcss/vite', () => {
    const dir = mkdtempSync(join(tempDir, 'vite-tw-vite-'))
    writeFileSync(join(dir, 'vite.config.ts'), "import tailwindcss from '@tailwindcss/vite'")
    expect(detectViteConfigHasTailwind(dir)).toBe(true)
  })

  test('returns false when vite.config.ts does not contain tailwind', () => {
    const dir = mkdtempSync(join(tempDir, 'vite-no-tw-'))
    writeFileSync(join(dir, 'vite.config.ts'), "import react from '@vitejs/plugin-react'")
    expect(detectViteConfigHasTailwind(dir)).toBe(false)
  })

  test('returns false when no vite config exists', () => {
    const dir = mkdtempSync(join(tempDir, 'vite-none-'))
    expect(detectViteConfigHasTailwind(dir)).toBe(false)
  })
})

describe('detectTailwindInFile', () => {
  let tempDir: string

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'preview-detect-file-'))
  })

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  test('returns true when the file contains tailwindcss', () => {
    const path = join(tempDir, 'app.vite.config.ts')
    writeFileSync(path, "import tailwindcss from '@tailwindcss/vite'")
    expect(detectTailwindInFile(path)).toBe(true)
  })

  test('returns false when the file does not contain tailwind', () => {
    const path = join(tempDir, 'plain.vite.config.ts')
    writeFileSync(path, "import react from '@vitejs/plugin-react'")
    expect(detectTailwindInFile(path)).toBe(false)
  })

  test('returns false when the file does not exist', () => {
    expect(detectTailwindInFile(join(tempDir, 'missing.vite.config.ts'))).toBe(false)
  })
})

describe('detectTailwindInPackageJson', () => {
  let tempDir: string

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'preview-detect-pkg-'))
  })

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  test('returns true when tailwindcss is in dependencies', () => {
    const dir = mkdtempSync(join(tempDir, 'pkg-deps-'))
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ dependencies: { tailwindcss: '^4.0.0' } }),
    )
    expect(detectTailwindInPackageJson(dir)).toBe(true)
  })

  test('returns true when @tailwindcss/vite is in devDependencies', () => {
    const dir = mkdtempSync(join(tempDir, 'pkg-devdeps-'))
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ devDependencies: { '@tailwindcss/vite': '^4.0.0' } }),
    )
    expect(detectTailwindInPackageJson(dir)).toBe(true)
  })

  test('returns false when neither is present', () => {
    const dir = mkdtempSync(join(tempDir, 'pkg-notw-'))
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ dependencies: { react: '^18.0.0' } }))
    expect(detectTailwindInPackageJson(dir)).toBe(false)
  })

  test('returns false when package.json does not exist', () => {
    const dir = mkdtempSync(join(tempDir, 'pkg-none-'))
    expect(detectTailwindInPackageJson(dir)).toBe(false)
  })
})

describe('prepareClientHtml', () => {
  test('replaces href="./styles.css" with correct path', () => {
    const html = '<link href="./styles.css" rel="stylesheet">'
    const result = prepareClientHtml('/client/dir', html)
    expect(result).toContain('href="/@fs/client/dir/styles.css"')
    expect(result).not.toContain('./styles.css')
  })

  test('replaces src="./app.tsx" with correct path', () => {
    const html = '<script type="module" src="./app.tsx"></script>'
    const result = prepareClientHtml('/client/dir', html)
    expect(result).toContain('src="/@fs/client/dir/app.tsx"')
    expect(result).not.toContain('./app.tsx')
  })

  test('handles Windows-style paths (backslashes)', () => {
    const html = '<link href="./styles.css" rel="stylesheet">'
    const result = prepareClientHtml('C:\\Users\\test\\client', html)
    expect(result).toContain('href="/@fs/C:/Users/test/client/styles.css"')
  })

  test('keeps placeholder-like text and handles short and unterminated comments', () => {
    const html =
      '<p>__HTML_COMMENT_ID_0__</p><!--><link href="./styles.css" rel="stylesheet"><!-- <script src="./app.tsx">'
    const result = prepareClientHtml('/client/dir', html)

    expect(result).toBe(
      '<p>__HTML_COMMENT_ID_0__</p><!--><link href="/@fs/client/dir/styles.css" rel="stylesheet"><!-- <script src="./app.tsx">',
    )
  })

  test('does not replace occurrences inside HTML comments or data attributes', () => {
    const html = `
      <!-- <link href="./styles.css" rel="stylesheet"> -->
      <link href="./styles.css" rel="stylesheet">
      <meta data-example="src=&quot;./app.tsx&quot;">
      <script type="module" src="./app.tsx"></script>
    `
    const result = prepareClientHtml('/client/dir', html)
    expect(result.match(/href="\/@fs\/client\/dir\/styles\.css"/g)?.length).toBe(1)
    expect(result.match(/src="\/@fs\/client\/dir\/app\.tsx"/g)?.length).toBe(1)
  })
})

describe('serveStaticAsset', () => {
  let rootDir: string

  type MockRes = {
    statusCode: number | null
    headers: Record<string, string> | null
    body: string | null
  }

  const createRes = (mock: MockRes) => ({
    writeHead(status: number, headers?: Record<string, string>) {
      mock.statusCode = status
      mock.headers = headers ?? null
    },
    end(chunk?: string | Buffer) {
      mock.body = chunk == null ? '' : chunk.toString()
    },
  })

  beforeAll(() => {
    rootDir = mkdtempSync(join(tmpdir(), 'preview-static-'))
    writeFileSync(join(rootDir, 'app.js'), 'console.log(1)')
  })

  afterAll(() => {
    rmSync(rootDir, { recursive: true, force: true })
  })

  test('serves an existing file with the matching content type', () => {
    const mock: MockRes = { statusCode: null, headers: null, body: null }
    serveStaticAsset(rootDir, '/app.js', createRes(mock))
    expect(mock.statusCode).toBe(200)
    expect(mock.headers).toEqual({ 'Content-Type': 'text/javascript' })
    expect(mock.body).toBe('console.log(1)')
  })

  test('returns 404 for a missing file', () => {
    const mock: MockRes = { statusCode: null, headers: null, body: null }
    serveStaticAsset(rootDir, '/missing.js', createRes(mock))
    expect(mock.statusCode).toBe(404)
  })

  test('rejects path traversal outside the root', () => {
    const mock: MockRes = { statusCode: null, headers: null, body: null }
    serveStaticAsset(rootDir, '/../../etc/passwd', createRes(mock))
    expect(mock.statusCode).toBe(404)
  })

  test('rejects a sibling directory that shares the root prefix', () => {
    const siblingDir = `${rootDir}-evil`
    mkdirSync(siblingDir, { recursive: true })
    writeFileSync(join(siblingDir, 'secret.txt'), 'secret')
    try {
      const mock: MockRes = { statusCode: null, headers: null, body: null }
      serveStaticAsset(rootDir, `/../${basename(siblingDir)}/secret.txt`, createRes(mock))
      expect(mock.statusCode).toBe(404)
    } finally {
      rmSync(siblingDir, { recursive: true, force: true })
    }
  })
})

describe('startPreviewServer', () => {
  let tempDir: string

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'preview-server-tw-'))
  })

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  test('throws descriptive error when the project Tailwind plugin peer is missing', async () => {
    const dir = mkdtempSync(join(tempDir, 'tw-server-'))
    writeFileSync(join(dir, 'tailwind.config.js'), 'module.exports = {}')
    const tailwindDir = join(dir, 'node_modules/tailwindcss')
    mkdirSync(tailwindDir, { recursive: true })
    writeFileSync(join(tailwindDir, 'package.json'), JSON.stringify({ main: './index.js' }))
    writeFileSync(join(tailwindDir, 'index.js'), 'module.exports = {}')
    writeFileSync(
      join(dir, 'vite.config.ts'),
      "throw new Error('Missing project plugin was ignored')",
    )

    const originalCwd = process.cwd()
    process.chdir(dir)

    try {
      expect(
        await throwingRejection(startPreviewServer({ dir: '.', port: 0, file: 'vite.config.ts' })),
      ).toThrow(
        'Tailwind integration requires "@hono-email/tailwind-plugin" to be installed in the project',
      )
    } finally {
      process.chdir(originalCwd)
    }
  })

  test('Tailwind false bypasses package and config detection', async () => {
    const dir = mkdtempSync(join(tempDir, 'tw-off-'))
    mkdirSync(join(dir, 'emails'))
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ dependencies: { tailwindcss: '^4' } }),
    )
    writeFileSync(join(dir, 'tailwind.config.js'), 'module.exports = {}')
    writeFileSync(
      join(dir, 'vite.config.ts'),
      `export default { plugins: [{ name: 'assert-email-plugin-disabled', configResolved(config) {
        if (config.plugins.some((plugin) => plugin.name === 'hono-email-tailwind')) {
          throw new Error('Unexpected Tailwind integration')
        }
        throw new Error('Tailwind off reached user config')
      } }] }`,
    )
    const originalCwd = process.cwd()
    process.chdir(dir)

    try {
      const options = { dir: 'emails', port: 0, file: 'vite.config.ts', tailwind: false }
      expect(await throwingRejection(startPreviewServer(options))).toThrow(
        'Tailwind off reached user config',
      )
    } finally {
      process.chdir(originalCwd)
    }
  })

  test('Tailwind true requires the project email plugin peer even without detection signals', async () => {
    const dir = mkdtempSync(join(tempDir, 'tw-on-'))
    mkdirSync(join(dir, 'emails'))
    writeFileSync(join(dir, 'vite.config.ts'), "throw new Error('User config was loaded')")
    const originalCwd = process.cwd()
    process.chdir(dir)

    try {
      const options = { dir: 'emails', port: 0, file: 'vite.config.ts', tailwind: true }
      expect(await throwingRejection(startPreviewServer(options))).toThrow(
        'Tailwind integration requires "@hono-email/tailwind-plugin" to be installed in the project',
      )
    } finally {
      process.chdir(originalCwd)
    }
  })

  test('Tailwind true registers only the email plugin without host Tailwind tooling', async () => {
    const dir = mkdtempSync(join(tempDir, 'tw-standalone-'))
    mkdirSync(join(dir, 'emails'))
    mkdirSync(join(dir, 'node_modules/@hono-email'), { recursive: true })
    const pluginPath = createRequire(import.meta.url).resolve('@hono-email/tailwind-plugin')
    symlinkSync(dirname(dirname(pluginPath)), join(dir, 'node_modules/@hono-email/tailwind-plugin'))
    writeFileSync(
      join(dir, 'vite.config.ts'),
      `export default { plugins: [{ name: 'assert-email-plugin-enabled', configResolved(config) {
        if (!config.plugins.some((plugin) => plugin.name === 'hono-email-tailwind')) {
          throw new Error('Missing email plugin')
        }
        if (config.plugins.some((plugin) => plugin.name.startsWith('@tailwindcss/'))) {
          throw new Error('Unexpected host Tailwind CSS plugin')
        }
        throw new Error('Standalone email plugin enabled')
      } }] }`,
    )
    const originalCwd = process.cwd()
    process.chdir(dir)

    try {
      expect(
        await throwingRejection(
          startPreviewServer({ dir: 'emails', port: 0, file: 'vite.config.ts', tailwind: true }),
        ),
      ).toThrow('Standalone email plugin enabled')
    } finally {
      process.chdir(originalCwd)
    }
  })

  test('auto ignores generic PostCSS config and still loads the explicit Vite config', async () => {
    const dir = mkdtempSync(join(tempDir, 'tw-postcss-'))
    mkdirSync(join(dir, 'emails'))
    writeFileSync(join(dir, 'postcss.config.js'), 'module.exports = {}')
    writeFileSync(
      join(dir, 'vite.config.ts'),
      `export default { plugins: [{ name: 'assert-email-plugin-disabled', configResolved(config) {
        if (config.plugins.some((plugin) => plugin.name === 'hono-email-tailwind')) {
          throw new Error('Unexpected Tailwind integration')
        }
        throw new Error('Generic PostCSS reached user config')
      } }] }`,
    )
    const originalCwd = process.cwd()
    process.chdir(dir)

    try {
      expect(
        await throwingRejection(
          startPreviewServer({ dir: 'emails', port: 0, file: 'vite.config.ts' }),
        ),
      ).toThrow('Generic PostCSS reached user config')
    } finally {
      process.chdir(originalCwd)
    }
  })

  test('auto detects Tailwind in an explicit Vite config without skipping the email plugin', async () => {
    const dir = mkdtempSync(join(tempDir, 'tw-vite-explicit-'))
    mkdirSync(join(dir, 'emails'))
    writeFileSync(
      join(dir, 'custom.vite.config.ts'),
      "// @tailwindcss/vite\nthrow new Error('User config was loaded')",
    )
    const originalCwd = process.cwd()
    process.chdir(dir)

    try {
      expect(
        await throwingRejection(
          startPreviewServer({ dir: 'emails', port: 0, file: 'custom.vite.config.ts' }),
        ),
      ).toThrow(
        'Tailwind integration requires "@hono-email/tailwind-plugin" to be installed in the project',
      )
    } finally {
      process.chdir(originalCwd)
    }
  })

  test('does not auto-load the user vite.config.ts from the working directory', async () => {
    const dir = mkdtempSync(join(tempDir, 'user-config-'))
    mkdirSync(join(dir, 'emails'))
    // If Vite auto-detects and evaluates this file, `createServer` throws.
    writeFileSync(
      join(dir, 'vite.config.ts'),
      "throw new Error('user vite.config.ts must not be loaded by the preview server')",
    )

    const originalCwd = process.cwd()
    process.chdir(dir)
    const originalRequest = globalThis.Request
    const originalResponse = globalThis.Response
    // Keep fixtures isolated even if startup changes the Fetch globals.
    const originalRequestDesc = Object.getOwnPropertyDescriptor(globalThis, 'Request')
    const originalResponseDesc = Object.getOwnPropertyDescriptor(globalThis, 'Response')

    let server: Awaited<ReturnType<typeof startPreviewServer>> | undefined
    try {
      server = await startPreviewServer({ dir: 'emails', port: 0 })
      expect(typeof server.close).toBe('function')
      expect(globalThis.Request).toBe(originalRequest)
      expect(globalThis.Response).toBe(originalResponse)
    } finally {
      await server?.close()
      process.chdir(originalCwd)
      if (originalRequestDesc) {
        Object.defineProperty(globalThis, 'Request', originalRequestDesc)
      } else {
        Reflect.deleteProperty(globalThis, 'Request')
      }
      if (originalResponseDesc) {
        Object.defineProperty(globalThis, 'Response', originalResponseDesc)
      } else {
        Reflect.deleteProperty(globalThis, 'Response')
      }
    }
  })

  test('closes Vite when the port is already in use', async () => {
    const dir = mkdtempSync(join(tempDir, 'port-in-use-'))
    mkdirSync(join(dir, 'emails'))
    const marker = join(dir, 'vite-closed')
    writeFileSync(
      join(dir, 'vite.config.mjs'),
      `import { writeFileSync } from 'node:fs'
export default { plugins: [{ name: 'close-marker', closeBundle() { writeFileSync(${JSON.stringify(marker)}, '') } }] }`,
    )
    const blocker = createServer()
    const port = await new Promise<number>((resolve, reject) => {
      blocker.listen(0, '127.0.0.1', () => {
        const address = blocker.address()
        if (address === null || typeof address === 'string') reject(new Error('no port'))
        else resolve(address.port)
      })
    })

    const originalCwd = process.cwd()
    process.chdir(dir)
    try {
      expect(
        await throwingRejection(
          startPreviewServer({ dir: 'emails', port, file: 'vite.config.mjs', tailwind: false }),
        ),
      ).toThrow(`port ${port}`)
      expect(existsSync(marker)).toBe(true)
    } finally {
      process.chdir(originalCwd)
      await new Promise<void>((resolve) => {
        blocker.close(() => resolve())
      })
    }
  })

  test('answers a malformed Host header with 400 and keeps serving', async () => {
    const dir = mkdtempSync(join(tempDir, 'bad-host-'))
    mkdirSync(join(dir, 'emails'))
    const port = await new Promise<number>((resolve, reject) => {
      const probe = createServer().listen(0, '127.0.0.1', () => {
        const address = probe.address()
        if (address === null || typeof address === 'string') {
          reject(new Error('expected a TCP address'))
          return
        }
        probe.close(() => resolve(address.port))
      })
    })
    const rawRequest = (host: string) =>
      new Promise<string>((resolve, reject) => {
        let reply = ''
        const socket = connect(port, '127.0.0.1', () => {
          socket.end(`GET /api/templates HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`)
        })
        socket.on('data', (chunk) => (reply += chunk.toString()))
        socket.on('end', () => resolve(reply))
        socket.on('error', reject)
      })

    const originalCwd = process.cwd()
    process.chdir(dir)
    let server: Awaited<ReturnType<typeof startPreviewServer>> | undefined
    try {
      server = await startPreviewServer({ dir: 'emails', port })
      expect(await rawRequest('a b')).toStartWith('HTTP/1.1 400')
      expect(await rawRequest(`127.0.0.1:${port}`)).toStartWith('HTTP/1.1 200')
      expect(await rawRequest(`localhost:${port}`)).toStartWith('HTTP/1.1 200')
      // A rebound attacker domain is refused on every route, not only Vite's.
      expect(await rawRequest(`attacker.example:${port}`)).toStartWith('HTTP/1.1 403')
    } finally {
      await server?.close()
      process.chdir(originalCwd)
    }
  })

  test('loads the vite config file passed via `file`', async () => {
    const dir = mkdtempSync(join(tempDir, 'explicit-config-'))
    mkdirSync(join(dir, 'emails'))
    writeFileSync(
      join(dir, 'vite.config.ts'),
      "throw new Error('explicit vite.config.ts was loaded')",
    )

    const originalCwd = process.cwd()
    process.chdir(dir)

    try {
      expect(
        await throwingRejection(
          startPreviewServer({ dir: 'emails', port: 0, file: 'vite.config.ts' }),
        ),
      ).toThrow('explicit vite.config.ts was loaded')
    } finally {
      process.chdir(originalCwd)
    }
  })

  test('throws descriptive error when `file` does not exist', async () => {
    const dir = mkdtempSync(join(tempDir, 'missing-config-'))
    mkdirSync(join(dir, 'emails'))

    const originalCwd = process.cwd()
    process.chdir(dir)

    try {
      expect(
        await throwingRejection(
          startPreviewServer({ dir: 'emails', port: 0, file: 'vite.config.ts' }),
        ),
      ).toThrow(/Vite config file ".*vite\.config\.ts" does not exist\./)
    } finally {
      process.chdir(originalCwd)
    }
  })

  test('throws descriptive error when `file` points at a directory', async () => {
    const dir = mkdtempSync(join(tempDir, 'dir-config-'))
    mkdirSync(join(dir, 'emails'))

    const originalCwd = process.cwd()
    process.chdir(dir)

    try {
      // `.` resolves to an existing directory, not a file — this should be
      // rejected with a specific error message, not passed through to Vite.
      expect(
        await throwingRejection(startPreviewServer({ dir: 'emails', port: 0, file: '.' })),
      ).toThrow(/Vite config file ".*" is not a file\./)
    } finally {
      process.chdir(originalCwd)
    }
  })
})

describe('isAllowedPreviewHost', () => {
  test.each([
    ['localhost:3000', '127.0.0.1', true],
    ['app.localhost', '127.0.0.1', true],
    ['127.0.0.1:3000', 'localhost', true],
    ['[::1]:3000', '127.0.0.1', true],
    ['192.168.1.2:3000', '127.0.0.1', true],
    ['attacker.example', '127.0.0.1', false],
    ['localhost.attacker.example', 'localhost', false],
    ['my-machine.local:3000', '0.0.0.0', true],
  ] as const)('Host %p on %p allowed: %p', (header, bindHost, allowed) => {
    expect(isAllowedPreviewHost(header, bindHost)).toBe(allowed)
  })
})
