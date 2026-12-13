import { describe, expect, test } from 'bun:test'

import { renderTemplate } from './renderer'

describe('renderTemplate', () => {
  test('renders props and inlines cid images so the preview can show them', async () => {
    const Template = (props: Record<string, unknown>) => (
      <div>
        <p>Hello {String(props.name)}</p>
        <img src="cid:logo" alt="Logo" width="10" height="10" />
      </div>
    )
    const result = await renderTemplate(
      Template,
      { name: 'Ada' },
      {
        attachments: [
          {
            filename: 'logo.png',
            content: new Uint8Array([1, 2, 3]),
            contentType: 'image/png',
            cid: 'logo',
          },
        ],
      },
    )

    expect(result.html).toContain('Hello Ada')
    expect(result.html).toContain('src="data:image/png;base64,AQID"')
    expect(result.html).not.toContain('cid:logo')
    expect(result.text).toContain('Hello Ada')
  })

  test('reports strict-mode warnings instead of throwing on them', async () => {
    const Template = () => <div style={{ opacity: '0.5' }}>x</div>
    const result = await renderTemplate(Template, {})

    expect(result.warnings.length).toBeGreaterThan(0)
  })

  test('still throws strict-mode errors so the preview shows them', async () => {
    const Template = () => <div style={{ '--x': '1' }}>x</div>
    const error = await renderTemplate(Template, {}).then(
      () => undefined,
      (reason: unknown) => reason,
    )
    expect(error instanceof Error ? error.message : error).toContain('CSS variables')
  })
})
