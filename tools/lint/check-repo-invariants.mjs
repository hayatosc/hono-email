import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const problems = []

/** @param {string} message */
const fail = (message) => {
  problems.push(message)
}

const mise = existsSync('mise.toml') ? readFileSync('mise.toml', 'utf8') : ''
const bunMatch = /^\s*bun\s*=\s*"([^"]+)"\s*$/m.exec(mise)
if (bunMatch === null) {
  fail(
    'mise.toml must set `bun = "<version>"` under [tools]. That version is the bun pin for packageManager fields.',
  )
}
const bunVersion = bunMatch?.[1]
const expectedManager = bunVersion === undefined ? undefined : `bun@${bunVersion}`

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * @param {string} path
 * @param {{ required: boolean }} options
 * @returns {Record<string, unknown> | undefined}
 */
const readPackage = (path, options) => {
  if (!existsSync(path)) {
    if (options.required) {
      fail(`${path} is required so its packageManager and dependency pins can be checked.`)
    }
    return undefined
  }
  /** @type {unknown} */
  let parsed
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    const detail = error instanceof SyntaxError ? error.message : String(error)
    fail(`${path} is not valid JSON (${detail}). Fix the file so lint can check its pins.`)
    return undefined
  }
  if (!isRecord(parsed)) {
    fail(`${path} must contain a JSON object.`)
    return undefined
  }
  return parsed
}

/**
 * @param {string} path
 * @param {Record<string, unknown>} pkg
 * @param {{ required: boolean }} options
 */
const checkPackageManager = (path, pkg, options) => {
  const manager = pkg.packageManager
  if (manager === undefined) {
    if (options.required) {
      fail(`${path} packageManager must be "${expectedManager ?? 'bun@<mise.toml bun>'}".`)
    }
    return
  }
  if (typeof manager !== 'string') {
    fail(`${path} packageManager must be a string ("${expectedManager}").`)
    return
  }
  const version = manager.startsWith('bun@')
    ? manager.slice('bun@'.length).split('+')[0]
    : undefined
  if (version === undefined || (bunVersion !== undefined && version !== bunVersion)) {
    fail(
      `${path} packageManager is "${manager}" but mise.toml pins bun ${bunVersion ?? '(missing)'}. Set packageManager to "${expectedManager}".`,
    )
  }
}

/** @param {unknown} value @returns {value is Record<string, string>} */
const isStringRecord = (value) => {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  return Object.values(value).every((entry) => typeof entry === 'string')
}

const root = readPackage('package.json', { required: true })
if (root !== undefined) {
  checkPackageManager('package.json', root, { required: true })
  const overrides = isStringRecord(root.overrides) ? root.overrides : {}
  const dependencies = {
    ...(isStringRecord(root.dependencies) ? root.dependencies : {}),
    ...(isStringRecord(root.devDependencies) ? root.devDependencies : {}),
  }
  for (const [name, override] of Object.entries(overrides)) {
    const declared = dependencies[name]
    if (declared !== undefined && declared !== override) {
      fail(
        `${name} is "${declared}" in package.json dependencies but "${override}" in overrides. Use the same range in both places.`,
      )
    }
  }
}

const docs = readPackage('docs/package.json', { required: true })
if (docs !== undefined) {
  checkPackageManager('docs/package.json', docs, { required: true })
  const dependencies = {
    ...(isStringRecord(docs.dependencies) ? docs.dependencies : {}),
    ...(isStringRecord(docs.devDependencies) ? docs.devDependencies : {}),
  }
  const starlight = dependencies['@astrojs/starlight']
  if (!/^(?:\^|~)?0\.41\.\d+$/.test(starlight ?? '')) {
    fail(
      `docs/package.json @astrojs/starlight is "${starlight ?? 'missing'}". Keep it on 0.41.x (for example "^0.41.11"). Starlight 0.42 and later use Satteri at render time, which Cloudflare Workers does not support (https://github.com/withastro/starlight/issues/4194).`,
    )
  }
}

/** @param {string} dir */
const checkChildPackages = (dir) => {
  if (!existsSync(dir)) {
    return
  }
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry, 'package.json')
    const pkg = readPackage(path, { required: false })
    if (pkg !== undefined) {
      checkPackageManager(path, pkg, { required: false })
    }
  }
}

checkChildPackages('packages')
checkChildPackages('examples')

if (problems.length > 0) {
  for (const problem of problems) {
    console.error(problem)
  }
  process.exit(1)
}
