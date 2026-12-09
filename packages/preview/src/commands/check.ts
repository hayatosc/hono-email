import { discoverTemplates, invalidateTemplateDiscovery } from '../discovery/index.js'
import { createTemplateLoader, renderDiscoveredTemplate } from './runner.js'

export type CheckTemplatesOptions = {
  dir: string
  strict?: boolean | undefined
  failOnWarning?: boolean | undefined
  file?: string | undefined
}

export type TemplateCheckResult = {
  name: string
  filePath: string
  warnings: string[]
  error?: string
}

export type CheckTemplatesSummary = {
  templates: TemplateCheckResult[]
  passed: number
  failed: number
  totalWarnings: number
  exitCode: 0 | 1
}

export async function checkTemplates(
  options: CheckTemplatesOptions,
): Promise<CheckTemplatesSummary> {
  const strict = options.strict ?? true
  const failOnWarning = options.failOnWarning ?? false
  const loader = await createTemplateLoader({
    dir: options.dir,
    file: options.file,
  })

  try {
    invalidateTemplateDiscovery(loader.templateDir)
    const entries = discoverTemplates(loader.templateDir)
    const results: TemplateCheckResult[] = []

    for (const entry of entries) {
      try {
        const rendered = await renderDiscoveredTemplate(entry, loader.loadModule, { strict })
        results.push({
          name: rendered.name,
          filePath: rendered.filePath,
          warnings: rendered.warnings,
        })
      } catch (err: unknown) {
        results.push({
          name: entry.name,
          filePath: entry.filePath,
          warnings: [],
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }

    const failed = results.filter((r) => r.error !== undefined).length
    const passed = results.length - failed
    const totalWarnings = results.reduce((sum, r) => sum + r.warnings.length, 0)
    const exitCode: 0 | 1 = failed > 0 || (failOnWarning && totalWarnings > 0) ? 1 : 0

    return {
      templates: results,
      passed,
      failed,
      totalWarnings,
      exitCode,
    }
  } finally {
    invalidateTemplateDiscovery(loader.templateDir)
    await loader.close()
  }
}
