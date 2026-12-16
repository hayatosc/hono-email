import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'

import { discoverTemplates, invalidateTemplateDiscovery } from '../discovery/index.js'
import { createTemplateLoader, renderDiscoveredTemplate } from './runner.js'

export type ExportTemplatesOptions = {
  dir: string
  out: string
  pretty?: boolean | undefined
  plainText?: boolean | undefined
  strict?: boolean | undefined
  file?: string | undefined
}

export type ExportedTemplate = {
  name: string
  htmlPath: string
  textPath?: string
  warnings: string[]
}

export type ExportTemplateFailure = {
  name: string
  filePath: string
  error: string
}

export type ExportTemplatesSummary = {
  outDir: string
  exported: ExportedTemplate[]
  failed: ExportTemplateFailure[]
  exitCode: number
}

type PendingExport = {
  name: string
  filePath: string
  relWithoutExt: string
  html: string
  text: string
  warnings: string[]
}

export async function exportTemplates(
  options: ExportTemplatesOptions,
): Promise<ExportTemplatesSummary> {
  const strict = options.strict ?? true
  const pretty = options.pretty ?? false
  const plainText = options.plainText ?? false
  const outDir = resolve(process.cwd(), options.out)

  const loader = await createTemplateLoader({
    dir: options.dir,
    file: options.file,
  })

  try {
    invalidateTemplateDiscovery(loader.templateDir)
    const entries = discoverTemplates(loader.templateDir)

    const pending: PendingExport[] = []
    const failed: ExportTemplateFailure[] = []

    // Render all templates before writing so a failing template never leaves partial output on disk.
    for (const entry of entries) {
      try {
        const rendered = await renderDiscoveredTemplate(entry, loader.loadModule, {
          strict,
          pretty,
        })
        const relWithoutExt = relative(loader.templateDir, entry.filePath).replace(
          /\.(tsx|jsx)$/,
          '',
        )
        pending.push({
          name: rendered.name,
          filePath: entry.filePath,
          relWithoutExt,
          html: rendered.html,
          text: rendered.text,
          warnings: rendered.warnings,
        })
      } catch (err: unknown) {
        failed.push({
          name: entry.name,
          filePath: entry.filePath,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }

    // `a.tsx` and `a.jsx`, or `Foo.tsx` and `foo.tsx` on a case-insensitive disk, would
    // write the same file, and the later one would silently replace the earlier.
    const outputOwners = new Map<string, PendingExport>()
    for (const item of pending) {
      const key = item.relWithoutExt.toLowerCase()
      const owner = outputOwners.get(key)
      if (owner === undefined) {
        outputOwners.set(key, item)
        continue
      }
      failed.push({
        name: item.name,
        filePath: item.filePath,
        error: `Output ${item.relWithoutExt}.html collides with template ${owner.filePath}.`,
      })
    }

    if (failed.length > 0) {
      return {
        outDir,
        exported: [],
        failed,
        exitCode: 1,
      }
    }

    mkdirSync(outDir, { recursive: true })
    const exported: ExportedTemplate[] = []
    for (const item of pending) {
      const htmlPath = resolve(outDir, `${item.relWithoutExt}.html`)
      mkdirSync(dirname(htmlPath), { recursive: true })
      writeFileSync(htmlPath, item.html, 'utf-8')

      let textPath: string | undefined
      if (plainText) {
        textPath = resolve(outDir, `${item.relWithoutExt}.txt`)
        writeFileSync(textPath, item.text, 'utf-8')
      }

      exported.push({
        name: item.name,
        htmlPath,
        ...(textPath !== undefined ? { textPath } : {}),
        warnings: item.warnings,
      })
    }

    return {
      outDir,
      exported,
      failed: [],
      exitCode: 0,
    }
  } finally {
    invalidateTemplateDiscovery(loader.templateDir)
    await loader.close()
  }
}
