---
'hono-email': patch
---

Plain text generation stays linear and keeps private-use characters (U+E000/U+E001) when they appear in the email content; previously they could make it quadratic and uppercase non-heading text.
