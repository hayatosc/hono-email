#!/usr/bin/env node
import { realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

import { type CommandDef, defineCommand, runMain } from 'citty'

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
      if (err instanceof Error) {
        console.error(`Error: ${err.message}`)
      } else if (typeof err === 'object' && err !== null && 'message' in err) {
        console.error(`Error: ${String(err.message)}`)
      } else {
        console.error(`Error: ${String(err)}`)
      }
      process.exit(1)
    }
  },
})

export const main: CommandDef = defineCommand({
  meta: {
    name: 'hono-email',
    description: 'hono-email command line interface',
  },
  subCommands: {
    preview,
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
