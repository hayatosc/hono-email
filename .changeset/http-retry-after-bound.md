---
'hono-email': patch
---

Stop retrying HTTP requests when the server's `Retry-After` is longer than `retry.maxInterval`; the response is returned instead of blocking `send()` for the full delay.
