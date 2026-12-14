---
'hono-email': patch
---

Merging class styles into an existing `style` attribute no longer breaks values that contain semicolons, such as `url('data:image/png;base64,…')` or quoted strings.
