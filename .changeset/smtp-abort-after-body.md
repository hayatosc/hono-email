---
'hono-email': patch
---

An SMTP send aborted after the message body was written now returns `permanent: true`, since the server may already have accepted the message.
