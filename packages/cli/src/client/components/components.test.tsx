/** @jsxImportSource hono/jsx/dom */
import { describe, expect, test } from 'bun:test'

import type { PropsSchema } from '../../props/index.js'
import { PreviewPanel, type PreviewPanelProps } from './PreviewPanel'
import { PropsForm, type PropsFormProps } from './PropsForm'
import { TemplateList } from './TemplateList'

// Bun has no DOM, so these tests expand the hono/jsx/dom element tree by hand and call
// click handlers directly. Hooks return their initial state outside a render.
type Node = { tag: unknown; props: Record<string, unknown> }

const isCallable = (value: unknown): value is (...args: unknown[]) => unknown =>
  typeof value === 'function'

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && 'tag' in value && 'props' in value

const expand = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(expand)
  if (!isNode(value)) return value
  if (isCallable(value.tag)) return expand(value.tag(value.props))
  return { ...value, props: { ...value.props, children: expand(value.props.children) } }
}

const findAll = (value: unknown, match: (node: Node) => boolean): Node[] => {
  if (Array.isArray(value)) return value.flatMap((item) => findAll(item, match))
  if (!isNode(value)) return []
  return [...(match(value) ? [value] : []), ...findAll(value.props.children, match)]
}

const textOf = (value: unknown): string => {
  if (Array.isArray(value)) return value.map(textOf).join('')
  if (isNode(value)) return textOf(value.props.children)
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

const byClass = (name: string) => (node: Node) =>
  typeof node.props.class === 'string' && node.props.class.split(' ').includes(name)

const click = (node: Node | undefined): void => {
  const handler = node?.props.onClick
  if (!isCallable(handler)) throw new Error('node has no click handler')
  handler()
}

describe('TemplateList', () => {
  test('marks the selected template and reports clicks by name', () => {
    const selected: string[] = []
    const tree = expand(
      <TemplateList
        templates={[{ name: 'Welcome' }, { name: 'Receipt' }]}
        selected="Receipt"
        onSelect={(name) => selected.push(name)}
      />,
    )
    const buttons = findAll(tree, byClass('template-item'))

    expect(buttons.map(textOf)).toEqual(['Welcome', 'Receipt'])
    expect(findAll(tree, byClass('active')).map(textOf)).toEqual(['Receipt'])
    click(buttons[0])
    expect(selected).toEqual(['Welcome'])
  })
})

const panelProps = (overrides: Partial<PreviewPanelProps> = {}): PreviewPanelProps => ({
  tab: 'html',
  onSwitchTab: () => {},
  mobile: false,
  onSetMobile: () => {},
  previewDark: false,
  onSetPreviewDark: () => {},
  html: '<p>Hi</p><script>alert(1)</script>',
  text: 'Hi',
  error: null,
  warnings: [],
  warningsOpen: true,
  onToggleWarnings: () => {},
  ...overrides,
})

describe('PreviewPanel', () => {
  test('shows template HTML only in a sandboxed iframe that cannot run scripts', () => {
    const tree = expand(<PreviewPanel {...panelProps()} />)
    const [iframe, ...others] = findAll(tree, (node) => node.tag === 'iframe')

    expect(others).toEqual([])
    expect(iframe?.props.sandbox).toBe('')
    expect(String(iframe?.props.srcdoc)).toContain('<p>Hi</p>')
  })

  test('flags HTML over the Gmail clip limit', () => {
    const small = expand(<PreviewPanel {...panelProps({ html: '<p>x</p>' })} />)
    const large = expand(<PreviewPanel {...panelProps({ html: 'x'.repeat(103 * 1024) })} />)

    expect(findAll(small, byClass('over-limit'))).toEqual([])
    expect(findAll(large, byClass('over-limit'))).toHaveLength(1)
  })

  test('switches tabs, shows the active one, and lists warnings', () => {
    const tabs: string[] = []
    const tree = expand(
      <PreviewPanel
        {...panelProps({ tab: 'text', warnings: ['a', 'b'], onSwitchTab: (tab) => tabs.push(tab) })}
      />,
    )
    const tabButtons = findAll(tree, byClass('tab-btn'))

    expect(findAll(tree, byClass('active')).filter(byClass('tab-btn')).map(textOf)).toEqual([
      'Plain Text',
    ])
    click(tabButtons[1])
    expect(tabs).toEqual(['source'])
    expect(textOf(findAll(tree, byClass('warnings-badge')))).toBe('2')
    expect(textOf(findAll(tree, byClass('warnings-list')))).toBe('ab')
  })
})

const formProps = (
  schema: PropsSchema,
  overrides: Partial<PropsFormProps> = {},
): PropsFormProps => ({
  schema,
  values: {},
  onChange: () => {},
  mode: 'form',
  onSwitchMode: () => {},
  jsonValue: '{}',
  jsonError: null,
  onJsonChange: () => {},
  ...overrides,
})

describe('PropsForm', () => {
  test('renders one control per schema type', () => {
    const tree = expand(
      <PropsForm
        {...formProps({
          name: { type: 'string', required: true },
          bio: { type: 'string', required: false, multiline: true },
          count: { type: 'number', required: false },
          enabled: { type: 'boolean', required: false },
          plan: { type: 'select', required: false, options: ['free', 'pro'] },
        })}
      />,
    )

    expect(findAll(tree, byClass('field-input')).map((node) => node.props.type)).toEqual([
      'text',
      'number',
    ])
    expect(findAll(tree, byClass('field-textarea'))).toHaveLength(1)
    expect(findAll(tree, byClass('field-checkbox'))).toHaveLength(1)
    expect(findAll(tree, (node) => node.tag === 'option').map(textOf)).toEqual(['free', 'pro'])
    expect(findAll(tree, byClass('field-label-required'))).toHaveLength(1)
  })

  test('adds array items from item defaults and removes the clicked one', () => {
    const changes: unknown[] = []
    const schema: PropsSchema = {
      items: {
        type: 'array',
        required: false,
        item: {
          sku: { type: 'string', required: false },
          qty: { type: 'number', required: false, defaultValue: 1 },
          gift: { type: 'boolean', required: false },
        },
      },
    }
    const tree = expand(
      <PropsForm
        {...formProps(schema, {
          values: { items: [{ sku: 'a' }, { sku: 'b' }] },
          onChange: (key, value) => changes.push([key, value]),
        })}
      />,
    )

    click(findAll(tree, byClass('array-add'))[0])
    click(findAll(tree, byClass('array-item-remove'))[0])
    expect(changes).toEqual([
      ['items', [{ sku: 'a' }, { sku: 'b' }, { sku: '', qty: 1, gift: false }]],
      ['items', [{ sku: 'b' }]],
    ])
  })

  test('shows a hint without a schema and switches to JSON mode', () => {
    const modes: string[] = []
    const tree = expand(
      <PropsForm {...formProps({}, { onSwitchMode: (mode) => modes.push(mode) })} />,
    )

    expect(textOf(findAll(tree, byClass('empty-state')))).toContain('previewProps')
    click(findAll(tree, byClass('mode-btn'))[1])
    expect(modes).toEqual(['json'])
  })
})
