---
'hono-email': patch
---

Parse telemetry recipients with `addressToPath`, so display names and IDNA domains match the envelope (`Ada Lovelace <ada@日本.jp>` becomes `ada@xn--wgv71a.jp`). An address that `addressToPath` rejects throws `EmailValidationError`.
