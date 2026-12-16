---
'@hono-email/cli': patch
---

Template discovery now warns when two files map to the same template name (such as `foo-bar.tsx` and `FooBar.tsx`), and `export` fails instead of silently overwriting when two templates would write the same output file.
