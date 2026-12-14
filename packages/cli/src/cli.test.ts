import { describe, expect, test, beforeEach, afterEach, spyOn } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { parseArgs, runCommand, type CommandContext } from 'citty'

import { throwingRejection } from '../../../test-utils/promise'
import { check, type CliArgs, exportCommand, type ExportCliArgs, main, preview } from './cli'

type MockCommandContext = CommandContext<CliArgs>

const createMockContext = (
  port: string,
  host: string = '127.0.0.1',
  file: string = '',
): MockCommandContext => ({
  rawArgs: [],
  // `citty` mirrors each aliased arg onto its short flag in `ParsedArgs`.
  args: {
    _: [],
    dir: './emails',
    d: './emails',
    port,
    p: port,
    host,
    file,
    f: file,
    tailwind: 'auto',
    staticDir: '',
  },
  cmd: preview,
})

describe('cli main command', () => {
  test('has correct meta', () => {
    expect(main.meta).toBeDefined()
    expect(main.meta).toHaveProperty('name', 'hono-email')
  })

  test('registers preview, check, and export subcommands', () => {
    expect(main.subCommands).toHaveProperty('preview')
    expect(main.subCommands).toHaveProperty('check')
    expect(main.subCommands).toHaveProperty('export')
  })

  test('check and export subcommands expose expected args', () => {
    expect(check.meta).toHaveProperty('name', 'check')
    expect(check.args).toHaveProperty('dir.default', './emails')
    expect(check.args).toHaveProperty('strict.default', true)
    expect(check.args).toHaveProperty('failOnWarning.default', false)

    expect(exportCommand.meta).toHaveProperty('name', 'export')
    expect(exportCommand.args).toHaveProperty('dir.default', './emails')
    expect(exportCommand.args).toHaveProperty('out.default', './dist/emails')
    expect(exportCommand.args).toHaveProperty('pretty.default', false)
    expect(exportCommand.args).toHaveProperty('plainText.default', false)
  })

  test('runs preview by default when invoked without a subcommand', async () => {
    const previewSpy = spyOn(preview, 'run').mockImplementation(() => {})
    try {
      await runCommand(main, { rawArgs: ['--dir', './emails'] })
      expect(previewSpy).toHaveBeenCalledTimes(1)
    } finally {
      previewSpy.mockRestore()
    }
  })

  test('dispatches subcommands without falling back to preview', async () => {
    const previewSpy = spyOn(preview, 'run').mockImplementation(() => {})
    const checkSpy = spyOn(check, 'run').mockImplementation(() => {})
    try {
      await runCommand(main, { rawArgs: ['check', '--dir', './emails'] })
      expect(checkSpy).toHaveBeenCalledTimes(1)
      expect(previewSpy).not.toHaveBeenCalled()

      await runCommand(main, { rawArgs: ['--dir', './emails', 'check'] })
      expect(checkSpy).toHaveBeenCalledTimes(2)
      expect(previewSpy).not.toHaveBeenCalled()
    } finally {
      checkSpy.mockRestore()
      previewSpy.mockRestore()
    }
  })
})

describe('cli preview command', () => {
  test('has correct meta', () => {
    expect(preview.meta).toBeDefined()
    expect(preview.meta).toHaveProperty('name', 'preview')
    expect(preview.meta).toHaveProperty(
      'description',
      'Live preview server for hono-email templates',
    )
  })

  test('has correct default args', () => {
    expect(preview.args).toBeDefined()
    expect(preview.args).toHaveProperty('dir.default', './emails')
    expect(preview.args).toHaveProperty('port.default', '3000')
  })

  test('port arg is string type', () => {
    expect(preview.args).toBeDefined()
    expect(preview.args).toHaveProperty('port.type', 'string')
  })

  test('dir arg is string type', () => {
    expect(preview.args).toBeDefined()
    expect(preview.args).toHaveProperty('dir.type', 'string')
  })

  test('host arg is string type', () => {
    expect(preview.args).toBeDefined()
    expect(preview.args).toHaveProperty('host.type', 'string')
  })

  test('file arg is string type', () => {
    expect(preview.args).toBeDefined()
    expect(preview.args).toHaveProperty('file.type', 'string')
  })

  test('staticDir arg is string type', () => {
    expect(preview.args).toBeDefined()
    expect(preview.args).toHaveProperty('staticDir.type', 'string')
  })

  test('Tailwind selection defaults to auto and accepts on/off/auto', async () => {
    const args = await preview.args
    if (!args || typeof args === 'function') throw new Error('Missing CLI args')

    expect(parseArgs<CliArgs>([], args).tailwind).toBe('auto')
    for (const selection of ['on', 'off', 'auto'] as const) {
      expect(parseArgs<CliArgs>(['--tailwind', selection], args).tailwind).toBe(selection)
    }
  })

  test('parses the documented kebab-case flags', async () => {
    const previewArgs = await preview.args
    const exportArgs = await exportCommand.args
    if (!previewArgs || typeof previewArgs === 'function') throw new Error('Missing CLI args')
    if (!exportArgs || typeof exportArgs === 'function') throw new Error('Missing CLI args')

    expect(parseArgs<CliArgs>(['--static-dir', 'public'], previewArgs).staticDir).toBe('public')
    expect(parseArgs<CliArgs>(['--static-dir', 'false'], previewArgs).staticDir).toBe('false')
    const exported = parseArgs<ExportCliArgs>(['--plain-text', '--no-strict'], exportArgs)
    expect(exported.plainText).toBe(true)
    expect(exported.strict).toBe(false)
  })

  test('rejects invalid Tailwind selection', async () => {
    const args = await preview.args
    if (!args || typeof args === 'function') throw new Error('Missing CLI args')

    expect(() => parseArgs(['--tailwind', 'sometimes'], args)).toThrow('Expected one of:')
  })
})

describe('cli port validation', () => {
  let originalExit: (code?: number) => never
  let exitCode: number | null = null

  beforeEach(() => {
    expect(preview.run).toBeDefined()
    originalExit = process.exit.bind(process)
    process.exit = (code?: number) => {
      exitCode = code ?? 0
      throw new Error(`process.exit(${code})`)
    }
  })

  afterEach(() => {
    process.exit = originalExit
    exitCode = null
  })

  const runPreview = async (port: string) => {
    if (!preview.run) throw new Error('preview.run is undefined')
    await preview.run(createMockContext(port))
  }

  test('invalid port (non-integer) calls process.exit(1)', async () => {
    expect(await throwingRejection(runPreview('abc'))).toThrow('process.exit(1)')
    expect(exitCode).toBe(1)
  })

  test('invalid port (< 1) calls process.exit(1)', async () => {
    expect(await throwingRejection(runPreview('0'))).toThrow('process.exit(1)')
    expect(exitCode).toBe(1)
  })

  test('invalid port (> 65535) calls process.exit(1)', async () => {
    expect(await throwingRejection(runPreview('70000'))).toThrow('process.exit(1)')
    expect(exitCode).toBe(1)
  })

  test('invalid port (float) calls process.exit(1)', async () => {
    expect(await throwingRejection(runPreview('3000.5'))).toThrow('process.exit(1)')
    expect(exitCode).toBe(1)
  })
})

describe('cli Tailwind controls', () => {
  for (const selection of ['on', 'off', 'auto'] as const) {
    test(`forwards --tailwind ${selection} to the preview server`, async () => {
      const dir = mkdtempSync(join(tmpdir(), 'preview-cli-tailwind-'))
      mkdirSync(join(dir, 'emails'))
      writeFileSync(
        join(dir, 'package.json'),
        JSON.stringify({ dependencies: { tailwindcss: '^4' } }),
      )
      writeFileSync(join(dir, 'vite.config.ts'), "throw new Error('CLI off reached user config')")
      const originalCwd = process.cwd()
      const messages: string[] = []
      const errorSpy = spyOn(console, 'error').mockImplementation((message: unknown) => {
        messages.push(String(message))
      })
      const exitSpy = spyOn(process, 'exit').mockImplementation((code) => {
        throw new Error(`process.exit(${code})`)
      })
      process.chdir(dir)

      try {
        expect(
          await throwingRejection(
            runCommand(preview, {
              rawArgs: ['--tailwind', selection, '--file', 'vite.config.ts'],
            }),
          ),
        ).toThrow('process.exit(1)')
        expect(messages.join('\n')).toContain(
          selection === 'off'
            ? 'Error: CLI off reached user config'
            : 'Error: Tailwind integration requires "@hono-email/tailwind-plugin" to be installed in the project',
        )
      } finally {
        exitSpy.mockRestore()
        errorSpy.mockRestore()
        process.chdir(originalCwd)
        rmSync(dir, { recursive: true, force: true })
      }
    })
  }
})
