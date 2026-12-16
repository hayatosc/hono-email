---
'hono-email': patch
---

`withDeliveryRules` now matches suppression entries and `allowList` rules written with a Unicode domain or as `Name <address>`, so opted-out recipients are no longer sent mail.
