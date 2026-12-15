---
'hono-email': patch
---

`createTranslator` falls back one subtag at a time (`zh-Hant-TW` → `zh-Hant` → `zh`) and accepts `_` separators such as `pt_BR`.
