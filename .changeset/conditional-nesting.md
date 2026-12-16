---
'hono-email': patch
---

`<Conditional>` no longer leaks Outlook-only content to other clients when its children emit their own conditional comments, as `LinkButton` does. Nested conditionals inside a branch are flattened to match the branch's condition.
