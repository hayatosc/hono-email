---
'hono-email': patch
---

`Flex` and `Grid` gap cells are sized in CSS as well. They only had an HTML `width`/`height` attribute, which reads a leading number, so `gap="1.5rem"` produced a 1px gap. The attribute is now a plain number for px values (`width="12"`), kept for percentages, and omitted for other units.
