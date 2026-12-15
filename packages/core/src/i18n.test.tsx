import { describe, expect, it } from 'bun:test'

import { createTranslator, LocaleProvider, useLocale } from './i18n'
import { Body, Html, render, Text } from './index'

describe('i18n (LocaleContext, useLocale, createTranslator)', () => {
  it('useLocale returns "en" by default outside LocaleProvider', async () => {
    let capturedLocale = ''
    const TestComponent = () => {
      capturedLocale = useLocale()
      return <Text>{capturedLocale}</Text>
    }

    await render(<TestComponent />)
    expect(capturedLocale).toBe('en')
  })

  it('LocaleProvider provides custom locale to descendant components', async () => {
    let capturedLocale = ''
    const TestComponent = () => {
      capturedLocale = useLocale()
      return <Text>{capturedLocale}</Text>
    }

    await render(
      <LocaleProvider locale="fr-FR">
        <TestComponent />
      </LocaleProvider>,
    )
    expect(capturedLocale).toBe('fr-FR')
  })

  it('render({ locale: "ja" }) automatically wraps root in LocaleProvider', async () => {
    let capturedLocale = ''
    const DeepChild = () => {
      capturedLocale = useLocale()
      return <Text>Locale is {capturedLocale}</Text>
    }

    const { html } = await render(
      <Html>
        <Body>
          <DeepChild />
        </Body>
      </Html>,
      { locale: 'ja' },
    )

    expect(capturedLocale).toBe('ja')
    expect(html).toContain('Locale is ja')
  })

  it('nested LocaleProvider overrides ancestor locale', async () => {
    let outerLocale = ''
    let innerLocale = ''

    const Outer = () => {
      outerLocale = useLocale()
      return (
        <LocaleProvider locale="de">
          <Inner />
        </LocaleProvider>
      )
    }

    const Inner = () => {
      innerLocale = useLocale()
      return <Text>{innerLocale}</Text>
    }

    await render(<Outer />, { locale: 'ja' })
    expect(outerLocale).toBe('ja')
    expect(innerLocale).toBe('de')
  })

  it('createTranslator resolves exact matches', () => {
    const t = createTranslator({
      en: { title: 'Welcome' },
      ja: { title: 'ようこそ' },
      'pt-BR': { title: 'Bem-vindo ao Brasil' },
    })

    expect(t('en')).toEqual({ title: 'Welcome' })
    expect(t('ja')).toEqual({ title: 'ようこそ' })
    expect(t('pt-BR')).toEqual({ title: 'Bem-vindo ao Brasil' })
  })

  it('createTranslator falls back to language-only subtag before defaultLocale', () => {
    const t = createTranslator({
      en: { title: 'Welcome' },
      pt: { title: 'Bem-vindo' },
      'ja-JP': { title: 'ようこそ日本' },
    })

    expect(t('pt-BR')).toEqual({ title: 'Bem-vindo' })
  })

  it('createTranslator falls back to defaultLocale when neither exact nor language prefix matches', () => {
    const t = createTranslator({
      en: { title: 'Welcome' },
      ja: { title: 'ようこそ' },
    })

    expect(t('es-ES')).toEqual({ title: 'Welcome' })
    expect(t('de')).toEqual({ title: 'Welcome' })
  })

  it('createTranslator ignores Object.prototype members as locales', () => {
    const en = { greeting: 'Hello' }
    const t = createTranslator({ en })

    for (const locale of ['constructor', 'toString', '__proto__', 'valueOf-XX']) {
      expect(t(locale)).toBe(en)
    }
  })

  it('createTranslator respects custom defaultLocale', () => {
    const t = createTranslator(
      {
        en: { title: 'Welcome' },
        ja: { title: 'ようこそ' },
      },
      'ja',
    )

    expect(t('ko-KR')).toEqual({ title: 'ようこそ' })
  })

  it('createTranslator automatically uses useLocale() inside rendered components', async () => {
    const t = createTranslator({
      en: { greeting: 'Hello' },
      ja: { greeting: 'こんにちは' },
    })

    const GreetingComponent = () => {
      const { greeting } = t()
      return <Text>{greeting}</Text>
    }

    const enResult = await render(<GreetingComponent />, { locale: 'en' })
    expect(enResult.html).toContain('Hello')

    const jaResult = await render(<GreetingComponent />, { locale: 'ja' })
    expect(jaResult.html).toContain('こんにちは')
  })

  it('createTranslator throws when defaultLocale is not in catalogs', () => {
    const t = createTranslator({
      ja: { title: 'ようこそ' },
    })

    expect(() => t('fr')).toThrow('Translation catalog for defaultLocale "en" not found')
  })

  it('Html takes its lang from the render locale unless lang is given', async () => {
    const plain = await render(
      <Html>
        <Body />
      </Html>,
    )
    const localized = await render(
      <Html>
        <Body />
      </Html>,
      { locale: 'ja' },
    )
    const explicit = await render(
      <Html lang="fr">
        <Body />
      </Html>,
      { locale: 'ja' },
    )

    expect(plain.html).toContain('<html lang="en">')
    expect(localized.html).toContain('<html lang="ja">')
    expect(explicit.html).toContain('<html lang="fr">')
  })

  it('createTranslator matches locales case-insensitively, preferring an exact key', () => {
    const t = createTranslator({
      en: { hello: 'Hello' },
      'pt-BR': { hello: 'Olá' },
      ja: { hello: 'こんにちは' },
      JA: { hello: 'exact JA' },
    })

    expect(t('pt-br').hello).toBe('Olá')
    expect(t('PT-BR').hello).toBe('Olá')
    expect(t('Ja-JP').hello).toBe('こんにちは')
    expect(t('JA').hello).toBe('exact JA')
    expect(t('constructor').hello).toBe('Hello')
  })

  it('createTranslator drops subtags one at a time before the language', () => {
    const t = createTranslator({
      en: { hello: 'Hello' },
      zh: { hello: '你好' },
      'zh-Hant': { hello: '妳好' },
      'pt-BR': { hello: 'Olá' },
    })

    expect(t('zh-Hant-TW').hello).toBe('妳好')
    expect(t('zh-Hans-CN').hello).toBe('你好')
    expect(t('zh-Hant-x-private').hello).toBe('妳好')
    expect(t('pt_BR').hello).toBe('Olá')
  })
})
