---
'hono-email': patch
---

An SMTP send that the server accepted is no longer reported as failed when closing a retired pool connection (`pool.maxMessages`) fails afterwards, so FallbackAdapter does not resend it.
