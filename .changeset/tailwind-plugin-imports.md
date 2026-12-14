---
'@hono-email/tailwind-plugin': patch
---

The plugin now injects the Tailwind artifact when `Tailwind` is imported alongside a default import (`import Email, { Tailwind } from 'hono-email'`) or through a namespace import used as `<Email.Tailwind>`.
