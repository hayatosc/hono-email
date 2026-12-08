---
'hono-email': patch
---

Keep every `RCPT TO` 250 address on a `reject-all` failure receipt. The transaction is still reset and no message is sent, and `successful` stays false.
