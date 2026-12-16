---
'hono-email': patch
---

An ASCII header value that contains an RFC 2047 encoded-word, such as a subject with a literal `=?UTF-8?B?...?=`, is now encoded so the recipient sees it unchanged instead of the decoded text.
