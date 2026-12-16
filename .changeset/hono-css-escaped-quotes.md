---
'hono-email': patch
---

hono/css styles injected at runtime (for example from async components inside `<Tailwind>`) keep every declaration when the CSS contains quotes, such as `font-family: "Helvetica Neue"`.
