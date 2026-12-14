---
'hono-email': patch
---

The HTTP adapters' `timeout` now also covers reading the response body, so a provider that sends headers and then stalls no longer hangs the send. Such a timeout after a 2xx is reported as `category: 'timeout'`, `permanent: true`.
