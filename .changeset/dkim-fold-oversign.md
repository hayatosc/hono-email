---
'hono-email': patch
---

DKIM signatures are folded so the `DKIM-Signature` header stays under the 998-octet line limit with large keys, and oversigning (listing a header such as `From` twice in `headerFieldNames`) now keeps the extra entry in `h=`, as RFC 6376 intends.
