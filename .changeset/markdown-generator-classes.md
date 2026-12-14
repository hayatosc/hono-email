---
'hono-email': patch
---

`<Markdown>` inside `<Tailwind>` no longer fails on fenced code with a language, footnotes, or task lists. The marker classes remark adds to those elements (`language-*`, `footnotes`, `sr-only`, `contains-task-list`, `task-list-item`, `data-footnote-backref`) have no CSS in email and are now removed from the output.
