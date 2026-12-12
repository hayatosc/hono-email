---
'hono-email': patch
---

Bun SMTP connector: write the rest of a partially written chunk from Bun's `drain` callback. Large messages were truncated because `Bun.connect` sockets do not buffer.
