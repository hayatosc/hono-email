import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

const problems = []

const listed = Bun.spawnSync([
  'git',
  'ls-files',
  '-z',
  '--cached',
  '--others',
  '--exclude-standard',
])
if (!listed.success) throw new Error(listed.stderr.toString())
// --cached still lists files deleted from the work tree but not yet staged.
const files = listed.stdout
  .toString()
  .split('\0')
  .filter((file) => file !== '' && existsSync(file))
const fileSet = new Set(files)

/** @type {Map<string, string[]>} */
const exportsByPackage = new Map()
for (const path of files.filter((file) => /^packages\/[^/]+\/package\.json$/.test(file))) {
  /** @type {unknown} */
  const pkg = JSON.parse(readFileSync(path, 'utf8'))
  if (typeof pkg !== 'object' || pkg === null) continue
  const name = 'name' in pkg ? pkg.name : undefined
  const exports = 'exports' in pkg ? pkg.exports : undefined
  if (typeof name === 'string') {
    const keys = typeof exports === 'object' && exports !== null ? Object.keys(exports) : ['.']
    exportsByPackage.set(name, keys)
  }
}

/** @param {string} subpath @param {string[]} keys */
const isExported = (subpath, keys) =>
  keys.some((key) =>
    key.endsWith('/*')
      ? subpath.startsWith(key.slice(0, -1)) && subpath.length > key.length - 1
      : key === subpath,
  )

const docFile = /(?:^|\/)README\.md$|\.mdx?$/
const specifier =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"]((?:@hono-email\/[^/'"\s]+|hono-email)(?:\/[^'"\s]*)?)['"]/g
for (const path of files.filter(
  (file) => docFile.test(file) && !/CHANGELOG\.md$|^\.changeset\//.test(file),
)) {
  const source = readFileSync(path, 'utf8')
  for (const match of source.matchAll(specifier)) {
    const id = match[1] ?? ''
    const name = id.startsWith('@') ? id.split('/').slice(0, 2).join('/') : 'hono-email'
    const keys = exportsByPackage.get(name)
    if (keys === undefined) continue
    const subpath = `.${id.slice(name.length)}`
    if (!isExported(subpath, keys)) {
      const line = source.slice(0, match.index).split('\n').length
      problems.push(
        `${path}:${line}: "${id}" is not in ${name}'s package.json exports. Fix the import or add the export.`,
      )
    }
  }
}

const planDirectory = /(?:^|\/)(?:plans?|archives?|\.plans?)\//i
for (const path of files) {
  // Source folders named plan/ or archive/ hold code, not plans.
  if (planDirectory.test(path) && !/(?:^|\/)src\//.test(path)) {
    problems.push(
      `${path}: plan and archive folders are not tracked. Keep plans in the issue tracker; git history is the archive.`,
    )
  }
}

const allowlistPath = 'tools/lint/untested-modules.txt'
const allowlist = new Set(
  existsSync(allowlistPath)
    ? readFileSync(allowlistPath, 'utf8')
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '' && !line.startsWith('#'))
    : [],
)
const testFile = /\.test\.tsx?$/
/**
 * Module specifiers a file imports for values. Statements are matched whole, so a
 * multi-line `import type { … } from` does not count through its last line.
 * @param {string} source
 */
const valueImports = (source) => {
  const specifiers = []
  for (const match of source.matchAll(
    /^\s*import\s+(type\s+)?[^'";]*?\bfrom\s*(['"])([^'"]+)\2/gm,
  )) {
    if (match[1] === undefined && match[3] !== undefined) specifiers.push(match[3])
  }
  for (const match of source.matchAll(/^\s*import\s*(['"])([^'"]+)\1/gm)) {
    if (match[2] !== undefined) specifiers.push(match[2])
  }
  for (const match of source.matchAll(/\bimport\s*\(\s*(['"])([^'"]+)\1/g)) {
    if (match[2] !== undefined) specifiers.push(match[2])
  }
  return specifiers
}
/** @param {string} path */
const hasColocatedTest = (path) => {
  const stem = basename(path).replace(/\.tsx?$/, '')
  // A shared test such as bundler-entries.test.ts counts when it imports the module's values.
  const moduleSpecifiers = new Set([`./${stem}`, `./${stem}.js`])
  const escapedSpecifier = `\\./${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\.js)?`
  // A test of a pure barrel (index.ts with `export * from './stem'`) covers what it re-exports.
  const barrel = ['index.ts', 'index.tsx']
    .map((name) => join(dirname(path), name))
    .find((candidate) => fileSet.has(candidate) && existsSync(candidate))
  const reExported =
    barrel !== undefined &&
    new RegExp(`^export \\* from ['"]${escapedSpecifier}['"];?$`, 'm').test(
      readFileSync(barrel, 'utf8'),
    )
  const barrelSpecifiers = new Set(['.', './index', './index.js'])
  return files.some(
    (file) =>
      dirname(file) === dirname(path) &&
      testFile.test(file) &&
      (basename(file).startsWith(`${stem}.`) ||
        (existsSync(file) &&
          valueImports(readFileSync(file, 'utf8')).some(
            (specifier) =>
              moduleSpecifiers.has(specifier) || (reExported && barrelSpecifiers.has(specifier)),
          ))),
  )
}
// Platform connectors run only in their own runtime, so runtime-tests/ imports count too.
const runtimeTested = new Set()
for (const file of files.filter((path) => /^runtime-tests\/.+\.test\.tsx?$/.test(path))) {
  for (const specifier of valueImports(readFileSync(file, 'utf8'))) {
    if (!/^\.{1,2}\//.test(specifier)) continue
    const target = join(dirname(file), specifier)
    runtimeTested.add(/\.tsx?$/.test(target) ? target : `${target}.ts`)
  }
}
const sourceModule = /^packages\/[^/]+\/src\/.+\.tsx?$/
for (const path of files.filter((file) => sourceModule.test(file))) {
  if (
    testFile.test(path) ||
    /\.type-test\.ts$|\.d\.ts$/.test(path) ||
    basename(path) === 'types.ts'
  ) {
    continue
  }
  const tested = hasColocatedTest(path) || runtimeTested.has(path)
  if (!tested && !allowlist.has(path)) {
    problems.push(
      `${path}: add a colocated ${basename(path).replace(/\.tsx?$/, '')}.test.ts(x) next to this module.`,
    )
  }
  if (tested && allowlist.has(path)) {
    problems.push(`${allowlistPath}: ${path} now has a test; remove it from the list.`)
  }
}
for (const path of allowlist) {
  if (!fileSet.has(path)) {
    problems.push(`${allowlistPath}: ${path} no longer exists; remove it from the list.`)
  }
}

if (problems.length > 0) {
  for (const problem of problems) console.error(problem)
  process.exit(1)
}
