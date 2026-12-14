import { existsSync, realpathSync, statSync } from 'node:fs'
import { resolve } from 'node:path'

import { inlineCidImagesAsDataUrls, render, type EmailAttachment } from 'hono-email'
import { jsx } from 'hono/jsx'
import { createServer as createViteServer, isRunnableDevEnvironment, normalizePath } from 'vite'

import type { TemplateEntry } from '../discovery/index.js'
import { extractPropsSchema, mergePropsWithDefaults, resolveComponent } from '../props/index.js'
import { loadEmailTailwindPlugins } from '../server/tailwind.js'

export type TemplateLoaderOptions = {
  dir: string
  file?: string | undefined
}

export type TemplateLoader = {
  templateDir: string
  loadModule: (filePath: string) => Promise<Record<string, unknown>>
  close: () => Promise<void>
}

export type RenderedTemplate = {
  name: string
  filePath: string
  html: string
  text: string
  warnings: string[]
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isValidAttachment(item: unknown): item is EmailAttachment {
  if (!isObject(item)) return false
  if ('cid' in item && item.cid !== undefined && typeof item.cid !== 'string') return false
  if ('filename' in item && item.filename !== undefined && typeof item.filename !== 'string')
    return false
  if (
    'contentType' in item &&
    item.contentType !== undefined &&
    typeof item.contentType !== 'string'
  )
    return false
  return true
}

export async function createTemplateLoader(
  options: TemplateLoaderOptions,
): Promise<TemplateLoader> {
  const rootDir = process.cwd()
  const templateDir = resolve(rootDir, options.dir)
  if (!existsSync(templateDir)) {
    throw new Error(`Template directory "${templateDir}" does not exist.`)
  }
  if (!statSync(templateDir).isDirectory()) {
    throw new Error(`Template path "${templateDir}" is not a directory.`)
  }

  const viteConfigFile = options.file ? resolve(rootDir, options.file) : null
  if (viteConfigFile) {
    if (!existsSync(viteConfigFile)) {
      throw new Error(`Vite config file "${viteConfigFile}" does not exist.`)
    }
    if (!statSync(viteConfigFile).isFile()) {
      throw new Error(`Vite config file "${viteConfigFile}" is not a file.`)
    }
  }

  // Same integration as preview, so <Tailwind> templates render here too. A project whose
  // dependencies mention Tailwind but lack the email plugin keeps working without it.
  const canonicalTemplateDir = normalizePath(realpathSync(templateDir))
  const templateDirPrefix = canonicalTemplateDir.endsWith('/')
    ? canonicalTemplateDir
    : `${canonicalTemplateDir}/`
  const plugins = await loadEmailTailwindPlugins({
    rootDir,
    tailwind: 'auto',
    viteConfigFile,
    optional: true,
    isTemplateFile: (file) =>
      typeof file === 'string' &&
      normalizePath(file).startsWith(templateDirPrefix) &&
      /\.(tsx|jsx)$/.test(file),
  })

  const vite = await createViteServer({
    root: rootDir,
    configFile: viteConfigFile ?? false,
    plugins,
    server: {
      middlewareMode: true,
      hmr: false,
      ws: false,
      fs: {
        allow: [rootDir, templateDir],
      },
    },
    ssr: {
      noExternal: ['hono-email', /@hono-email/],
      ...(process.versions.bun ? { resolve: { externalConditions: ['bun', 'node'] } } : {}),
    },
    appType: 'custom',
    logLevel: 'silent',
  })

  const ssrEnv = vite.environments.ssr
  if (!isRunnableDevEnvironment(ssrEnv)) {
    await vite.close()
    throw new Error('Vite SSR environment is not runnable')
  }

  return {
    templateDir,
    loadModule: (filePath: string) => ssrEnv.runner.import(filePath),
    close: () => vite.close(),
  }
}

export async function renderDiscoveredTemplate(
  entry: TemplateEntry,
  loadModule: (filePath: string) => Promise<Record<string, unknown>>,
  options: { strict?: boolean; pretty?: boolean } = {},
): Promise<RenderedTemplate> {
  const mod = await loadModule(entry.filePath)
  const component = resolveComponent(mod)
  if (!component) {
    throw new Error('No exported component function found')
  }

  const schema = extractPropsSchema(mod)
  const mergedProps = mergePropsWithDefaults(schema, {})
  const locale = typeof mergedProps.locale === 'string' ? mergedProps.locale : undefined
  const attachments = Array.isArray(mod.attachments)
    ? mod.attachments.filter(isValidAttachment)
    : undefined

  const element = jsx(component, mergedProps)
  const result = await render(element, {
    strict: options.strict ?? true,
    pretty: options.pretty ?? false,
    onWarning: 'silent',
    ...(locale !== undefined ? { locale } : {}),
  })
  const html = await inlineCidImagesAsDataUrls(result.html, attachments)

  return {
    name: entry.name,
    filePath: entry.filePath,
    html,
    text: result.text,
    warnings: result.warnings,
  }
}
