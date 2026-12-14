---
'hono-email': patch
---

Plain text output keeps the whitespace and line breaks inside `<pre>`, ends the block after `</pre>`, and no longer starts lines with spaces taken from source indentation (for example with `pretty: true`).
