---
'hono-email': patch
---

Split an attachment filename that does not fit on a 998-octet line into RFC 2231 continuations (`filename*0*`, `name*0*`, and the following sections). A 120-character Japanese filename or a 1,000-character ASCII filename used to throw `Header Content-Type cannot be folded below 998 octets`, so the message was not sent.
