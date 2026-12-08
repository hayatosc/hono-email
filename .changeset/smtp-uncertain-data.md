---
'hono-email': patch
---

Treat a missing SMTP reply after the DATA payload as a permanent failure. The message may already be queued, so `FallbackAdapter` must not submit it to the next adapter. A timeout before DATA, and an explicit 4xx DATA reply, still fall back.
