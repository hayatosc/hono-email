---
'hono-email': patch
---

The SMTP pool now notices a server-closed idle connection on every connector, including Deno's, whose sockets have no `closed` promise. A pooled session keeps one read pending between messages, and any unprompted input (421, then EOF) retires the connection before the next send.
