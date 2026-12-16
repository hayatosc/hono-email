---
'@hono-email/cli': patch
---

The preview API now answers `415` to a `POST` that is not `application/json` and `413` to a body over 1 MiB, so a cross-site form or simple request can no longer trigger template renders.
