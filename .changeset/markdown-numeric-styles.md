---
'hono-email': patch
---

Numbers in `markdownCustomStyles` and `markdownContainerStyles` now get `px` the way element `style` props do (`padding: 8` becomes `8px`; `lineHeight`, `fontWeight` and other unitless properties stay bare). Before, they were written without a unit, which email clients ignore.
