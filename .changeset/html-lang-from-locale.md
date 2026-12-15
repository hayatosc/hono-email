---
'hono-email': patch
---

`<Html>` without a `lang` prop now uses the render locale (`render(..., { locale })` or `LocaleProvider`) instead of always writing `lang="en"`. An explicit `lang` still wins, and the default stays `en` when no locale is set.
