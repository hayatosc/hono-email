import { decodeHTMLAttribute as decodeHtmlAttributeValue } from 'entities'

import { collectCssDeclarations, cssUrls } from '../css/parser'
import { rawTextElement, tokenizeHtml } from '../html-tokenizer'
import { ALWAYS_BLOCKED_TAGS, EMAIL_CLIENT_NAMES, type EmailClient } from './caniemail'
import { clientData, tables } from './caniemail-data'
import {
  collectOpeningTags,
  extractConditionalCommentPayloads,
  stripHtmlComments,
  type OpeningTag,
} from './tags'

const formatClients = (clients: EmailClient[]): string => {
  const names = clients.map((c) => EMAIL_CLIENT_NAMES[c])
  return names.length === 1
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

const getClientCompatibility = (
  key: string,
  warningClients: EmailClient[],
): { unsupported: EmailClient[]; partial: EmailClient[]; url: string } | undefined => {
  const entry = clientData[key]
  if (!entry) return undefined
  const unsupported = warningClients.filter((c) => entry[c] === 'n')
  const partial = warningClients.filter((c) => entry[c] === 'a')
  return unsupported.length > 0 || partial.length > 0
    ? { unsupported, partial, url: entry.url }
    : undefined
}

const IMPORTANT_PATTERN = /\s*!important\b/gi
const DANGEROUS_URL_SCHEMES = new Set(['data', 'file', 'javascript', 'vbscript'])
const DANGEROUS_CSS_URL_SCHEMES = new Set(['file', 'javascript', 'vbscript'])

const stripCssComments = (cssText: string): string => {
  let stripped = ''
  let index = 0
  while (index < cssText.length) {
    const char = cssText[index] ?? ''
    if (char === '/' && cssText[index + 1] === '*') {
      const end = cssText.indexOf('*/', index + 2)
      stripped += ' '
      index = end < 0 ? cssText.length : end + 2
      continue
    }
    if (char === '"' || char === "'") {
      const quote = char
      stripped += char
      index += 1
      while (index < cssText.length) {
        const inner = cssText[index] ?? ''
        stripped += inner
        index += 1
        if (inner === '\\') {
          if (index < cssText.length) {
            stripped += cssText[index] ?? ''
            index += 1
          }
          continue
        }
        if (inner === quote || inner === '\n' || inner === '\r' || inner === '\f') break
      }
      continue
    }
    if (char === 'u' || char === 'U') {
      const lower = cssText.slice(index, index + 4).toLowerCase()
      if (lower === 'url(' && !/[\w-]/.test(cssText[index - 1] ?? '')) {
        const end = cssText.indexOf(')', index + 4)
        stripped += cssText.slice(index, end < 0 ? cssText.length : end + 1)
        index = end < 0 ? cssText.length : end + 1
        continue
      }
    }
    if (char === '\\' && index + 1 < cssText.length) {
      stripped += cssText.slice(index, index + 2)
      index += 2
      continue
    }
    stripped += char
    index += 1
  }
  return stripped
}

const normalizeCssValue = (value: string): string =>
  stripCssComments(value).replace(IMPORTANT_PATTERN, ' ').replace(/\s+/g, ' ').trim().toLowerCase()

const CSS_HEX_DIGIT_PATTERN = /[0-9a-f]/i
const CSS_WHITESPACE_PATTERN = /[\t\n\f\r ]/
// CSS escapes can encode property names, function names, and URL schemes (for example
// `\6a avascript:`); decode them before security checks that inspect token text.
const decodeCssEscapes = (value: string): string => {
  let decoded = ''
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index]
    if (char !== '\\') {
      decoded += char
      continue
    }
    const next = value[index + 1]
    if (next === undefined) {
      decoded += '\uFFFD'
      break
    }
    if (next === '\n' || next === '\f') {
      index += 1
      continue
    }
    if (next === '\r') {
      index += value[index + 2] === '\n' ? 2 : 1
      continue
    }
    let cursor = index + 1
    let hex = ''
    while (
      cursor < value.length &&
      hex.length < 6 &&
      CSS_HEX_DIGIT_PATTERN.test(value[cursor] ?? '')
    ) {
      hex += value[cursor]
      cursor += 1
    }
    if (hex.length > 0) {
      if (CSS_WHITESPACE_PATTERN.test(value[cursor] ?? '')) {
        cursor += value[cursor] === '\r' && value[cursor + 1] === '\n' ? 2 : 1
      }
      let codePoint = Number.parseInt(hex, 16)
      if (codePoint === 0 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) {
        codePoint = 0xfffd
      }
      decoded += String.fromCodePoint(codePoint)
      index = cursor - 1
      continue
    }
    decoded += next
    index += 1
  }
  return decoded
}

const getUrlScheme = (value: string): string | undefined => {
  const decoded = value.trim()
  const compacted = Array.from(decoded)
    .filter((character) => {
      const codePoint = character.codePointAt(0) ?? 0
      return codePoint > 0x20 && codePoint !== 0x7f
    })
    .join('')
  const match = compacted.match(/^([a-z][a-z0-9+.-]*):/iu)
  return match?.[1]?.toLowerCase()
}

const validateTags = (
  openingTags: OpeningTag[],
  warnings: Set<string>,
  warningClients: EmailClient[],
): void => {
  for (const tag of openingTags) {
    if (ALWAYS_BLOCKED_TAGS.has(tag.name)) {
      throw new Error(
        `The <${tag.name}> tag isn't allowed in HTML email strict mode. Active content and embedded resources must not be used in email HTML.`,
      )
    }

    const disallowedEntry = tables.disallowedTags[tag.name]
    if (disallowedEntry) {
      throw new Error(`${disallowedEntry.message} See: ${disallowedEntry.url}`)
    }

    const warningEntry = tables.warningTags[tag.name]
    if (warningEntry) {
      warnings.add(`${warningEntry.message} See: ${warningEntry.url}`)
    }

    if (warningClients.length > 0) {
      const compat = getClientCompatibility(`html-tag:${tag.name}`, warningClients)
      if (compat) {
        if (compat.unsupported.length > 0) {
          warnings.add(
            `The <${tag.name}> tag is not supported in ${formatClients(compat.unsupported)}. See: ${compat.url}`,
          )
        }
        if (compat.partial.length > 0) {
          warnings.add(
            `The <${tag.name}> tag has partial support in ${formatClients(compat.partial)}. See: ${compat.url}`,
          )
        }
      }
    }
  }
}

const validateAnchors = (openingTags: OpeningTag[]): void => {
  for (const tag of openingTags) {
    if (tag.name !== 'a') {
      continue
    }

    const href = tag.attributes.get('href')

    if (href === undefined || href.trim() === '') {
      throw new Error(
        'The <a> tag is missing an href attribute. Use <Link href="..."> or <Button href="..."> with a real destination URL.',
      )
    }
  }
}

const detectImageFormats = (src: string | undefined, srcset: string | undefined): Set<string> => {
  const formats = new Set<string>()
  if (src) {
    const trimmedSrc = src.trim()
    const normalizedSrc = trimmedSrc.toLowerCase()
    if (normalizedSrc.startsWith('data:')) {
      formats.add('base64')
      if (normalizedSrc.includes('image/webp')) formats.add('webp')
      if (normalizedSrc.includes('image/avif')) formats.add('avif')
      if (normalizedSrc.includes('image/svg+xml')) formats.add('svg')
    } else {
      const path = (trimmedSrc.split(/[?#]/)[0] ?? '').toLowerCase()
      if (path.endsWith('.webp')) formats.add('webp')
      if (path.endsWith('.avif')) formats.add('avif')
      if (path.endsWith('.svg')) formats.add('svg')
    }
  }
  if (srcset) {
    const urls = srcset
      .split(',')
      .map((s) => s.trim().split(/\s+/)[0])
      .filter((s): s is string => Boolean(s))
    for (const url of urls) {
      const normalizedUrl = url.toLowerCase()
      if (normalizedUrl.startsWith('data:')) {
        formats.add('base64')
        if (normalizedUrl.includes('image/webp')) formats.add('webp')
        if (normalizedUrl.includes('image/avif')) formats.add('avif')
        if (normalizedUrl.includes('image/svg+xml')) formats.add('svg')
      } else {
        const path = (url.split(/[?#]/)[0] ?? '').toLowerCase()
        if (path.endsWith('.webp')) formats.add('webp')
        if (path.endsWith('.avif')) formats.add('avif')
        if (path.endsWith('.svg')) formats.add('svg')
      }
    }
  }
  return formats
}

// Attributes whose value the client fetches as a resource, checked like `src`.
const RESOURCE_URL_ATTRIBUTES = ['src', 'background'] as const

// Candidate URLs run to the next whitespace, so commas inside data URLs stay part of them.
const splitSrcset = (srcset: string): string[] => {
  const urls: string[] = []
  let index = 0
  while (index < srcset.length) {
    while (index < srcset.length && /[\s,]/.test(srcset[index] ?? '')) index += 1
    const start = index
    while (index < srcset.length && !/\s/.test(srcset[index] ?? '')) index += 1
    const url = srcset.slice(start, index).replace(/,+$/, '')
    if (url !== '') urls.push(url)
    if (srcset.slice(start, index).endsWith(',')) continue
    while (index < srcset.length && srcset[index] !== ',') index += 1
  }
  return urls
}

const validateUnsafeAttributes = (
  openingTags: OpeningTag[],
  warnings: Set<string>,
  warningClients: EmailClient[],
): void => {
  for (const tag of openingTags) {
    for (const attributeName of tag.attributes.keys()) {
      if (attributeName.startsWith('on')) {
        throw new Error(
          `The '${attributeName}' attribute isn't supported in HTML email strict mode. JavaScript event handlers must not be used in email HTML.`,
        )
      }

      const disallowedAttr = tables.disallowedAttributes[attributeName]
      if (disallowedAttr) {
        warnings.add(`${disallowedAttr.message} See: ${disallowedAttr.url}`)
        throw new Error(`${disallowedAttr.message} See: ${disallowedAttr.url}`)
      }

      const warningAttr = tables.warningAttributes[attributeName]
      if (warningAttr) {
        warnings.add(`${warningAttr.message} See: ${warningAttr.url}`)
      }

      if (warningClients.length > 0) {
        const compat = getClientCompatibility(`html-attribute:${attributeName}`, warningClients)
        if (compat) {
          if (compat.unsupported.length > 0) {
            warnings.add(
              `The '${attributeName}' attribute is not supported in ${formatClients(compat.unsupported)}. See: ${compat.url}`,
            )
          }
          if (compat.partial.length > 0) {
            warnings.add(
              `The '${attributeName}' attribute has partial support in ${formatClients(compat.partial)}. See: ${compat.url}`,
            )
          }
        }
      }
    }

    const href = tag.attributes.get('href')
    if (href !== undefined) {
      const scheme = getUrlScheme(decodeHtmlAttributeValue(href))
      if (scheme !== undefined && DANGEROUS_URL_SCHEMES.has(scheme)) {
        throw new Error(
          `The ${tag.name} href uses the unsafe '${scheme}:' URL scheme. Use http, https, mailto, tel, or a relative URL instead.`,
        )
      }
    }

    const src = tag.attributes.get('src')
    const srcset = tag.attributes.get('srcset')
    const resourceUrls: [string, string][] = []
    for (const attributeName of RESOURCE_URL_ATTRIBUTES) {
      const value = tag.attributes.get(attributeName)
      if (value !== undefined) resourceUrls.push([attributeName, decodeHtmlAttributeValue(value)])
    }
    if (srcset !== undefined) {
      for (const url of splitSrcset(decodeHtmlAttributeValue(srcset))) {
        resourceUrls.push(['srcset', url])
      }
    }
    for (const [attributeName, url] of resourceUrls) {
      const scheme = getUrlScheme(url)
      if (scheme !== undefined && DANGEROUS_URL_SCHEMES.has(scheme)) {
        if (scheme === 'data' && (tag.name === 'img' || attributeName === 'background')) {
          warnings.add(
            'Base64 image data URLs have inconsistent support in email clients. Prefer hosted image URLs or cid: inline attachments.',
          )
        } else {
          throw new Error(
            `The ${tag.name} ${attributeName} uses the unsafe '${scheme}:' URL scheme. Use http, https, cid, or a relative URL instead.`,
          )
        }
      }
    }

    if (src !== undefined || srcset !== undefined) {
      const detectedFormats = detectImageFormats(src, srcset)
      for (const format of detectedFormats) {
        const disallowedImg = tables.disallowedImageFormats[format]
        if (disallowedImg) {
          warnings.add(`${disallowedImg.message} See: ${disallowedImg.url}`)
          throw new Error(`${disallowedImg.message} See: ${disallowedImg.url}`)
        }
        const warningImg = tables.warningImageFormats[format]
        if (warningImg) {
          warnings.add(`${warningImg.message} See: ${warningImg.url}`)
        }

        if (warningClients.length > 0) {
          const compat = getClientCompatibility(`image-format:${format}`, warningClients)
          if (compat) {
            if (compat.unsupported.length > 0) {
              warnings.add(
                `The '${format}' image format is not supported in ${formatClients(compat.unsupported)}. See: ${compat.url}`,
              )
            }
            if (compat.partial.length > 0) {
              warnings.add(
                `The '${format}' image format has partial support in ${formatClients(compat.partial)}. See: ${compat.url}`,
              )
            }
          }
        }
      }
    }

    if (tag.name === 'img' && (tag.attributes.has('srcset') || tag.attributes.has('sizes'))) {
      warnings.add(
        'The img srcset and sizes attributes have limited support in email clients. Use a single src image sized for email instead.',
      )
    }
  }
}

const validateImages = (openingTags: OpeningTag[], warnings: Set<string>): void => {
  for (const tag of openingTags) {
    if (tag.name !== 'img') {
      continue
    }

    if (!tag.attributes.has('alt')) {
      warnings.add(
        'The <img> tag is missing an alt attribute. Add alt text for meaningful images, or use alt="" for decorative images.',
      )
    }
  }
}

const headCloseStart = (html: string): number | undefined => {
  for (const token of tokenizeHtml(html)) {
    if (token.type === 'tag' && token.closing && token.name === 'head') return token.start
  }
  return undefined
}

const styleContentByStart = (html: string): Map<number, string> => {
  const contents = new Map<number, string>()
  const tokens = [...tokenizeHtml(html)]
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (token?.type !== 'tag' || token.name !== 'style' || token.closing) continue
    const element = rawTextElement(tokens, index)
    contents.set(token.start, element.text)
    index = element.closeIndex
  }
  return contents
}

const validateStylePlacement = (html: string, openingTags: OpeningTag[]): void => {
  const headOpen = openingTags.find((tag) => tag.name === 'head')
  const headCloseIndex = headCloseStart(html)

  for (const tag of openingTags) {
    if (tag.name !== 'style') {
      continue
    }

    if (
      !headOpen ||
      headCloseIndex === undefined ||
      tag.index < headOpen.index ||
      tag.index > headCloseIndex
    ) {
      throw new Error(
        'The <style> tag must be placed inside <Head> in HTML email strict mode. Move shared CSS into <Head>, or use inline style props for element-level styling.',
      )
    }
  }
}

const validateStylesheetLinks = (openingTags: OpeningTag[]): void => {
  for (const tag of openingTags) {
    if (tag.name !== 'link') {
      continue
    }

    const rel = tag.attributes.get('rel')?.toLowerCase()

    if (!rel) {
      continue
    }

    const relTokens = rel.split(/\s+/).filter(Boolean)
    if (relTokens.includes('stylesheet')) {
      throw new Error(
        'The <link rel="stylesheet"> tag isn\'t supported in HTML email strict mode. Move styles into <Head><style>...</style> instead.',
      )
    }
  }
}

const collectStyleTagContents = (html: string, openingTags: OpeningTag[]): string[] => {
  const contents: string[] = []
  const styleContents = styleContentByStart(html)

  for (const tag of openingTags) {
    if (tag.name !== 'style') continue
    const content = styleContents.get(tag.index)
    if (content !== undefined) contents.push(content)
  }

  return contents
}

const collectCssWarnings = (
  cssText: string,
  warnings: Set<string>,
  warningClients: EmailClient[],
): void => {
  const normalizedCssText = stripCssComments(cssText).toLowerCase()

  for (const [atRule, entry] of Object.entries(tables.disallowedAtRules)) {
    if (normalizedCssText.includes(atRule)) {
      throw new Error(`${entry.message} See: ${entry.url}`)
    }
  }

  for (const [atRule, entry] of Object.entries(tables.warningAtRules)) {
    if (normalizedCssText.includes(atRule)) {
      warnings.add(`${entry.message} See: ${entry.url}`)
    }
  }

  if (warningClients.length > 0) {
    for (const namespacedKey of Object.keys(clientData)) {
      if (!namespacedKey.startsWith('css-at-rule:')) continue
      const atRule = namespacedKey.slice('css-at-rule:'.length)
      if (!normalizedCssText.includes(atRule)) continue
      const compat = getClientCompatibility(namespacedKey, warningClients)
      if (compat) {
        if (compat.unsupported.length > 0) {
          warnings.add(
            `The CSS at-rule '${atRule}' is not supported in ${formatClients(compat.unsupported)}. See: ${compat.url}`,
          )
        }
        if (compat.partial.length > 0) {
          warnings.add(
            `The CSS at-rule '${atRule}' has partial support in ${formatClients(compat.partial)}. See: ${compat.url}`,
          )
        }
      }
    }
  }
}

const validateCssUrls = (property: string, value: string, warnings: Set<string>): void => {
  for (const url of cssUrls(value)) {
    const scheme = getUrlScheme(decodeCssEscapes(url).trim())
    if (scheme === undefined) {
      continue
    }

    if (DANGEROUS_CSS_URL_SCHEMES.has(scheme)) {
      throw new Error(
        `The CSS property '${property}' uses the unsafe '${scheme}:' URL scheme. Use a hosted asset URL or cid: inline attachment instead.`,
      )
    }

    if (scheme === 'data') {
      warnings.add(
        `The CSS property '${property}' uses a data URL, which has inconsistent support in email clients. Prefer hosted assets or cid: inline attachments.`,
      )
    }
  }
}

const validateCssDeclarations = (
  cssText: string,
  warnings: Set<string>,
  warningClients: EmailClient[],
  declarationBlocksOnly = false,
): void => {
  const normalizedCssText = decodeCssEscapes(stripCssComments(cssText))
  collectCssWarnings(normalizedCssText, warnings, warningClients)

  // Parse before decoding escapes: an escaped quote is a literal token character in CSS,
  // not a string delimiter that can absorb following declarations.
  const declarations = collectCssDeclarations(cssText, {
    declarationList: !declarationBlocksOnly,
    validateSplitProperties: true,
  })

  for (const declaration of declarations) {
    const property = decodeCssEscapes(declaration.property).toLowerCase()
    const decodedValue = decodeCssEscapes(declaration.value)
    const normalizedValue = normalizeCssValue(decodedValue)

    if (!property || !normalizedValue) {
      continue
    }

    validateCssUrls(property, declaration.value, warnings)

    if (property.startsWith('--')) {
      throw new Error(`CSS variables ('${property}') aren't supported in HTML email strict mode.`)
    }

    if (/\bvar\s*\(/.test(normalizedValue)) {
      throw new Error(
        `The 'var()' function isn't supported in HTML email strict mode. Use static values instead.`,
      )
    }

    if (/\bcalc\s*\(/.test(normalizedValue)) {
      warnings.add(
        "The CSS function 'calc()' may not be supported consistently across email clients, especially in Outlook (Windows).",
      )
    }

    if (/\b\d+(\.\d+)?(rem|em)\b/.test(normalizedValue)) {
      warnings.add(
        "The CSS units 'rem' and 'em' may not be supported consistently. Use 'px' for more reliable rendering across email clients.",
      )
    }

    const declarationKey = `${property}:${normalizedValue}`
    const disallowedDeclaration = tables.disallowedDeclarations[declarationKey]
    if (disallowedDeclaration) {
      throw new Error(`${disallowedDeclaration.message} See: ${disallowedDeclaration.url}`)
    }

    const disallowedProperty = tables.disallowedProperties[property]
    if (disallowedProperty) {
      throw new Error(`${disallowedProperty.message} See: ${disallowedProperty.url}`)
    }

    const warningDeclaration = tables.warningDeclarations[declarationKey]
    if (warningDeclaration) {
      warnings.add(`${warningDeclaration.message} See: ${warningDeclaration.url}`)
    }

    const warningProperty = tables.warningProperties[property]
    if (warningProperty) {
      warnings.add(`${warningProperty.message} See: ${warningProperty.url}`)
    }

    if (warningClients.length > 0) {
      const cssLookups: [string, string][] = [
        [`css-declaration:${declarationKey}`, `'${declarationKey}'`],
        [`css-property:${property}`, `'${property}'`],
      ]
      for (const [lookupKey, label] of cssLookups) {
        const compat = getClientCompatibility(lookupKey, warningClients)
        if (!compat) continue
        if (compat.unsupported.length > 0) {
          warnings.add(
            `The CSS property ${label} is not supported in ${formatClients(compat.unsupported)}. See: ${compat.url}`,
          )
        }
        if (compat.partial.length > 0) {
          warnings.add(
            `The CSS property ${label} has partial support in ${formatClients(compat.partial)}. See: ${compat.url}`,
          )
        }
      }
    }
  }
}

const validateStyleAttributes = (
  openingTags: OpeningTag[],
  warnings: Set<string>,
  warningClients: EmailClient[],
): void => {
  for (const tag of openingTags) {
    const cssText = tag.attributes.get('style')

    if (cssText && cssText.trim() !== '') {
      const decodedCssText = decodeHtmlAttributeValue(cssText)
      // The preview container is never displayed, so client-support warnings there cannot
      // matter; its CSS is still validated, so strict-mode errors (unsafe URLs, var()) throw.
      const target =
        tag.attributes.get('data-hono-email-preview') === 'true' ? new Set<string>() : warnings
      validateCssDeclarations(decodedCssText, target, warningClients)
    }
  }
}

const validateStyleTags = (
  html: string,
  openingTags: OpeningTag[],
  warnings: Set<string>,
  warningClients: EmailClient[],
): void => {
  const styleContents = styleContentByStart(html)

  for (const tag of openingTags) {
    if (tag.name !== 'style') {
      continue
    }

    const id = tag.attributes.get('id')
    const isHonoEmailHead = tag.attributes.get('data-hono-email-head') === 'true'

    if (id !== 'hono-css' && !isHonoEmailHead) {
      const tagContent = styleContents.get(tag.index) ?? ''

      const hasAllowedProperty =
        /font-family\s*:/i.test(tagContent) || /supported-color-schemes\s*:/i.test(tagContent)
      if (hasAllowedProperty) {
        continue
      }

      warnings.add(
        'Raw <style> tags are not automatically inlined and will remain in the document head. This may cause styling issues in some email clients. Use inline style props, hono/css, or <Tailwind> for automatically inlined styles.',
      )
    }
  }

  for (const cssText of collectStyleTagContents(html, openingTags)) {
    if (cssText.trim() === '') {
      continue
    }

    validateCssDeclarations(cssText, warnings, warningClients, true)
  }
}

const validateHtmlFragment = (
  html: string,
  warnings: Set<string>,
  options?: { enforceStylePlacement?: boolean; warningClients?: EmailClient[] },
): void => {
  const openingTags = collectOpeningTags(html)
  const warningClients = options?.warningClients ?? []

  validateTags(openingTags, warnings, warningClients)
  if (options?.enforceStylePlacement ?? true) {
    validateStylePlacement(html, openingTags)
  }
  validateStylesheetLinks(openingTags)
  validateAnchors(openingTags)
  validateUnsafeAttributes(openingTags, warnings, warningClients)
  validateImages(openingTags, warnings)
  validateStyleAttributes(openingTags, warnings, warningClients)
  validateStyleTags(html, openingTags, warnings, warningClients)
}

export const validateHtml = (html: string, warningClients: EmailClient[] = []): string[] => {
  const warnings = new Set<string>()
  const conditionalCommentPayloads = extractConditionalCommentPayloads(html)
  const htmlWithoutComments = stripHtmlComments(html)

  validateHtmlFragment(htmlWithoutComments, warnings, { warningClients })
  for (const payload of conditionalCommentPayloads) {
    validateHtmlFragment(payload, warnings, { enforceStylePlacement: false, warningClients })
  }

  return Array.from(warnings)
}

const UTF8_ENCODER = new TextEncoder()

export const GMAIL_HTML_SIZE_LIMIT_BYTES: number = 102 * 1024
export const GMAIL_STYLE_SIZE_LIMIT_BYTES: number = 16 * 1024

const formatKilobytes = (bytes: number): string => `${(bytes / 1024).toFixed(1)} KB`

export const validateHtmlSize = (html: string): string[] => {
  const warnings: string[] = []
  const htmlBytes = UTF8_ENCODER.encode(html).byteLength
  if (htmlBytes > GMAIL_HTML_SIZE_LIMIT_BYTES) {
    warnings.push(
      `Email HTML size is ${formatKilobytes(htmlBytes)} (${htmlBytes} bytes), exceeding Gmail's ${GMAIL_HTML_SIZE_LIMIT_BYTES / 1024}KB (${GMAIL_HTML_SIZE_LIMIT_BYTES} bytes) clipping limit. Gmail will clip the message body.`,
    )
  }

  let styleBytes = 0
  for (const cssText of styleContentByStart(html).values()) {
    styleBytes += UTF8_ENCODER.encode(cssText).byteLength
  }
  if (styleBytes > GMAIL_STYLE_SIZE_LIMIT_BYTES) {
    warnings.push(
      `Total <style> block size is ${formatKilobytes(styleBytes)} (${styleBytes} bytes), exceeding Gmail's ${GMAIL_STYLE_SIZE_LIMIT_BYTES / 1024}KB (${GMAIL_STYLE_SIZE_LIMIT_BYTES} bytes) limit. Gmail will strip all <style> blocks.`,
    )
  }

  return warnings
}
