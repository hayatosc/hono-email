---
'@hono-email/cli': patch
---

`startPreviewServer` now closes its Vite server when it fails to start, for example when the port is in use, so watchers no longer keep the process alive.
