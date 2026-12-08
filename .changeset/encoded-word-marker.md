---
'hono-email': patch
---

Do not apply the 76 octet encoded-word limit to a subject that only contains the `=?UTF-8?B?` marker. `=?UTF-8?B?` followed by 80 `a` characters was rejected even though the line fits in 998 octets.
