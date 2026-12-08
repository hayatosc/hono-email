---
'hono-email': patch
---

Cancel an SMTP connect that has not joined the pool when the transport is closed. `close()` previously left that socket open and waited for a greeting that never arrives.
