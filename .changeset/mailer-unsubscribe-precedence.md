---
'hono-email': patch
---

A per-send `unsubscribe` on a Mailer now replaces default `List-Unsubscribe` headers instead of being overridden by them, so the generated One-Click `List-Unsubscribe-Post` header is never paired with a mailto-only `List-Unsubscribe`.
