---
'hono-email': patch
---

The SMTP pool no longer reuses a connection the server has closed (for example after an idle timeout); the next send opens a new connection instead of failing.
