---
'hono-email': patch
---

When the per-send `signal` aborts an HTTP or SES request that is already in flight, the receipt is now `permanent: true`, like a timeout, because the provider may already have received it. An abort before the request starts, or during a retry backoff, stays `permanent: false`.
