---
'@hono-email/cli': patch
---

The preview server, when bound to a loopback address (the default), now refuses requests whose `Host` is not `localhost`, a `*.localhost` name or an IP literal on every route, not only those Vite serves. This blocks DNS-rebinding access to `/api` and `/static`. Binding `--host` to another address keeps accepting any host name.
