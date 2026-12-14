---
'@hono-email/tailwind-plugin': patch
---

The plugin now recompiles Tailwind artifacts only when a changed file is one Tailwind scanned, a config input, or a new source file in a scanned directory. Changes to logs, lockfiles, images and similar files no longer trigger full recompiles and preview reloads.
