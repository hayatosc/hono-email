---
'hono-email': patch
---

Classify invalid fetch URLs, timeouts, and invalid header values with shared helpers in `adapter/utils.ts`. Attachment fetches, `SesAdapter`, SMTP, and the other HTTP adapters use those helpers, so the same foreign errors stay validation or timeout failures.
