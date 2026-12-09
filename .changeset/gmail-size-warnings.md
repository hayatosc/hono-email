---
'hono-email': minor
---

Warn in strict mode when rendered HTML exceeds Gmail's 102 KiB (`104,448` bytes) clipping limit or when total `<style>` block CSS exceeds Gmail's 16 KiB (`16,384` bytes) limit, and export `validateHtmlSize`, `GMAIL_HTML_SIZE_LIMIT_BYTES`, and `GMAIL_STYLE_SIZE_LIMIT_BYTES`.
