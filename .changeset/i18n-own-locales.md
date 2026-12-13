---
'hono-email': patch
---

`createTranslator` no longer returns `Object.prototype` members for locales such as `constructor`; it falls back to the default locale.
