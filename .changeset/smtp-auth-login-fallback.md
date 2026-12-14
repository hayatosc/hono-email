---
'hono-email': patch
---

When SMTP `auth` has no `type`, hono-email now uses AUTH LOGIN if the server offers LOGIN but not PLAIN (for example Microsoft 365). `parseSmtpUrl` no longer sets `type: 'plain'`, so URL credentials get the same choice.
