#!/usr/bin/env node
import { realpathSync } from 'node:fs'
import { relative } from 'node:path'
import { pathToFileURL } from 'node:url'

import { type CommandDef, defineCommand, runMain } from 'citty'

import { checkTemplates } from './commands/check.js'
import { exportTemplates } from './commands/export.js'
import { startPreviewServer } from './server/index.js'

// Aliases are literal types so `citty` can derive the alias keys it adds to
// `ParsedArgs` (`d`, `p`, `f`) from this definition.
export type CliArgs = {
  dir: { alias: 'd'; type: 'string'; description: string; default: string }
  port: { alias: 'p'; type: 'string'; description: string; default: string }
  host: { type: 'string'; description: string }
  file: { alias: 'f'; type: 'string'; description: string }
  tailwind: { type: 'enum'; options: ['on', 'off', 'auto']; description: string; default: 'auto' }
  staticDir: { type: 'string'; description: string }
}

export type CheckCliArgs = {
  dir: { alias: 'd'; type: 'string'; description: string; default: string }
  strict: { type: 'boolean'; description: string; default: boolean }
  failOnWarning: { type: 'boolean'; description: string; default: boolean }
  file: { alias: 'f'; type: 'string'; description: string }
}

export type ExportCliArgs = {
  dir: { alias: 'd'; type: 'string'; description: string; default: string }
  out: { alias: 'o'; type: 'string'; description: string; default: string }
  pretty: { type: 'boolean'; description: string; default: boolean }
  plainText: { type: 'boolean'; description: string; default: boolean }
  strict: { type: 'boolean'; description: string; default: boolean }
  file: { alias: 'f'; type: 'string'; description: string }
}

// Annotated so `defineCommand` binds its generic to `CliArgs` instead of the
// literal shape of this object.
const previewArgs: CliArgs = {
  dir: {
    alias: 'd',
    type: 'string',
    description: 'Template directory',
    default: './emails',
  },
  port: {
    alias: 'p',
    type: 'string',
    description: 'Server port',
    default: '3000',
  },
  host: {
    type: 'string',
    description: 'Server host (default: 127.0.0.1)',
  },
  file: {
    alias: 'f',
    type: 'string',
    description: 'Vite config file to load (default: none)',
  },
  tailwind: {
    type: 'enum',
    options: ['on', 'off', 'auto'],
    description: 'Email Tailwind integration (on, off, auto)',
    default: 'auto',
  },
  staticDir: {
    type: 'string',
    description: 'Static assets directory (default: <dir>/static, pass "false" to disable)',
  },
}

const checkArgs: CheckCliArgs = {
  dir: {
    alias: 'd',
    type: 'string',
    description: 'Template directory',
    default: './emails',
  },
  strict: {
    type: 'boolean',
    description: 'Enable strict email validation (default: true)',
    default: true,
  },
  failOnWarning: {
    type: 'boolean',
    description: 'Exit with non-zero code if any warnings are found',
    default: false,
  },
  file: {
    alias: 'f',
    type: 'string',
    description: 'Vite config file to load (default: none)',
  },
}

const exportArgs: ExportCliArgs = {
  dir: {
    alias: 'd',
    type: 'string',
    description: 'Template directory',
    default: './emails',
  },
  out: {
    alias: 'o',
    type: 'string',
    description: 'Output directory for rendered files',
    default: './dist/emails',
  },
  pretty: {
    type: 'boolean',
    description: 'Pretty-print rendered HTML output',
    default: false,
  },
  plainText: {
    type: 'boolean',
    description: 'Also write plain-text (.txt) files alongside HTML',
    default: false,
  },
  strict: {
    type: 'boolean',
    description: 'Enable strict email validation (default: true)',
    default: true,
  },
  file: {
    alias: 'f',
    type: 'string',
    description: 'Vite config file to load (default: none)',
  },
}

function formatError(err: unknown): string {
  if (err instanceof Error) return err.message
  if (typeof err === 'object' && err !== null && 'message' in err) return String(err.message)
  return String(err)
}

export const preview: CommandDef<CliArgs> = defineCommand({
  meta: {
    name: 'preview',
    description: 'Live preview server for hono-email templates',
  },
  args: previewArgs,
  async run({ args }) {
    const port = Number(args.port)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      console.error(`Invalid port: ${args.port}`)
      process.exit(1)
    }

    try {
      const staticDir =
        args.staticDir === 'false'
          ? false
          : args.staticDir && args.staticDir.length > 0
            ? args.staticDir
            : undefined
      const server = await startPreviewServer({
        dir: args.dir,
        port,
        host: args.host,
        file: args.file,
        tailwind: args.tailwind === 'auto' ? 'auto' : args.tailwind === 'on',
        ...(staticDir !== undefined ? { staticDir } : {}),
      })

      let shuttingDown = false
      const shutdown = () => {
        if (shuttingDown) {
          process.exit(0)
        }
        shuttingDown = true
        console.log('\nShutting down...')

        const forceExitTimeout = setTimeout(() => {
          process.exit(0)
        }, 1000)
        forceExitTimeout.unref()

        const exit = () => {
          clearTimeout(forceExitTimeout)
          process.exit(0)
        }
        void server.close().then(exit, exit)
      }

      process.on('SIGINT', shutdown)
      process.on('SIGTERM', shutdown)
    } catch (err: unknown) {
      console.error(`Error: ${formatError(err)}`)
      process.exit(1)
    }
  },
})

export const check: CommandDef<CheckCliArgs> = defineCommand({
  meta: {
    name: 'check',
    description: 'Validate and render all hono-email templates',
  },
  args: checkArgs,
  async run({ args }) {
    try {
      const summary = await checkTemplates({
        dir: args.dir,
        strict: args.strict,
        failOnWarning: args.failOnWarning,
        file: args.file,
      })

      for (const item of summary.templates) {
        if (item.error !== undefined) {
          console.error(`✗ ${item.name}: ${item.error}`)
        } else if (item.warnings.length > 0) {
          console.warn(`! ${item.name} (${item.warnings.length} warning(s))`)
          for (const warning of item.warnings) {
            console.warn(`  - ${warning}`)
          }
        } else {
          console.log(`✓ ${item.name}`)
        }
      }

      console.log(
        `Checked ${summary.templates.length} template(s): ${summary.passed} passed, ${summary.failed} failed, ${summary.totalWarnings} warning(s).`,
      )

      if (summary.exitCode !== 0) {
        process.exit(summary.exitCode)
      }
    } catch (err: unknown) {
      console.error(`Error: ${formatError(err)}`)
      process.exit(1)
    }
  },
})

export const exportCommand: CommandDef<ExportCliArgs> = defineCommand({
  meta: {
    name: 'export',
    description: 'Export hono-email templates to static HTML and plain-text files',
  },
  args: exportArgs,
  async run({ args }) {
    try {
      const summary = await exportTemplates({
        dir: args.dir,
        out: args.out,
        pretty: args.pretty,
        plainText: args.plainText,
        strict: args.strict,
        file: args.file,
      })

      const cwd = process.cwd()
      if (summary.failed.length > 0) {
        for (const failure of summary.failed) {
          console.error(`✗ ${failure.name}: ${failure.error}`)
        }
        console.error(
          `Export aborted: ${summary.failed.length} template(s) failed to render. No files were written.`,
        )
        process.exit(summary.exitCode)
      }

      for (const item of summary.exported) {
        const htmlRel = relative(cwd, item.htmlPath)
        const textRel = item.textPath ? `, ${relative(cwd, item.textPath)}` : ''
        console.log(`✓ ${item.name} → ${htmlRel}${textRel}`)
        for (const warning of item.warnings) {
          console.warn(`  ! ${warning}`)
        }
      }

      console.log(
        `Exported ${summary.exported.length} template(s) to ${relative(cwd, summary.outDir) || '.'}.`,
      )
    } catch (err: unknown) {
      console.error(`Error: ${formatError(err)}`)
      process.exit(1)
    }
  },
})

const SUBCOMMAND_NAMES = new Set(['preview', 'check', 'export'])

export const main: CommandDef<CliArgs> = defineCommand({
  meta: {
    name: 'hono-email',
    description: 'hono-email command line interface',
  },
  args: previewArgs,
  subCommands: {
    preview,
    check,
    export: exportCommand,
  },
  async run(ctx) {
    // citty executes the parent command's `run` after dispatching a subcommand;
    // skip when a subcommand was explicitly selected so only no-subcommand
    // invocations fall back to starting the preview server.
    const firstPositional = ctx.args._[0]
    if (firstPositional !== undefined && SUBCOMMAND_NAMES.has(firstPositional)) {
      return
    }
    await preview.run?.(ctx)
  },
})

const isMainModule = (): boolean => {
  const entry = process.argv[1]
  if (!entry) return false
  // `realpathSync` throws when argv[1] is not a real file path (e.g. `node -e`).
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href
  } catch {
    return false
  }
}

if (isMainModule()) {
  void runMain(main)
}
