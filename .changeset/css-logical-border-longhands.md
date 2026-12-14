---
'hono-email': patch
---

CSS inlining now expands logical border longhands such as `border-inline-width` and `border-block-start-color` (emitted by Tailwind v4 for `border-x`, `border-s` and similar), and splits two-value axis shorthands like `padding-block: 4px 8px` into their start and end sides.
