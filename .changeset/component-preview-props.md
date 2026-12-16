---
'@hono-email/cli': patch
---

A component's own `previewProps` property (as used by named-export templates) is now read as the props schema when the module has no `previewProps` export, so its defaults and required fields apply in the preview, `check` and `export`.
