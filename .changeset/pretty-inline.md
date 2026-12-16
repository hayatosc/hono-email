---
'hono-email': patch
---

`pretty: true` no longer inserts line breaks between adjacent inline elements (such as `</strong><span>`), which rendered as extra spaces in the email.
