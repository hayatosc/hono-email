---
'hono-email': patch
---

The Node SMTP connector no longer crashes the process with an uncaught EPIPE when it writes after the server half-closes the connection; the write rejects instead.
