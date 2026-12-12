---
'hono-email': patch
---

Redact AUTH credentials from `SmtpCommandError.command`, so failed receipts no longer carry the base64 AUTH PLAIN/LOGIN payload.
