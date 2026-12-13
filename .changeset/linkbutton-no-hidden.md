---
'hono-email': patch
---

Drop the `hidden` attribute from `LinkButton`'s Outlook spacer elements. Only Outlook desktop reads that markup, and it ignores `hidden`, so the output in every client is unchanged and the strict-mode warning is gone.
