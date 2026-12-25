export type AttributePair = {
  start: number
  end: number
  name: string
  value: string | undefined
  valueStart: number | undefined
}

const ATTRIBUTE_NAME_END_PATTERN = /[\t\n\f\r =/>]/
const WHITESPACE_PATTERN = /[\t\n\f\r ]/
const UNQUOTED_VALUE_END_PATTERN = /[\t\n\f\r >]/

export const parseAttributePairs = (attributes: string): AttributePair[] => {
  const pairs: AttributePair[] = []
  let index = 0
  const length = attributes.length

  while (index < length) {
    const start = index
    while (index < length && WHITESPACE_PATTERN.test(attributes[index] ?? '')) {
      index += 1
    }
    if (index >= length) {
      break
    }

    const nameStart = index
    while (index < length && !ATTRIBUTE_NAME_END_PATTERN.test(attributes[index] ?? '')) {
      index += 1
    }
    const nameEnd = index
    const name = attributes.slice(nameStart, nameEnd).toLowerCase()
    if (name === '') {
      index += 1
      continue
    }

    while (index < length && WHITESPACE_PATTERN.test(attributes[index] ?? '')) {
      index += 1
    }

    let value: string | undefined
    let valueStart: number | undefined
    if (attributes[index] === '=') {
      index += 1
      while (index < length && WHITESPACE_PATTERN.test(attributes[index] ?? '')) {
        index += 1
      }

      const quote = attributes[index]
      if (quote === '"' || quote === "'") {
        index += 1
        valueStart = index
        while (index < length && attributes[index] !== quote) {
          index += 1
        }
        value = attributes.slice(valueStart, index)
        if (attributes[index] === quote) {
          index += 1
        }
      } else {
        valueStart = index
        while (index < length && !UNQUOTED_VALUE_END_PATTERN.test(attributes[index] ?? '')) {
          index += 1
        }
        value = attributes.slice(valueStart, index)
      }
    }

    if (value === undefined) index = nameEnd
    pairs.push({ name, value, valueStart, start, end: index })
  }

  return pairs
}

export const readAttribute = (attributes: string, name: string): string | undefined => {
  const target = name.toLowerCase()

  for (const pair of parseAttributePairs(attributes)) {
    if (pair.name === target) {
      return pair.value
    }
  }

  return undefined
}

export const hasAttribute = (attributes: string, name: string): boolean => {
  const target = name.toLowerCase()

  for (const pair of parseAttributePairs(attributes)) {
    if (pair.name === target) {
      return true
    }
  }

  return false
}
