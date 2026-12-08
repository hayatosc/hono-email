---
'hono-email': patch
---

Stop IDNA conversion from percent-decoding a domain. `user@日本.jp%2eevil.com` was rewritten to `user@xn--wgv71a.jp.evil.com`, and `%2c` inserted a comma into the `To` header.
