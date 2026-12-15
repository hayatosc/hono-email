---
'@hono-email/cli': patch
---

Template discovery skips `*.test.*`, `*.spec.*` and `*.stories.*` files, so tests and stories kept next to email templates no longer appear in the preview list or make `check` and `export` fail with "No exported component function found".
