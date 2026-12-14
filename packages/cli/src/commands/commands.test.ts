import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { throwingRejection } from '../../../../test-utils/promise'
import { checkTemplates } from './check'
import { exportTemplates } from './export'

function setupProject(rootDir: string, repoRoot: string): void {
  symlinkSync(join(repoRoot, 'node_modules'), join(rootDir, 'node_modules'))
  writeFileSync(
    join(rootDir, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        jsx: 'react-jsx',
        jsxImportSource: 'hono/jsx',
      },
    }),
  )
}

describe('checkTemplates', () => {
  let rootDir: string
  let originalCwd: string

  beforeEach(() => {
    originalCwd = process.cwd()
    rootDir = mkdtempSync(join(tmpdir(), 'preview-cmd-check-'))
    mkdirSync(join(rootDir, 'emails'), { recursive: true })
    setupProject(rootDir, originalCwd)
    process.chdir(rootDir)
  })

  afterEach(() => {
    process.chdir(originalCwd)
    rmSync(rootDir, { recursive: true, force: true })
  })

  test('passes valid templates with exitCode 0', async () => {
    writeFileSync(
      join(rootDir, 'emails', 'welcome.tsx'),
      `export const previewProps = { name: { default: 'Alice' } }
export default function Welcome({ name }: { name: string }) {
  return <html><body><p>Hello {name}</p></body></html>
}`,
    )

    const summary = await checkTemplates({ dir: 'emails' })
    expect(summary.exitCode).toBe(0)
    expect(summary.passed).toBe(1)
    expect(summary.failed).toBe(0)
    expect(summary.totalWarnings).toBe(0)
  })

  test('detects warnings (including Gmail 102KB clip warning) and fails when failOnWarning is true', async () => {
    writeFileSync(
      join(rootDir, 'emails', 'warn.tsx'),
      `export default function WarnEmail() {
  return <html><body><img src="https://example.com/logo.png" /><p>{'a'.repeat(105_000)}</p></body></html>
}`,
    )

    const warnOnly = await checkTemplates({ dir: 'emails' })
    expect(warnOnly.exitCode).toBe(0)
    expect(warnOnly.totalWarnings).toBeGreaterThanOrEqual(2)
    expect(warnOnly.templates[0]?.warnings.some((w) => w.includes("Gmail's 102KB"))).toBe(true)

    const failOnWarn = await checkTemplates({ dir: 'emails', failOnWarning: true })
    expect(failOnWarn.exitCode).toBe(1)
    expect(failOnWarn.totalWarnings).toBeGreaterThanOrEqual(2)
  })

  test('detects strict validation errors and skips them when strict is false', async () => {
    writeFileSync(
      join(rootDir, 'emails', 'invalid.tsx'),
      `export default function InvalidEmail() {
  return <html><body><form><input /></form></body></html>
}`,
    )

    const strictResult = await checkTemplates({ dir: 'emails', strict: true })
    expect(strictResult.exitCode).toBe(1)
    expect(strictResult.failed).toBe(1)
    expect(strictResult.templates[0]?.error).toBeDefined()

    const nonStrictResult = await checkTemplates({ dir: 'emails', strict: false })
    expect(nonStrictResult.exitCode).toBe(0)
    expect(nonStrictResult.failed).toBe(0)
  })

  test('throws when template directory does not exist', async () => {
    expect(await throwingRejection(checkTemplates({ dir: 'missing' }))).toThrow('does not exist')
  })
})

describe('exportTemplates', () => {
  let rootDir: string
  let originalCwd: string

  beforeEach(() => {
    originalCwd = process.cwd()
    rootDir = mkdtempSync(join(tmpdir(), 'preview-cmd-export-'))
    mkdirSync(join(rootDir, 'emails', 'auth'), { recursive: true })
    setupProject(rootDir, originalCwd)
    writeFileSync(
      join(rootDir, 'emails', 'welcome.tsx'),
      `export const previewProps = { name: { default: 'Bob' } }
export default function Welcome({ name }: { name: string }) {
  return <html><body><p>Welcome, {name}</p></body></html>
}`,
    )
    writeFileSync(
      join(rootDir, 'emails', 'auth', 'reset.tsx'),
      `export default function Reset() {
  return <html><body><p>Reset your password</p></body></html>
}`,
    )
    process.chdir(rootDir)
  })

  afterEach(() => {
    process.chdir(originalCwd)
    rmSync(rootDir, { recursive: true, force: true })
  })

  test('exports templates to HTML files preserving subdirectory structure', async () => {
    const summary = await exportTemplates({ dir: 'emails', out: 'dist/emails' })
    expect(summary.exported).toHaveLength(2)

    const welcomeHtml = join(rootDir, 'dist', 'emails', 'welcome.html')
    const resetHtml = join(rootDir, 'dist', 'emails', 'auth', 'reset.html')
    expect(existsSync(welcomeHtml)).toBe(true)
    expect(existsSync(resetHtml)).toBe(true)
    expect(readFileSync(welcomeHtml, 'utf-8')).toContain('Welcome, Bob')
    expect(readFileSync(resetHtml, 'utf-8')).toContain('Reset your password')
    expect(existsSync(join(rootDir, 'dist', 'emails', 'welcome.txt'))).toBe(false)
  })

  test('refuses to write two templates to the same output file', async () => {
    writeFileSync(
      join(rootDir, 'emails', 'welcome.jsx'),
      `/** @jsxImportSource hono/jsx */
export default function Other() {
  return <html><body><p>Other</p></body></html>
}`,
    )

    const summary = await exportTemplates({ dir: 'emails', out: 'dist/emails' })

    expect(summary.exitCode).toBe(1)
    expect(summary.failed).toHaveLength(1)
    expect(summary.failed[0]?.error).toContain('welcome.html collides with template')
    expect(existsSync(join(rootDir, 'dist'))).toBe(false)
  })

  test('exports plain-text files and pretty-printed HTML when options are enabled', async () => {
    const summary = await exportTemplates({
      dir: 'emails',
      out: 'dist/pretty',
      pretty: true,
      plainText: true,
    })
    expect(summary.exported).toHaveLength(2)

    const welcomeHtml = readFileSync(join(rootDir, 'dist', 'pretty', 'welcome.html'), 'utf-8')
    const welcomeTxt = readFileSync(join(rootDir, 'dist', 'pretty', 'welcome.txt'), 'utf-8')
    expect(welcomeHtml).toContain('\n')
    expect(welcomeTxt).toContain('Welcome, Bob')
  })

  test('collects per-template failures and writes no partial output when a template fails', async () => {
    writeFileSync(
      join(rootDir, 'emails', 'broken.tsx'),
      `export default function Broken() {
  return <html><body><form><input /></form></body></html>
}`,
    )

    const summary = await exportTemplates({ dir: 'emails', out: 'dist/aborted' })
    expect(summary.exitCode).toBe(1)
    expect(summary.exported).toEqual([])
    expect(summary.failed).toHaveLength(1)
    expect(summary.failed[0]?.name).toBe('Broken')
    expect(summary.failed[0]?.error).toContain('<form>')
    expect(existsSync(join(rootDir, 'dist', 'aborted'))).toBe(false)
  })
})
