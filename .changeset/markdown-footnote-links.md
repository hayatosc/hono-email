---
'hono-email': patch
---

Fix sanitized Markdown footnote links: ids were prefixed twice while links pointed at a single prefix. In-document `#fragment` links now follow the sanitizer's `user-content-` prefix.
