---
'hono-email': patch
---

Treat an HTTP 2xx that does not prove the provider rejected the message as a permanent failure. The payload may already be queued, so `FallbackAdapter` must not submit it to the next adapter. A 2xx body that is the provider's error document, and an explicit 408, 429, or 5xx response, still fall back.
