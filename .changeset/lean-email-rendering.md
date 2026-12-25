---
'hono-email': major
'@hono-email/tailwind-plugin': major
'@hono-email/cli': major
---

Replace `css-tree` and `htmlrewriter` with email-specific CSS parsing and HTML rewriting. Markdown loads on demand and retains GFM and default sanitization. Deployments no longer need the `htmlrewriter` WebAssembly asset.

Upgrade the core, Tailwind plugin and CLI together and rebuild generated CSS artifacts. When classes conflict, stylesheet order now determines the winner rather than the order of the HTML class attribute. Strict validation also rejects previously missed escaped declarations and encoded URLs. Review templates that relied on class order or passed these values through validation.
