---
'hono-email': patch
---

`sendEmail` now rejects an invalid recipient address before calling the adapter, instead of throwing after the message may already have been delivered. `extractMessageRecipients` keeps an unparseable address as written instead of throwing.
