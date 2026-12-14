---
'hono-email': patch
---

The Cloudflare adapter now sends bare addresses for string addresses such as `'Shop <shop@example.com>'`, keeping the display name for `from` and `replyTo` where the API accepts one, and `RESTConnector` ignores a trailing `/` in `apiBaseUrl`.
