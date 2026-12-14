---
'hono-email': minor
---

A send request that times out is no longer resent. The Resend, SendGrid, Postmark and Mailgun adapters and Cloudflare's `RESTConnector` stop retrying once a request reaches `timeout`, and report it as `category: 'timeout'` with `permanent: true`, so `FallbackAdapter` does not send it to the next adapter either. The SES adapter does the same for an SDK request timeout. 429, 5xx and connection failures without a timeout are still retried.
