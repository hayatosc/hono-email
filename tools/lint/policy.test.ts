import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const oxlint = join(root, 'node_modules', '.bin', 'oxlint')

async function withFixture(run: (cwd: string) => Promise<void>) {
  const cwd = await mkdtemp(join(tmpdir(), 'hono-email-lint-'))
  try {
    await run(cwd)
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}

test('Oxlint reports source narration and chained assertions', () =>
  withFixture(async (cwd) => {
    await Bun.write(
      join(cwd, '.oxlintrc.json'),
      JSON.stringify({
        jsPlugins: [join(root, 'tools/lint/plugin.mjs')],
        rules: {
          'hono-email/no-redundant-comments': 'error',
          'hono-email/no-double-assertions': 'error',
        },
      }),
    )
    await Bun.write(
      join(cwd, 'fixture.ts'),
      [
        '// Step 1: Parse the value',
        '// Display name',
        'export const displayName = (1 as unknown) as string',
        '// The client requires a trailing dot to avoid a search-domain lookup.',
        'export const host = "example.com."',
      ].join('\n'),
    )
    const result = Bun.spawnSync([oxlint, '--format', 'unix', 'fixture.ts'], { cwd })
    const output = result.stdout.toString()
    expect(result.exitCode).toBe(1)
    expect(output).toMatch(/^fixture\.ts:1:1: .*\[Error\/hono-email\(no-redundant-comments\)\]$/m)
    expect(output).toMatch(/^fixture\.ts:2:1: .*\[Error\/hono-email\(no-redundant-comments\)\]$/m)
    expect(output).toContain('hono-email(no-double-assertions)')
    expect(output).not.toContain('fixture.ts:4:')
  }))

test('no-error-message-match rejects the historical validation catalog and copied timeout checks', () =>
  withFixture(async (cwd) => {
    await Bun.write(
      join(cwd, '.oxlintrc.json'),
      JSON.stringify({
        jsPlugins: [join(root, 'tools/lint/plugin.mjs')],
        rules: { 'hono-email/no-error-message-match': 'error' },
      }),
    )
    await Bun.write(
      join(cwd, 'historical.ts'),
      [
        'export const oldCatalog = (error: Error): boolean => {',
        '  const message = error.message',
        '  return (',
        '    /must not contain/i.test(message) ||',
        '    /exceeds (maximum size|maxAttachmentSize)/i.test(message)',
        '  )',
        '}',
        '',
        'export const duplicateTimeout = (error: Error): boolean => /timed out/i.test(error.message)',
        '',
        'export const byName = (error: Error): boolean => error.name === "AbortError"',
      ].join('\n'),
    )
    const { mkdir } = await import('node:fs/promises')
    const classifier = 'packages/core/src/adapter/utils.ts'
    await mkdir(join(cwd, 'packages/core/src/adapter'), { recursive: true })
    await mkdir(join(cwd, 'other/adapter'), { recursive: true })
    await Bun.write(
      join(cwd, classifier),
      [
        'export const allowed = (error: Error): boolean =>',
        '  /^Invalid URL/i.test(error.message) ||',
        '  /timed out/i.test(error.message) ||',
        '  /ByteString/i.test(error.message) ||',
        '  /^Header [\'"].+[\'"] has invalid value/i.test(error.message)',
        '',
        'export const catalog = (error: Error): boolean => /must not contain/i.test(error.message)',
      ].join('\n'),
    )
    await Bun.write(
      join(cwd, 'other/adapter/utils.ts'),
      'export const sneaky = (error: Error): boolean => /timed out/i.test(error.message)\n',
    )
    await Bun.write(
      join(cwd, 'bypass.ts'),
      [
        'export const byIncludes = (error: Error): boolean => error.message.includes("timed out")',
        'export const byMatch = (error: Error): boolean => error.message.match(/timed out/i) !== null',
        'export const bySearch = (error: Error): boolean => error.message.search(/timed out/i) >= 0',
        'export const byIndex = (error: Error): boolean => error.message.indexOf("timed out") >= 0',
        'export const byOptional = (error: Error): boolean => /timed out/i.test(error?.message)',
        'export const byDestructure = (error: Error): boolean => {',
        '  const { message } = error',
        '  return /must not contain/i.test(message)',
        '}',
        'export const byRegExp = (error: Error): boolean => new RegExp("timed out", "i").test(error.message)',
        'export const byExec = (error: Error): boolean => /timed out/i.exec(error.message) !== null',
      ].join('\n'),
    )
    const result = Bun.spawnSync([oxlint, '--format', 'unix', '.'], { cwd })
    const output = result.stdout.toString()
    expect(result.exitCode).toBe(1)
    expect(output).toContain('historical.ts:4:')
    expect(output).toContain('historical.ts:5:')
    expect(output).toContain('historical.ts:9:')
    expect(output).toContain(`${classifier}:7:`)
    expect(output).toContain('other/adapter/utils.ts:1:')
    expect(output).toContain('bypass.ts:1:')
    expect(output).toContain('bypass.ts:2:')
    expect(output).toContain('bypass.ts:3:')
    expect(output).toContain('bypass.ts:4:')
    expect(output).toContain('bypass.ts:5:')
    expect(output).toContain('bypass.ts:8:')
    expect(output).toContain('bypass.ts:10:')
    expect(output).toContain('bypass.ts:11:')
    expect(output).not.toContain('historical.ts:11:')
    expect(output).not.toContain(`${classifier}:2:`)
    expect(output).not.toContain(`${classifier}:3:`)
    expect(output).not.toContain(`${classifier}:4:`)
    expect(output).not.toContain(`${classifier}:5:`)
    expect(output).toContain('Throw EmailValidationError')
  }))

test('no-private-address-parser rejects the telemetry angle-bracket scan', () =>
  withFixture(async (cwd) => {
    await Bun.write(
      join(cwd, '.oxlintrc.json'),
      JSON.stringify({
        jsPlugins: [join(root, 'tools/lint/plugin.mjs')],
        rules: { 'hono-email/no-private-address-parser': 'error' },
      }),
    )
    await Bun.write(
      join(cwd, 'telemetry.ts'),
      [
        'const toAddressPath = (address: string): string => {',
        '  const trimmed = address.trim()',
        '  const lastAngle = trimmed.lastIndexOf("<")',
        '  if (trimmed.endsWith(">") && lastAngle >= 0) return trimmed.slice(lastAngle + 1, -1).trim()',
        '  return trimmed',
        '}',
        'export const recipients = (envelopeTo: string | undefined, to: string): string =>',
        '  toAddressPath(envelopeTo ?? to)',
      ].join('\n'),
    )
    const { mkdir } = await import('node:fs/promises')
    await mkdir(join(cwd, 'adapter'), { recursive: true })
    await Bun.write(
      join(cwd, 'adapter/message.ts'),
      'export const parse = (value: string): number => value.lastIndexOf("<")\n',
    )
    const result = Bun.spawnSync([oxlint, '--format', 'unix', '.'], { cwd })
    const output = result.stdout.toString()
    expect(result.exitCode).toBe(1)
    expect(output).toContain('telemetry.ts:3:')
    expect(output).not.toContain('adapter/message.ts:')
    expect(output).toContain('addressToPath')
  }))

test('Oxlint reports disable directives even when they target the reporting rule', () =>
  withFixture(async (cwd) => {
    const rule = 'hono-email/no-inline-suppressions'
    const sources = {
      'all.ts': '/* oxlint-disable */\ndebugger;',
      'rule.ts': `/* oxlint-disable ${rule} */\nexport const value = 1`,
      'line.ts': 'debugger; // oxlint-disable-line',
      'next.ts': '// oxlint-disable-next-line\ndebugger;',
      'eslint.ts': `/* eslint-disable ${rule} */\nexport const value = 1`,
    }
    for (const [filename, source] of Object.entries(sources)) {
      await Bun.write(join(cwd, filename), source)
    }
    const result = Bun.spawnSync(
      [oxlint, '--config', join(root, '.oxlintrc.json'), '--format', 'unix', '.'],
      { cwd },
    )
    const output = result.stdout.toString()
    expect(result.exitCode).toBe(1)
    for (const filename of Object.keys(sources)) {
      expect(output.split('\n').find((line) => line.startsWith(`${filename}:`))).toEndWith(
        '[Error/hono-email(no-inline-suppressions)]',
      )
    }
  }))

test('the fallback rejects Oxlint and ESLint directives independently of Oxlint', () =>
  withFixture(async (cwd) => {
    const git = Bun.spawnSync(['git', 'init', '--quiet'], { cwd })
    expect(git.exitCode).toBe(0)
    const checker = join(root, 'tools/lint/check-suppressions.mjs')
    await Bun.write(
      join(cwd, 'fixture.type-test.ts'),
      [
        '// @ts-expect-error Strings are not assignable to numbers.',
        'export const number: number = "text"',
      ].join('\n'),
    )
    await Bun.write(join(cwd, 'fixture.ts'), 'export const text = "日本語 // @ts-ignore"\n')
    const valid = Bun.spawnSync([process.execPath, checker], { cwd })
    expect(valid.exitCode).toBe(0)
    await Bun.write(
      join(cwd, 'fixture.ts'),
      [
        'export const text = "日本語 // @ts-ignore"',
        '/* oxlint-disable hono-email/no-inline-suppressions */',
        '/* eslint-disable hono-email/no-inline-suppressions */',
        '// oxlint-disable-next-line typescript/no-explicit-any',
        '// eslint-disable-next-line @typescript-eslint/no-explicit-any',
        'export const first = 1 // oxlint-disable-line',
        'export const second = 2 // eslint-disable-line',
        '// @ts-ignore',
        'export const number: number = "text"',
      ].join('\r\n'),
    )
    await Bun.write(join(cwd, 'examples', 'fixture.ts'), '/* eslint-disable */\n')
    await Bun.write(
      join(cwd, 'overlapping.ts'),
      '/* oxlint-disable */ debugger; /* oxlint-disable-line */\ndebugger;\n',
    )
    await Bun.write(
      join(cwd, 'fixture.astro'),
      [
        '---',
        '/* oxlint-disable */',
        '---',
        '<script>/* eslint-disable */</script>',
        '<!-- <script>/* eslint-disable */</script> -->',
      ].join('\r\n'),
    )
    await Bun.write(join(cwd, 'fixture.svelte'), '<script lang="ts">/* eslint-disable */</script>')
    const invalid = Bun.spawnSync([process.execPath, checker], { cwd })
    const output = invalid.stderr.toString()
    expect(invalid.exitCode).toBe(1)
    expect(output).not.toMatch(/^fixture\.ts:1:/m)
    for (const line of [2, 3, 4, 5, 6, 7]) {
      expect(output).toContain(
        `fixture.ts:${line}: Inline Oxlint and ESLint directives are not allowed`,
      )
    }
    expect(output).toContain(
      'examples/fixture.ts:1: Inline Oxlint and ESLint directives are not allowed',
    )
    expect(output).toContain('fixture.ts:8: Type suppression is restricted')
    expect(output).toContain(
      'overlapping.ts:1: Inline Oxlint and ESLint directives are not allowed',
    )
    expect(output).toContain('fixture.astro:2: Inline Oxlint and ESLint directives are not allowed')
    expect(output).toContain('fixture.astro:4: Inline Oxlint and ESLint directives are not allowed')
    expect(output).not.toContain('fixture.astro:5:')
    expect(output).toContain(
      'fixture.svelte:1: Inline Oxlint and ESLint directives are not allowed',
    )
  }))

const invariants = join(root, 'tools/lint/check-repo-invariants.mjs')

async function writeInvariantsFixture(
  cwd: string,
  options: {
    miseBun?: string
    packageManager?: string
    docsPackageManager?: string
    nodeTypes?: string
    nodeTypesOverride?: string
    starlight?: string
    examplePackageManager?: string
  },
) {
  await Bun.write(join(cwd, 'mise.toml'), `[tools]\nbun = "${options.miseBun ?? '1.4.5'}"\n`)
  await Bun.write(
    join(cwd, 'package.json'),
    JSON.stringify({
      packageManager: options.packageManager ?? 'bun@1.4.5',
      devDependencies: { '@types/node': options.nodeTypes ?? '^26.6.11' },
      overrides: { '@types/node': options.nodeTypesOverride ?? '^26.6.11' },
    }),
  )
  await Bun.write(
    join(cwd, 'docs/package.json'),
    JSON.stringify({
      packageManager: options.docsPackageManager ?? 'bun@1.4.5',
      dependencies: { '@astrojs/starlight': options.starlight ?? '^0.41.11' },
    }),
  )
  if (options.examplePackageManager !== undefined) {
    await Bun.write(
      join(cwd, 'examples/node-smtp/package.json'),
      JSON.stringify({ packageManager: options.examplePackageManager }),
    )
  }
}

test('repo invariants accept the pinned bun, override, and Starlight ranges', () =>
  withFixture(async (cwd) => {
    await writeInvariantsFixture(cwd, {})
    const result = Bun.spawnSync([process.execPath, invariants], { cwd })
    expect(result.stderr.toString()).toBe('')
    expect(result.exitCode).toBe(0)
  }))

test('repo invariants reject the bun mismatch from #64', () =>
  withFixture(async (cwd) => {
    await writeInvariantsFixture(cwd, { miseBun: '1.3.13', packageManager: 'bun@1.3.12' })
    const result = Bun.spawnSync([process.execPath, invariants], { cwd })
    expect(result.exitCode).toBe(1)
    expect(result.stderr.toString()).toContain(
      'package.json packageManager is "bun@1.3.12" but mise.toml pins bun 1.3.13. Set packageManager to "bun@1.3.13".',
    )
  }))

test('repo invariants reject an override range that differs from the declared dependency', () =>
  withFixture(async (cwd) => {
    await writeInvariantsFixture(cwd, { nodeTypes: '26.1.2', nodeTypesOverride: '^26.1.2' })
    const result = Bun.spawnSync([process.execPath, invariants], { cwd })
    expect(result.exitCode).toBe(1)
    expect(result.stderr.toString()).toContain(
      '@types/node is "26.1.2" in package.json dependencies but "^26.1.2" in overrides. Use the same range in both places.',
    )
  }))

test('repo invariants reject Starlight 0.42 because Workers cannot run Satteri', () =>
  withFixture(async (cwd) => {
    await writeInvariantsFixture(cwd, { starlight: '^0.42.0' })
    const result = Bun.spawnSync([process.execPath, invariants], { cwd })
    const output = result.stderr.toString()
    expect(result.exitCode).toBe(1)
    expect(output).toContain('docs/package.json @astrojs/starlight is "^0.42.0"')
    expect(output).toContain('use Satteri at render time')
    expect(output).toContain('https://github.com/withastro/starlight/issues/4194')
  }))

test('repo invariants accept a bun pin with flexible mise spacing', () =>
  withFixture(async (cwd) => {
    await writeInvariantsFixture(cwd, {})
    await Bun.write(join(cwd, 'mise.toml'), '[tools]\n  bun="1.4.5"  \n')
    const result = Bun.spawnSync([process.execPath, invariants], { cwd })
    expect(result.stderr.toString()).toBe('')
    expect(result.exitCode).toBe(0)
  }))

test('repo invariants report corrupt package.json instead of throwing', () =>
  withFixture(async (cwd) => {
    await writeInvariantsFixture(cwd, {})
    await Bun.write(join(cwd, 'package.json'), '{')
    const result = Bun.spawnSync([process.execPath, invariants], { cwd })
    expect(result.exitCode).toBe(1)
    expect(result.stderr.toString()).toContain('package.json is not valid JSON')
    expect(result.stderr.toString()).toContain('Fix the file so lint can check its pins.')
  }))

test('no-html-tag-scan rejects the historical tag scans', () =>
  withFixture(async (cwd) => {
    await Bun.write(
      join(cwd, '.oxlintrc.json'),
      JSON.stringify({
        jsPlugins: [join(root, 'tools/lint/plugin.mjs')],
        rules: { 'hono-email/no-html-tag-scan': 'error' },
      }),
    )
    await Bun.write(
      join(cwd, 'historical.ts'),
      [
        'export const pretty = (html: string) => html.replace(/></g, ">\\n<")',
        'export const head = /<\\/head>/i',
        'export const block = /(<style\\b[^>]*>)([\\s\\S]*?)(<\\/style>)/gi',
        'export const closeAt = (html: string) => html.indexOf("</style>")',
        'export const attribute = /\\bstyle=/',
        'export const open = /<style>/',
        'export const constructed = RegExp("</span>", "i")',
        'export const allocated = new RegExp("</span>", "i")',
        '',
      ].join('\n'),
    )
    await Bun.write(
      join(cwd, 'html-tokenizer.ts'),
      'export const scan = (html: string) => html.indexOf("</", 0)\n',
    )
    const result = Bun.spawnSync([oxlint, '--format', 'unix', '.'], { cwd })
    const output = result.stdout.toString()
    expect(result.exitCode).toBe(1)
    expect(output).toContain('historical.ts:1:')
    expect(output).toContain('historical.ts:2:')
    expect(output).toContain('historical.ts:3:')
    expect(output).toContain('historical.ts:4:')
    expect(output).toContain('historical.ts:6:')
    expect(output).toContain('historical.ts:7:')
    expect(output).toContain('historical.ts:8:')
    expect(output).toContain('tokenizeHtml from packages/core/src/html-tokenizer.ts')
    expect(output).not.toContain('historical.ts:5:')
    expect(output).not.toContain('html-tokenizer.ts:')
  }))

test('repo invariants reject a nested packageManager that drifts from mise.toml', () =>
  withFixture(async (cwd) => {
    await writeInvariantsFixture(cwd, { examplePackageManager: 'bun@1.3.12' })
    const result = Bun.spawnSync([process.execPath, invariants], { cwd })
    expect(result.exitCode).toBe(1)
    expect(result.stderr.toString()).toContain(
      'examples/node-smtp/package.json packageManager is "bun@1.3.12" but mise.toml pins bun 1.4.5. Set packageManager to "bun@1.4.5".',
    )
  }))

const docsAndTests = join(root, 'tools/lint/check-docs-and-tests.mjs')

async function runDocsAndTests(cwd: string, files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) {
    await Bun.write(join(cwd, path), content)
  }
  Bun.spawnSync(['git', 'init', '--quiet'], { cwd })
  return Bun.spawnSync([process.execPath, docsAndTests], { cwd })
}

const corePackage = JSON.stringify({
  name: 'hono-email',
  exports: {
    '.': './dist/index.mjs',
    './smtp': './dist/smtp.mjs',
    './smtp/*': './dist/smtp/*.mjs',
  },
})

test('docs-and-tests check accepts exported imports and tested modules', () =>
  withFixture(async (cwd) => {
    const result = await runDocsAndTests(cwd, {
      'packages/core/package.json': corePackage,
      'packages/core/src/render.ts': 'export const render = 1\n',
      'packages/core/src/render.test.ts': '',
      'packages/core/src/types.ts': 'export type A = 1\n',
      'README.md': "import { render } from 'hono-email'\nimport x from 'hono-email/smtp/node'\n",
    })
    expect(result.stderr.toString()).toBe('')
    expect(result.exitCode).toBe(0)
  }))

test('docs-and-tests check rejects a documented subpath that is not exported', () =>
  withFixture(async (cwd) => {
    const result = await runDocsAndTests(cwd, {
      'packages/core/package.json': corePackage,
      'docs/page.mdx': "text\nimport { X } from 'hono-email/missing'\n",
    })
    expect(result.exitCode).toBe(1)
    expect(result.stderr.toString()).toContain(
      `docs/page.mdx:2: "hono-email/missing" is not in hono-email's package.json exports.`,
    )
  }))

test('docs-and-tests check rejects an untested module and a stale allowlist entry', () =>
  withFixture(async (cwd) => {
    const result = await runDocsAndTests(cwd, {
      'packages/core/package.json': corePackage,
      'packages/core/src/new-module.ts': 'export const value = 1\n',
      'tools/lint/untested-modules.txt': 'packages/core/src/deleted.ts\n',
    })
    expect(result.exitCode).toBe(1)
    const stderr = result.stderr.toString()
    expect(stderr).toContain(
      'packages/core/src/new-module.ts: add a colocated new-module.test.ts(x)',
    )
    expect(stderr).toContain('packages/core/src/deleted.ts no longer exists')
  }))

test('docs-and-tests check accepts a shared colocated test that imports the module', () =>
  withFixture(async (cwd) => {
    const result = await runDocsAndTests(cwd, {
      'packages/core/package.json': corePackage,
      'packages/core/src/vite.ts': 'export default 1\n',
      'packages/core/src/entries.test.ts': "await import('./vite')\n",
      'packages/core/src/webpack.ts': 'export default 1\n',
      'packages/core/src/types-only.test.ts':
        "import type { X } from './webpack'\nimport type {\n  Y,\n} from './webpack'\n",
    })
    expect(result.exitCode).toBe(1)
    const stderr = result.stderr.toString()
    expect(stderr).not.toContain('src/vite.ts')
    expect(stderr).toContain('packages/core/src/webpack.ts: add a colocated')
  }))

test('docs-and-tests check ignores a tracked doc deleted from the work tree', () =>
  withFixture(async (cwd) => {
    await Bun.write(join(cwd, 'docs/gone.md'), '# Gone\n')
    Bun.spawnSync(['git', 'init', '--quiet'], { cwd })
    Bun.spawnSync(['git', 'add', 'docs/gone.md'], { cwd })
    await rm(join(cwd, 'docs/gone.md'))
    const result = Bun.spawnSync([process.execPath, docsAndTests], { cwd })
    expect(result.stderr.toString()).toBe('')
    expect(result.exitCode).toBe(0)
  }))

test('docs-and-tests check counts a runtime test that imports the module', () =>
  withFixture(async (cwd) => {
    const result = await runDocsAndTests(cwd, {
      'packages/core/package.json': corePackage,
      'packages/core/src/platform/node.ts': 'export default 1\n',
      'packages/core/src/platform/deno.ts': 'export default 1\n',
      'runtime-tests/node/node.test.ts':
        "import Node from '../../packages/core/src/platform/node.ts'\nimport type D from '../../packages/core/src/platform/deno'\n",
    })
    const stderr = result.stderr.toString()
    expect(stderr).not.toContain('platform/node.ts')
    expect(stderr).toContain('packages/core/src/platform/deno.ts: add a colocated')
  }))

test('docs-and-tests check counts a test of a pure barrel for its re-exported modules', () =>
  withFixture(async (cwd) => {
    const result = await runDocsAndTests(cwd, {
      'packages/core/package.json': corePackage,
      'packages/core/src/ui/a.ts': 'export const a = 1\n',
      'packages/core/src/ui/b.ts': 'export const b = 1\n',
      'packages/core/src/ui/index.ts': "export * from './a'\nexport { b } from './b'\n",
      'packages/core/src/ui/index.test.ts': "import { a } from '.'\n",
    })
    const stderr = result.stderr.toString()
    expect(stderr).not.toContain('ui/a.ts')
    expect(stderr).toContain('packages/core/src/ui/b.ts: add a colocated')
  }))

test('docs-and-tests check allows source folders named plan', () =>
  withFixture(async (cwd) => {
    const result = await runDocsAndTests(cwd, {
      'packages/core/package.json': corePackage,
      'packages/core/src/plan/index.ts': 'export const value = 1\n',
      'packages/core/src/plan/index.test.ts': "import { value } from './index'\n",
    })
    expect(result.stderr.toString()).toBe('')
    expect(result.exitCode).toBe(0)
  }))

test('docs-and-tests check rejects tracked plan folders', () =>
  withFixture(async (cwd) => {
    const result = await runDocsAndTests(cwd, { 'docs/plans/next.md': '# Next\n' })
    expect(result.exitCode).toBe(1)
    expect(result.stderr.toString()).toContain('docs/plans/next.md: plan and archive folders')
  }))

const docTypes = join(root, 'tools/lint/check-doc-types.mjs')

async function runDocTypes(cwd: string, files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) {
    await Bun.write(join(cwd, path), content)
  }
  Bun.spawnSync(['git', 'init', '--quiet'], { cwd })
  return Bun.spawnSync([process.execPath, docTypes], { cwd })
}

const receiptSource =
  'export type Receipt = EmailSendOptions & {\n  /** Shown in docs. */\n  ok: boolean\n  code?: number\n  retry?: boolean\n}\n'

test('doc-types check reports keys missing from or added to a restated source type', () =>
  withFixture(async (cwd) => {
    const result = await runDocTypes(cwd, {
      'packages/core/src/email.ts': receiptSource,
      'docs/api.mdx':
        '```ts\ntype Receipt = {\n  ok: boolean\n  extra?: string\n  retry?: boolean\n}\ntype LocalExample = { anything: 1 }\n```\n',
    })
    expect(result.exitCode).toBe(1)
    const stderr = result.stderr.toString()
    expect(stderr).toContain(
      'docs/api.mdx: type Receipt is missing "code", which the source type has.',
    )
    expect(stderr).toContain(
      'docs/api.mdx: type Receipt lists "extra", which the source type does not have.',
    )
    expect(stderr).not.toContain('LocalExample')
  }))

test('doc-types check accepts listed gaps and rejects stale ones', () =>
  withFixture(async (cwd) => {
    const result = await runDocTypes(cwd, {
      'packages/core/src/email.ts': receiptSource,
      'docs/api.mdx': '```ts\ntype Receipt = EmailSendOptions & {\n  ok: boolean\n}\n```\n',
      'tools/lint/doc-type-gaps.txt': '# held\nReceipt.code\nReceipt.retry\nReceipt.ok\n',
    })
    expect(result.exitCode).toBe(1)
    expect(result.stderr.toString().trim()).toBe(
      'tools/lint/doc-type-gaps.txt: Receipt.ok is no longer a gap; remove it.',
    )
  }))
