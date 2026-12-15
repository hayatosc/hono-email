---
'hono-email': patch
---

`widows` leaves a text block alone when its last two words are already joined by a non-breaking space (`&nbsp;`, `&#160;` or U+00A0), instead of joining a third word as well.
