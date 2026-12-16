---
'hono-email': patch
---

Raw MIME messages with inline images now declare `type="multipart/alternative"` on their `multipart/related` part, as RFC 2387 requires.
