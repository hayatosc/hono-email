---
'hono-email': patch
---

Do not fall back after a one-shot attachment stream has been read. The stream is closed, so the next adapter would send an empty file. Abort still stops the chain without marking the receipt permanent.
