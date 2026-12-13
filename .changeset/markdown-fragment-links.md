---
'hono-email': patch
---

Sanitized Markdown keeps `href="#"` as is, and links to anchors whose id already starts with `user-content-` now reach the sanitized id.
