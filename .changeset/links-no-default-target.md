---
'hono-email': minor
---

`Link` and `LinkButton` no longer add `target="_blank"` by default. Email clients ignore or override `target` (caniemail lists it as unsupported), and the default made every email that used these components fail `onWarning: 'error'`. Pass `target` explicitly if you need it.
