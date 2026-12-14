---
'hono-email': patch
---

The SendGrid adapter drops repeated recipients across `to`, `cc` and `bcc` (compared case-insensitively) and leaves out an empty `text/plain` part. SendGrid rejects both with a 400.
