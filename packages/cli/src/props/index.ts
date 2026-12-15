import type { Child } from 'hono/jsx'

/**
 * User-facing prop spec for a single prop in the `previewProps` export.
 *
 * @example
 * ```tsx
 * import type { PreviewPropsConfig } from '@hono-email/cli'
 *
 * export const previewProps = {
 *   name: { type: 'string', default: 'Guest' },
 *   showButton: { type: 'boolean', default: true },
 *   address: { type: 'string', multiline: true, default: 'Line 1\nLine 2' },
 *   tags: { type: 'array', default: ['Item A', 'Item B'] },
 *   items: {
 *     type: 'array',
 *     item: { name: { type: 'string' }, qty: { type: 'number' } },
 *     default: [{ name: 'Widget', qty: 1 }],
 *   },
 * } satisfies PreviewPropsConfig
 * ```
 *
 * - `multiline: true` renders a string prop as a textarea.
 * - `item` describes each element of an object array so the form can edit
 *   fields per item (add/remove). Arrays without `item` edit as a list of
 *   string values.
 */
export type PreviewPropSpec = {
  type?: 'string' | 'number' | 'boolean' | 'select' | 'array'
  default?: unknown
  required?: boolean
  options?: string[]
  /** Render a string prop as a multi-line textarea. */
  multiline?: boolean
  /** Field schema for each element of an object array. */
  item?: PreviewPropsConfig
}

/**
 * Schema that template authors export as `previewProps` alongside their email
 * component. A module without a default export may use one named component.
 */
export type PreviewPropsConfig = Record<string, PreviewPropSpec>

type PreviewPropsFor<Props extends object> = {
  [Key in Extract<keyof Props, string>]?: PreviewPropSpecFor<Props[Key]>
}

type TypedOrDefault<Value, Kind extends PreviewPropSpec['type']> =
  | { type: Kind; default?: Value }
  | { type?: Kind; default: NonNullable<Value> }

type PreviewPropSpecFor<Value> = { required?: boolean } & ([NonNullable<Value>] extends [string]
  ? {
      type?: 'string' | 'select'
      default?: Value
      options?: NonNullable<Value>[]
      multiline?: boolean
    }
  : [NonNullable<Value>] extends [number]
    ? TypedOrDefault<Value, 'number'>
    : [NonNullable<Value>] extends [boolean]
      ? TypedOrDefault<Value, 'boolean'>
      : [NonNullable<Value>] extends [readonly (infer Item)[]]
        ? [Item] extends [string]
          ? TypedOrDefault<Value, 'array'> & { item?: never }
          : [Item] extends [object]
            ? TypedOrDefault<Value, 'array'> & { item: PreviewPropsFor<Item> }
            : never
        : never)

/**
 * Checks a preview schema against the email component's props without changing it.
 * Fields may describe a subset of the props. Non-string fields need a type or a
 * non-null default. Object arrays also need an item schema; primitive lists edit strings.
 *
 * @example
 * ```ts
 * type Props = { name: string; count: number }
 * export const previewProps = definePreviewProps<Props>()({
 *   name: { type: 'string', default: 'Guest' },
 *   count: { type: 'number', default: 1 },
 * })
 * ```
 */
export function definePreviewProps<Props extends object>(): <Config extends PreviewPropsFor<Props>>(
  config: Config & Record<Exclude<keyof Config, keyof Props>, never>,
) => Config {
  return (config) => config
}

export type PropsFieldSchema = {
  type: 'string' | 'number' | 'boolean' | 'select' | 'array'
  required: boolean
  defaultValue?: unknown
  options?: string[]
  multiline?: boolean
  item?: PropsSchema
}

export type PropsSchema = {
  [key: string]: PropsFieldSchema
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

const VALID_TYPES = new Set(['string', 'number', 'boolean', 'select', 'array'])

function isValidType(type: unknown): type is 'string' | 'number' | 'boolean' | 'select' | 'array' {
  return typeof type === 'string' && VALID_TYPES.has(type)
}

function inferType(value: unknown): 'string' | 'number' | 'boolean' | 'array' {
  if (typeof value === 'boolean') return 'boolean'
  if (typeof value === 'number') return 'number'
  if (Array.isArray(value)) return 'array'
  return 'string'
}

function normalizeSpec(spec: Record<string, unknown>): PropsFieldSchema {
  const explicitType = isValidType(spec.type) ? spec.type : undefined
  const type = explicitType ?? inferType(spec.default) ?? 'string'

  return {
    type,
    required: spec.required === true,
    ...(spec.default !== undefined ? { defaultValue: spec.default } : {}),
    ...(Array.isArray(spec.options) ? { options: spec.options.map(String) } : {}),
    ...(type === 'string' && spec.multiline === true ? { multiline: true } : {}),
    ...(type === 'array' && isObject(spec.item) ? { item: normalizeSchema(spec.item) } : {}),
  }
}

function normalizeSchema(raw: Record<string, unknown>): PropsSchema {
  const schema: PropsSchema = {}
  for (const [key, spec] of Object.entries(raw)) {
    if (!isObject(spec)) {
      continue
    }
    schema[key] = normalizeSpec(spec)
  }
  return schema
}

/**
 * Extract a props schema from a template module's `previewProps` export.
 *
 * Without a module-level `previewProps`, the resolved component's own `previewProps`
 * property is used. If neither exists, returns an empty schema
 * so the preview UI can fall back to JSON mode.
 */
export function extractPropsSchema(mod: Record<string, unknown>): PropsSchema {
  // A component with its own `previewProps` is how resolveComponent finds a named export,
  // so that object is its schema when the module exports none.
  const component = resolveComponent(mod)
  const raw: unknown = isObject(mod.previewProps)
    ? mod.previewProps
    : component === null
      ? undefined
      : Reflect.get(component, 'previewProps')
  if (!isObject(raw)) {
    return {}
  }

  return normalizeSchema(raw)
}

/**
 * Resolve the email component from a template module.
 *
 * Checks `default` first, then named functions with their own `previewProps`.
 * A module-level `previewProps` export also allows one named function.
 */
type EmailComponent = (props: Record<string, unknown>) => Child

function isEmailComponent(v: unknown, isDefault = false): v is EmailComponent {
  return (
    typeof v === 'function' &&
    (isDefault || Object.prototype.hasOwnProperty.call(v, 'previewProps'))
  )
}

export function resolveComponent(mod: Record<string, unknown>): EmailComponent | null {
  if (isEmailComponent(mod.default, true)) {
    return mod.default
  }

  for (const [key, value] of Object.entries(mod)) {
    if (key === 'previewProps') continue
    if (isEmailComponent(value)) {
      return value
    }
  }

  if (isObject(mod.previewProps)) {
    const namedFunctions = Object.entries(mod).filter(
      ([key, value]) => key !== 'previewProps' && typeof value === 'function',
    )
    const component = namedFunctions[0]?.[1]
    if (namedFunctions.length === 1 && isEmailComponent(component, true)) {
      return component
    }
  }

  return null
}

export class MissingRequiredPropsError extends Error {
  constructor(public missingProps: string[]) {
    super(`Missing required props: ${missingProps.join(', ')}`)
    this.name = 'MissingRequiredPropsError'
  }
}

export function mergePropsWithDefaults(
  schema: PropsSchema,
  userProps: Record<string, unknown>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { __proto__: null }
  for (const [key, spec] of Object.entries(schema)) {
    if (Object.hasOwn(userProps, key)) {
      merged[key] = userProps[key]
    } else if (spec.defaultValue !== undefined) {
      merged[key] = spec.defaultValue
    }
  }
  for (const [key, value] of Object.entries(userProps)) {
    if (!Object.hasOwn(merged, key)) {
      merged[key] = value
    }
  }

  const missing = Object.entries(schema)
    .filter(([, spec]) => spec.required)
    .map(([key]) => key)
    .filter((key) => !Object.hasOwn(merged, key))
  if (missing.length > 0) {
    throw new MissingRequiredPropsError(missing)
  }

  return merged
}
