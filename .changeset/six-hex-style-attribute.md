---
'hono-email': patch
---

Expand three-digit hex colors only inside attributes named `style`. Text such as `style='color:#abc'` inside `alt`, or a `data-style` attribute, is no longer rewritten.
