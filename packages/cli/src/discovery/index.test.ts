import { describe, expect, spyOn, test, afterAll, beforeAll } from 'bun:test'
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { discoverTemplates, invalidateTemplateDiscovery } from './index'

describe('discoverTemplates', () => {
  let tempDir: string

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'hono-email-discovery-'))
    writeFileSync(join(tempDir, 'welcome.tsx'), 'export default {}')
    writeFileSync(join(tempDir, 'receipt.jsx'), 'export default {}')

    const subDir = join(tempDir, 'auth')
    mkdirSync(subDir)
    writeFileSync(join(subDir, 'reset-password.tsx'), 'export default {}')
  })

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  test('discovers templates recursively and converts names to PascalCase', () => {
    const templates = discoverTemplates(tempDir)
    expect(templates).toHaveLength(3)

    const welcome = templates.find((t) => t.name === 'Welcome')
    expect(welcome).toBeDefined()
    expect(welcome?.filePath).toBe(join(tempDir, 'welcome.tsx'))

    const reset = templates.find((t) => t.name === 'Auth/ResetPassword')
    expect(reset).toBeDefined()
    expect(reset?.filePath).toBe(join(tempDir, 'auth/reset-password.tsx'))

    expect(templates.find((t) => t.name === 'Receipt')?.filePath).toBe(join(tempDir, 'receipt.jsx'))
  })

  test('returns empty array if directory does not exist', () => {
    const templates = discoverTemplates(join(tempDir, 'non-existent-directory'))
    expect(templates).toEqual([])
  })
})

describe('discoverTemplates exclusions and cache', () => {
  test('skips dependency, hidden, and build output directories', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'hono-email-exclusions-'))
    try {
      writeFileSync(join(tempDir, 'visible.tsx'), 'export default {}')
      for (const directory of ['node_modules', '.git', '.hidden', 'dist', 'build', 'coverage']) {
        mkdirSync(join(tempDir, directory))
        writeFileSync(join(tempDir, directory, `${directory.replaceAll('.', '')}.tsx`), '')
      }

      expect(discoverTemplates(tempDir).map((template) => template.name)).toEqual(['Visible'])
    } finally {
      invalidateTemplateDiscovery(tempDir)
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  test('skips colocated test, spec and story files', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'hono-email-colocated-'))
    try {
      for (const name of [
        'welcome.tsx',
        'welcome.test.tsx',
        'welcome.spec.jsx',
        'welcome.stories.tsx',
        'contest.tsx',
      ]) {
        writeFileSync(join(tempDir, name), '')
      }
      mkdirSync(join(tempDir, 'linked'))
      writeFileSync(join(tempDir, 'linked', 'target.test.tsx'), '')
      symlinkSync(join(tempDir, 'linked', 'target.test.tsx'), join(tempDir, 'alias.test.tsx'))

      expect(discoverTemplates(tempDir).map((template) => template.name)).toEqual([
        'Contest',
        'Welcome',
      ])
    } finally {
      invalidateTemplateDiscovery(tempDir)
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  test('skips hidden template files', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'hono-email-hidden-files-'))
    try {
      writeFileSync(join(tempDir, 'visible.tsx'), '')
      writeFileSync(join(tempDir, '.hidden.tsx'), '')

      expect(discoverTemplates(tempDir).map((template) => template.name)).toEqual(['Visible'])
    } finally {
      invalidateTemplateDiscovery(tempDir)
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  test('caches results until invalidated', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'hono-email-cache-'))
    try {
      writeFileSync(join(tempDir, 'first.tsx'), '')
      expect(discoverTemplates(tempDir).map((template) => template.name)).toEqual(['First'])

      writeFileSync(join(tempDir, 'second.tsx'), '')
      expect(discoverTemplates(tempDir).map((template) => template.name)).toEqual(['First'])

      invalidateTemplateDiscovery(tempDir)
      expect(discoverTemplates(tempDir).map((template) => template.name)).toEqual([
        'First',
        'Second',
      ])
    } finally {
      invalidateTemplateDiscovery(tempDir)
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  test('returns fresh entry objects so callers cannot corrupt the cache', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'hono-email-cache-copy-'))
    try {
      writeFileSync(join(tempDir, 'first.tsx'), '')

      const first = discoverTemplates(tempDir)
      expect(first[0]).toBeDefined()
      if (first[0]) first[0].filePath = '/mutated'

      const second = discoverTemplates(tempDir)
      expect(second[0]).toBeDefined()
      expect(second[0]?.filePath).toBe(join(tempDir, 'first.tsx'))
    } finally {
      invalidateTemplateDiscovery(tempDir)
      rmSync(tempDir, { recursive: true, force: true })
    }
  })
})

describe('discoverTemplates symlink cycles', () => {
  test('does not follow a directory symlink back into an already visited path', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'hono-email-symlink-'))
    try {
      const directory = join(tempDir, 'a')
      mkdirSync(directory)
      writeFileSync(join(directory, 'foo.tsx'), '')
      symlinkSync(directory, join(directory, 'loop'), 'dir')

      const templates = discoverTemplates(tempDir)
      expect(templates).toEqual([
        {
          name: 'A/Foo',
          filePath: join(directory, 'foo.tsx'),
        },
      ])
    } finally {
      invalidateTemplateDiscovery(tempDir)
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  test('skips symlinked directories outside the template root', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'hono-email-symlink-outside-'))
    const outsideDir = mkdtempSync(join(tmpdir(), 'hono-email-symlink-target-'))
    const warnSpy = spyOn(console, 'warn').mockImplementation(() => {})
    try {
      writeFileSync(join(outsideDir, 'outside.tsx'), '')
      symlinkSync(outsideDir, join(tempDir, 'shared'), 'dir')

      expect(discoverTemplates(tempDir)).toEqual([])
      expect(warnSpy.mock.calls).toHaveLength(1)
      expect(String(warnSpy.mock.calls[0]?.[0] ?? '')).toContain(join(tempDir, 'shared'))
    } finally {
      warnSpy.mockRestore()
      invalidateTemplateDiscovery(tempDir)
      rmSync(tempDir, { recursive: true, force: true })
      rmSync(outsideDir, { recursive: true, force: true })
    }
  })

  test('warns only once per resolved symlink path', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'hono-email-symlink-warn-once-'))
    const outsideDir = mkdtempSync(join(tmpdir(), 'hono-email-symlink-target-once-'))
    const warnSpy = spyOn(console, 'warn').mockImplementation(() => {})
    try {
      writeFileSync(join(outsideDir, 'outside.tsx'), '')
      symlinkSync(outsideDir, join(tempDir, 'shared'), 'dir')

      discoverTemplates(tempDir)
      invalidateTemplateDiscovery(tempDir)
      discoverTemplates(tempDir)

      expect(warnSpy).toHaveBeenCalledTimes(1)
    } finally {
      warnSpy.mockRestore()
      invalidateTemplateDiscovery(tempDir)
      rmSync(tempDir, { recursive: true, force: true })
      rmSync(outsideDir, { recursive: true, force: true })
    }
  })
})

describe('discoverTemplates name collision', () => {
  let tempDir: string

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'hono-email-collision-'))

    mkdirSync(join(tempDir, 'dir1', 'dir2'), { recursive: true })
    writeFileSync(join(tempDir, 'dir1', 'dir2', 'component.tsx'), 'export default {}')

    mkdirSync(join(tempDir, 'dir1-dir2'), { recursive: true })
    writeFileSync(join(tempDir, 'dir1-dir2', 'component.tsx'), 'export default {}')
  })

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  test('directory separators and hyphens produce distinct names', () => {
    const templates = discoverTemplates(tempDir)
    const names = templates.map((t) => t.name)
    expect(new Set(names).size).toBe(names.length)
    expect(names).toContain('Dir1/Dir2/Component')
    expect(names).toContain('Dir1Dir2/Component')
  })
})

describe('discoverTemplates name collisions', () => {
  test('warns when two files map to the same template name', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hono-email-discovery-collide-'))
    writeFileSync(join(dir, 'foo-bar.tsx'), 'export default {}')
    writeFileSync(join(dir, 'FooBar.tsx'), 'export default {}')
    const warn = spyOn(console, 'warn').mockImplementation(() => {})
    try {
      discoverTemplates(dir)
      expect(warn).toHaveBeenCalledTimes(1)
      expect(String(warn.mock.calls[0]?.[0])).toContain('share the name "FooBar"')
    } finally {
      warn.mockRestore()
      invalidateTemplateDiscovery(dir)
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
