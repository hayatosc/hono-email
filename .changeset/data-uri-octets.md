---
'hono-email': patch
---

Data URI attachments accept percent-escapes that are not UTF-8 (such as `%FF`), as RFC 2397 allows.
