---
'hono-email': patch
---

`Card` writes a width it cannot express as an HTML attribute (such as `30rem`) as a CSS width instead of `width="30rem"`, which clients read as 30px. Pixel widths are written as a plain number (`width="600"`).
