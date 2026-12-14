---
'hono-email': patch
---

The Deno SMTP connector's `close()` no longer throws `BadResource` for a connection the server has already closed.
