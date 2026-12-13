---
'hono-email': patch
---

The Cloudflare REST connector treats a 2xx response whose body cannot be read as a permanent failure, so FallbackAdapter does not send the message a second time.
