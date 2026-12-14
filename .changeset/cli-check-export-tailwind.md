---
'@hono-email/cli': patch
---

`hono-email check` and `hono-email export` now load the email Tailwind plugin the same way `preview` does in `auto` mode, so templates using `<Tailwind>` render instead of failing. A project without `@hono-email/tailwind-plugin` installed works as before.
