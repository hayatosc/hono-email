---
'hono-email': minor
---

Every built-in adapter now turns `EmailMessage.unsubscribe` into `List-Unsubscribe` and `List-Unsubscribe-Post` headers, so calling `adapter.send()` directly no longer drops them. A header of the same name in `headers` still takes precedence.
