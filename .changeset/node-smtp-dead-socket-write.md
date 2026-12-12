---
'hono-email': patch
---

Node SMTP connector: settle each write through the socket write callback, so writing to a pooled connection the server already closed rejects instead of hanging `send()` and `close()`.
