import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createTemplateLoader, renderDiscoveredTemplate } from './runner'

const entry = { name: 'Welcome', filePath: '/templates/welcome.tsx' }

describe('renderDiscoveredTemplate', () => {
  test('renders with previewProps defaults and inlines valid cid attachments only', async () => {
    const result = await renderDiscoveredTemplate(entry, async () => ({
      default: (props: Record<string, unknown>) => (
        <div>
          <p>Hi {String(props.name)}</p>
          <img src="cid:logo" alt="Logo" width="1" height="1" />
        </div>
      ),
      previewProps: { name: { default: 'Ada' } },
      attachments: [
        { cid: 'logo', content: new Uint8Array([1, 2, 3]), contentType: 'image/png' },
        { cid: 42, content: 'ignored' },
      ],
    }))

    expect(result.name).toBe('Welcome')
    expect(result.html).toContain('Hi Ada')
    expect(result.html).toContain('src="data:image/png;base64,AQID"')
    expect(result.text).toContain('Hi Ada')
  })

  test('rejects a module without a component', async () => {
    const error = await renderDiscoveredTemplate(entry, async () => ({ value: 1 })).then(
      () => undefined,
      (reason: unknown) => reason,
    )
    expect(error instanceof Error ? error.message : error).toBe(
      'No exported component function found',
    )
  })
})

describe('createTemplateLoader', () => {
  test('rejects a missing directory and a file given as the template directory', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'hono-email-runner-'))
    try {
      const file = join(dir, 'not-a-dir.txt')
      await writeFile(file, '')
      const reasons = await Promise.all(
        [join(dir, 'missing'), file].map((path) =>
          createTemplateLoader({ dir: path }).then(
            () => undefined,
            (reason: unknown) => (reason instanceof Error ? reason.message : reason),
          ),
        ),
      )
      expect(reasons[0]).toContain('does not exist.')
      expect(reasons[1]).toContain('is not a directory.')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
