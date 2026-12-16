---
'hono-email': patch
---

Strict validation reads the first of repeated attributes, as browsers do. `<a href="javascript:…" href="https://…">` passed the unsafe URL check because the last value was checked.
