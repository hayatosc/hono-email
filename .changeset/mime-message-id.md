---
'hono-email': patch
---

An explicit `messageId` is now checked when a raw MIME message is built. A bare `id@domain` gets its angle brackets added; any other value that is not an RFC 5322 msg-id throws `EmailValidationError` instead of producing a `Message-ID` header that receiving servers may reject.
