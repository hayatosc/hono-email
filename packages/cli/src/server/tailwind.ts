import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import type * as TailwindPluginModule from '@hono-email/tailwind-plugin'
import type { PluginOption } from 'vite'

const CONFIG_EXTENSIONS = ['js', 'ts', 'mjs', 'cjs'] as const

export function detectTailwindConfig(rootDir: string): string | null {
  for (const ext of CONFIG_EXTENSIONS) {
    const path = resolve(rootDir, `tailwind.config.${ext}`)
    if (existsSync(path)) return path
  }
  return null
}

export function detectPostCssConfig(rootDir: string): boolean {
  return CONFIG_EXTENSIONS.some((ext) =>
    detectTailwindInFile(resolve(rootDir, `postcss.config.${ext}`)),
  )
}

export function detectTailwindInFile(path: string): boolean {
  try {
    const content = readFileSync(path, 'utf-8')
    return content.includes('tailwindcss')
  } catch {
    return false
  }
}

export function detectViteConfigHasTailwind(rootDir: string): boolean {
  for (const ext of CONFIG_EXTENSIONS) {
    const path = resolve(rootDir, `vite.config.${ext}`)
    if (existsSync(path) && detectTailwindInFile(path)) {
      return true
    }
  }
  return false
}

function resolveProjectPeer(rootDir: string, specifier: string): string {
  try {
    return createRequire(resolve(rootDir, 'package.json')).resolve(specifier)
  } catch (err) {
    throw new Error(
      `Tailwind integration requires "${specifier}" to be installed in the project at "${rootDir}".\n` +
        'Install @hono-email/tailwind-plugin as a development dependency.',
      { cause: err },
    )
  }
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

type PreviewTailwindPlugin = Pick<
  typeof TailwindPluginModule,
  'transformTailwindComponentSource'
> & {
  unplugin: Pick<typeof TailwindPluginModule.unplugin, 'vite'>
}

function isTailwindPlugin(value: unknown): value is PreviewTailwindPlugin {
  return (
    isObject(value) &&
    isObject(value.unplugin) &&
    typeof value.unplugin.vite === 'function' &&
    typeof value.transformTailwindComponentSource === 'function'
  )
}

export function detectTailwindInPackageJson(rootDir: string): boolean {
  try {
    const pkgPath = resolve(rootDir, 'package.json')
    if (existsSync(pkgPath)) {
      const pkg: unknown = JSON.parse(readFileSync(pkgPath, 'utf-8'))
      if (!isObject(pkg)) return false
      const deps = {
        ...(isObject(pkg.dependencies) ? pkg.dependencies : {}),
        ...(isObject(pkg.devDependencies) ? pkg.devDependencies : {}),
      }
      return 'tailwindcss' in deps || '@tailwindcss/vite' in deps
    }
  } catch {}
  return false
}

export type EmailTailwindPluginsOptions = {
  rootDir: string
  /** `true` requires the plugin, `false` skips it, `'auto'` uses project detection. */
  tailwind: boolean | 'auto'
  viteConfigFile: string | null
  isTemplateFile: (file: string | null) => boolean
  /** When `'auto'` detects Tailwind but the plugin is not installed, skip instead of throwing. */
  optional?: boolean
}

/**
 * Builds the Vite plugins that compile `<Tailwind>` artifacts for email templates.
 *
 * @returns The plugins to add, or none when the integration is off or not detected.
 * @throws If the integration is required but the project's plugin cannot be loaded.
 */
export async function loadEmailTailwindPlugins(
  options: EmailTailwindPluginsOptions,
): Promise<PluginOption[]> {
  const { rootDir, tailwind, viteConfigFile, isTemplateFile } = options
  const tailwindConfigPath = tailwind === false ? null : detectTailwindConfig(rootDir)
  const hasTailwind =
    tailwind === true ||
    (tailwind === 'auto' &&
      (tailwindConfigPath !== null ||
        detectPostCssConfig(rootDir) ||
        detectViteConfigHasTailwind(rootDir) ||
        (viteConfigFile !== null && detectTailwindInFile(viteConfigFile)) ||
        detectTailwindInPackageJson(rootDir)))
  if (!hasTailwind) return []

  let pluginPath: string
  try {
    pluginPath = resolveProjectPeer(rootDir, '@hono-email/tailwind-plugin')
  } catch (err) {
    if (options.optional === true && tailwind === 'auto') return []
    throw err
  }

  try {
    const tailwindPlugin: unknown = await import(/* @vite-ignore */ pathToFileURL(pluginPath).href)
    if (!isTailwindPlugin(tailwindPlugin)) {
      throw new Error('Invalid Tailwind plugin module.')
    }
    return [
      tailwindPlugin.unplugin.vite({
        ...(tailwindConfigPath ? { configPath: tailwindConfigPath } : {}),
        runtimeModuleSpecifier: 'hono-email',
      }),
      {
        name: 'hono-email-preview-loader',
        enforce: 'pre',
        load(id) {
          if (!isTemplateFile(id)) {
            return null
          }
          this.addWatchFile(id)
          const code = readFileSync(id, 'utf-8')
          return tailwindPlugin.transformTailwindComponentSource(code, id) ?? code
        },
      },
    ]
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    throw new Error(
      `Could not load the project's "@hono-email/tailwind-plugin".\nUnderlying error: ${message}`,
      { cause: err },
    )
  }
}
