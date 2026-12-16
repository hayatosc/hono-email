---
'hono-email': patch
---

CSS inlining now resolves `var()` against custom properties set in the same rule before falling back to theme or `@property` initial values, so Tailwind v4 `shadow-*` and `ring-*` utilities keep their shadows.
