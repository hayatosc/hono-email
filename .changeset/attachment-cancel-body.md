---
'hono-email': patch
---

When fetching an attachment URL fails (error status, or a body over `maxAttachmentSize`), the response body is now cancelled instead of being left open.
