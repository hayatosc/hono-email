---
'hono-email': patch
---

Strict mode no longer validates CSS on the hidden `<Preview>` container. It is never displayed, so its hiding styles (such as `opacity: 0`) no longer produce warnings.
