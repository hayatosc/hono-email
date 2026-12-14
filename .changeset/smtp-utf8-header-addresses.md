---
'hono-email': patch
---

The SMTP client now sends `MAIL FROM` with `SMTPUTF8` when a header address (for example an internationalized `To`) needs it and the server offers the extension, not only when the envelope does.
