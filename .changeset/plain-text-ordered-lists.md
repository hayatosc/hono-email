---
'hono-email': patch
---

Plain text now numbers the items of an ordered list (`1.`, `2.`, starting from the list's `start` attribute) instead of writing `text.listBullet` before them, so numbered steps keep their numbers. Unordered lists and `<ol reversed>` still use the bullet.
