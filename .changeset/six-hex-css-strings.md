---
'hono-email': patch
---

Short hex color expansion skips CSS string literals, so text such as `content: "Order #123"` is no longer rewritten to `"Order #112233"`.
