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

export type ExportTemplatesSummary = {
  outDir: string
  exported: ExportedTemplate[]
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
    mkdirSync(outDir, { recursive: true })

    const exported: ExportedTemplate[] = []
    for (const entry of entries) {
      const rendered = await renderDiscoveredTemplate(entry, loader.loadModule, {
        strict,
        pretty,
      })
      const relWithoutExt = relative(loader.templateDir, entry.filePath).replace(/\.(tsx|jsx)$/, '')
      const htmlPath = resolve(outDir, `${relWithoutExt}.html`)
      mkdirSync(dirname(htmlPath), { recursive: true })
      writeFileSync(htmlPath, rendered.html, 'utf-8')

      let textPath: string | undefined
      if (plainText) {
        textPath = resolve(outDir, `${relWithoutExt}.txt`)
        writeFileSync(textPath, rendered.text, 'utf-8')
      }

      exported.push({
        name: rendered.name,
        htmlPath,
        ...(textPath !== undefined ? { textPath } : {}),
        warnings: rendered.warnings,
      })
    }

    return {
      outDir,
      exported,
    }
  } finally {
    invalidateTemplateDiscovery(loader.templateDir)
    await loader.close()
  }
}
