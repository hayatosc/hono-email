---
'hono-email': patch
---

When a STARTTLS handshake times out but finishes later, the upgraded TLS socket is now closed instead of left open.
