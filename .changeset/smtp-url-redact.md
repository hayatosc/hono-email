---
'hono-email': patch
---

An invalid SMTP connection URL now throws an `EmailValidationError` that does not contain the URL, so the password no longer appears in logged errors.
