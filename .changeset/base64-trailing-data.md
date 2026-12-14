---
'hono-email': patch
---

Base64 attachment content with data after the `=` padding (for example two encodings joined together) or a dangling final character now throws `EmailValidationError` instead of being silently truncated. Unpadded base64 is still accepted.
