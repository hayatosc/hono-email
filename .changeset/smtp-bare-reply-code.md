---
'hono-email': patch
---

Accept SMTP reply lines that carry only a reply code (for example `250`), as RFC 5321 allows, instead of reporting a delivered message as an uncertain failure.
