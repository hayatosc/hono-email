---
'hono-email': patch
---

A SES response without a `MessageId` is now a permanent failure, like an unconfirmed 2xx from the HTTP adapters, so `FallbackAdapter` does not send a message SES may already have accepted.
