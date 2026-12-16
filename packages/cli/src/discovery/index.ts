import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { basename, extname, isAbsolute, relative, resolve, sep } from 'node:path'

export type TemplateEntry = {
  name: string
  filePath: string
}

function toPascalCase(filename: string): string {
  return filename
    .split(/[-_.]/)
    .filter((segment) => segment.length > 0)
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
    .join('')
}

function templateName(absDir: string, filePath: string): string {
  const rel = relative(absDir, filePath)
  const dir = rel.slice(0, rel.length - basename(rel).length)
  const dirSegments = dir.split(/[/\\]/).filter((s) => s.length > 0)
  const base = basename(filePath, extname(filePath))
  const all = [...dirSegments, base].map(toPascalCase)
  return all.length > 1 ? all.join('/') : (all[0] ?? '')
}

const TEMPLATE_EXTENSION = /\.(tsx|jsx)$/
// Colocated tests and stories export no email component, so `check` and `export` would
// fail on them as broken templates.
const NON_TEMPLATE_SUFFIX = /\.(?:test|spec|stories)\.(?:tsx|jsx)$/

const isTemplateFileName = (name: string): boolean =>
  TEMPLATE_EXTENSION.test(name) && !NON_TEMPLATE_SUFFIX.test(name)
const IGNORED_DIRECTORY_NAMES = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  'coverage',
  '_build',
  'target',
])
const templateCache = new Map<string, TemplateEntry[]>()
const warnedSymlinkPaths = new Set<string>()

function shouldSkipHidden(name: string): boolean {
  return name.startsWith('.')
}

function shouldSkipDirectory(name: string): boolean {
  return shouldSkipHidden(name) || IGNORED_DIRECTORY_NAMES.has(name)
}

function warnSymlinkOutsideRoot(path: string, resolvedPath: string): void {
  if (warnedSymlinkPaths.has(resolvedPath)) return
  warnedSymlinkPaths.add(resolvedPath)
  console.warn(
    `[hono-email/cli] Skipping symlink outside template root: ${path} (resolves to ${resolvedPath})`,
  )
}

function isWithinRoot(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

function walkDirectory(
  directory: string,
  files: string[],
  visitedDirectories: Set<string>,
  rootDirectory: string,
): void {
  let realDirectory: string
  try {
    realDirectory = realpathSync(directory)
  } catch {
    return
  }

  if (!isWithinRoot(rootDirectory, realDirectory)) {
    warnSymlinkOutsideRoot(directory, realDirectory)
    return
  }

  if (visitedDirectories.has(realDirectory)) {
    return
  }
  visitedDirectories.add(realDirectory)

  let entries
  try {
    entries = readdirSync(directory, { withFileTypes: true })
  } catch {
    return
  }

  for (const entry of entries) {
    const filePath = resolve(directory, entry.name)
    if (entry.isDirectory()) {
      if (!shouldSkipDirectory(entry.name)) {
        walkDirectory(filePath, files, visitedDirectories, rootDirectory)
      }
      continue
    }

    if (entry.isSymbolicLink()) {
      if (shouldSkipDirectory(entry.name)) continue
      try {
        const realFilePath = realpathSync(filePath)
        if (!isWithinRoot(rootDirectory, realFilePath)) {
          warnSymlinkOutsideRoot(filePath, realFilePath)
          continue
        }
        const stat = statSync(filePath)
        if (stat.isDirectory()) {
          walkDirectory(filePath, files, visitedDirectories, rootDirectory)
        } else if (stat.isFile() && isTemplateFileName(entry.name)) {
          files.push(filePath)
        }
      } catch {
        // Ignore broken links and files that disappear during discovery.
      }
      continue
    }

    if (entry.isFile() && !shouldSkipHidden(entry.name) && isTemplateFileName(entry.name)) {
      files.push(filePath)
    }
  }
}

function scanTemplates(absDir: string): TemplateEntry[] {
  if (!existsSync(absDir)) return []

  let realDir: string
  try {
    realDir = realpathSync(absDir)
  } catch {
    return []
  }

  const files: string[] = []
  walkDirectory(absDir, files, new Set(), realDir)
  files.sort()

  const entries = files.map((filePath) => ({
    name: templateName(absDir, filePath),
    filePath,
  }))
  warnNameCollisions(entries)
  return entries
}

// Names are PascalCased paths, so `foo-bar.tsx` and `FooBar.tsx` (or `a.tsx` and `a.jsx`)
// share one; lookups by name then only ever reach the first file.
function warnNameCollisions(entries: TemplateEntry[]): void {
  const byName = new Map<string, string[]>()
  for (const entry of entries) {
    byName.set(entry.name, [...(byName.get(entry.name) ?? []), entry.filePath])
  }
  for (const [name, paths] of byName) {
    if (paths.length > 1) {
      console.warn(
        `[hono-email/cli] Templates share the name "${name}"; only the first is reachable: ${paths.join(', ')}`,
      )
    }
  }
}

export function discoverTemplates(dir: string): TemplateEntry[] {
  const absDir = resolve(dir)
  const cached = templateCache.get(absDir)
  if (cached) return cached.map((entry) => ({ ...entry }))

  const templates = scanTemplates(absDir)
  templateCache.set(absDir, templates)
  return templates.map((entry) => ({ ...entry }))
}

export function invalidateTemplateDiscovery(dir: string): void {
  templateCache.delete(resolve(dir))
}
