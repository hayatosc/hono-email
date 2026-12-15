import { createContext, useContext } from 'hono/jsx'
import type { Child, Context, FC } from 'hono/jsx'

/**
 * Context storing the active email locale. Defaults to `'en'`.
 */
export const LocaleContext: Context<string> = createContext<string>('en')

export type LocaleProviderProps = {
  locale: string
  children?: Child
}

/**
 * Provides an email locale context to descendant JSX components.
 *
 * @param props - Component props containing `locale` and optional `children`.
 *
 * @example
 * ```tsx
 * <LocaleProvider locale="ja">
 *   <EmailBody />
 * </LocaleProvider>
 * ```
 */
export const LocaleProvider: FC<LocaleProviderProps> = ({ locale, children }) => (
  <LocaleContext.Provider value={locale}>{children}</LocaleContext.Provider>
)

/**
 * Wraps a JSX tree in LocaleProvider if locale is specified.
 */
export const wrapWithLocaleProvider = (jsx: Child, locale?: string): Child =>
  locale ? <LocaleProvider locale={locale}>{jsx}</LocaleProvider> : jsx

/**
 * Returns the current email locale (e.g., `'ja'`, `'en-US'`) from context.
 * Falls back to `'en'` when rendered outside a `LocaleProvider`.
 *
 * @example
 * ```tsx
 * const Greeting = () => {
 *   const locale = useLocale()
 *   return <Text>{locale === 'ja' ? 'こんにちは' : 'Hello'}</Text>
 * }
 * ```
 */
export const useLocale = (): string => useContext(LocaleContext)

/**
 * Lightweight catalog translator helper with progressive locale fallback.
 *
 * Fallback order for `'zh-Hant-TW'`:
 * 1. Exact match (`'zh-Hant-TW'`)
 * 2. Shorter prefixes, one subtag at a time (`'zh-Hant'`, then `'zh'`)
 * 3. Default locale (`defaultLocale`, defaults to `'en'`)
 *
 * Keys are matched case-insensitively (`'pt-br'` finds `'pt-BR'`); an exact key wins.
 *
 * @param catalogs - Dictionary mapping locale codes to translation objects.
 * @param defaultLocale - Fallback locale code. Defaults to `'en'`.
 * @returns A translation resolver function accepting an optional locale override (defaults to `useLocale()`).
 *
 * @example
 * ```tsx
 * const t = createTranslator({
 *   en: { greeting: 'Hello' },
 *   ja: { greeting: 'こんにちは' },
 * })
 *
 * const Greeting = () => {
 *   const { greeting } = t()
 *   return <Text>{greeting}</Text>
 * }
 * ```
 */
export function createTranslator<TDict extends Record<string, unknown>>(
  catalogs: Record<string, TDict>,
  defaultLocale = 'en',
): (locale?: string) => TDict {
  return (locale = useLocale()): TDict => {
    // Locales often come from request headers, so `constructor` must not resolve to Object's.
    // Language tags are case-insensitive (`pt-br` is `pt-BR`); an exact key is preferred.
    const lookup = (key: string): TDict | undefined => {
      if (Object.hasOwn(catalogs, key)) return catalogs[key]
      const lower = key.toLowerCase()
      const match = Object.keys(catalogs).find((candidate) => candidate.toLowerCase() === lower)
      return match === undefined ? undefined : catalogs[match]
    }
    // RFC 4647 lookup: drop trailing subtags one at a time (`zh-Hant-TW`, `zh-Hant`, `zh`),
    // also dropping a singleton left at the end. `_` is accepted as in POSIX locales.
    const subtags = locale.split(/[-_]/)
    while (subtags.length > 0) {
      const match = lookup(subtags.join('-'))
      if (match !== undefined) {
        return match
      }
      subtags.pop()
      if (subtags.at(-1)?.length === 1) subtags.pop()
    }
    const defaultMatch = lookup(defaultLocale)
    if (defaultMatch !== undefined) {
      return defaultMatch
    }
    throw new Error(
      `[hono-email] Translation catalog for defaultLocale "${defaultLocale}" not found in catalogs: [${Object.keys(catalogs).join(', ')}]`,
    )
  }
}
