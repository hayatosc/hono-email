---
'hono-email': patch
---

Building a MIME message now rejects an invalid `date` instead of writing `Date: Invalid Date`, and rejects a custom `Content-Transfer-Encoding` header, which would otherwise apply to the multipart root (RFC 2045 §6.4).
