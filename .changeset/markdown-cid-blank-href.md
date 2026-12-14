---
'hono-email': patch
---

Sanitized Markdown keeps `cid:` images (inline attachments), and a link whose `href` is only whitespace is unwrapped instead of making strict `render()` throw.
