---
'hono-email': patch
---

`<Conditional mso>` no longer leaks its content to every client when the children contain an HTML comment. A plain comment ended the `[if mso]` comment early; it is now dropped, and another conditional such as `[if gte mso 9]` is emitted next to the branch as `[if (mso)&(gte mso 9)]`.
