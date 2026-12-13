import { describe, expect, test } from 'bun:test'

import { EMAIL_CLIENT_LIST } from './caniemail'
import { clientData, tables } from './caniemail-data'

// The generated tables feed user-facing warnings, so a bad regeneration should fail here.
describe('generated caniemail data', () => {
  test('every disallowed tag links to a caniemail feature page', () => {
    for (const [tag, entry] of Object.entries(tables.disallowedTags)) {
      expect(entry.url, tag).toStartWith('https://www.caniemail.com/features/')
      expect(entry.message, tag).toContain(`<${tag}>`)
    }
  })

  test('every client entry has a feature URL and only y, n or a statuses', () => {
    for (const [key, entry] of Object.entries(clientData)) {
      expect(entry.url, key).toStartWith('https://www.caniemail.com/features/')
      for (const client of EMAIL_CLIENT_LIST) {
        const status = entry[client]
        if (status !== undefined) expect(['y', 'n', 'a'], `${key} ${client}`).toContain(status)
      }
    }
  })
})
