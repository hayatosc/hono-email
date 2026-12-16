---
'hono-email': patch
---

Make plain-text whitespace cleanup linear, so a long whitespace run (for example in an untrusted Markdown code block) no longer makes `render()` take seconds.
