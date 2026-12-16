---
'hono-email': patch
---

`unsubscribe.url` and `unsubscribe.email` with non-ASCII characters are written to `List-Unsubscribe` in their ASCII URL form (punycode host, percent-encoded path and query) instead of making the whole header an RFC 2047 encoded-word, which mail clients cannot read as a URL. ASCII values are unchanged.
