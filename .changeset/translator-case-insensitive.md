---
'hono-email': patch
---

`createTranslator` matches locales case-insensitively, so `pt-br` or `PT-BR` finds a `pt-BR` catalog instead of falling back to the default locale. An exact key still wins.
