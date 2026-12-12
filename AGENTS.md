# AGENTS.md

`hono-email` renders HTML email and its plain text from `hono/jsx`, and sends it through transport adapters. Packages: `packages/core` (`hono-email`), `packages/tailwind-plugin`, `packages/cli`.

## Commands

- `bun run test`, never bare `bun test`: that also runs stale `_build/actrun/` copies and `runtime-tests/`.
- `bun run lint` builds the packages first, then runs Oxlint and `tools/lint/*.mjs`. `mise run ci` replays CI locally.

## Use these instead of writing your own

Lint names each rule only after the code exists.

- HTML tags and attributes: `tokenizeHtml` (`packages/core/src/html-tokenizer.ts`) and `readAttribute` / `hasAttribute` (`html-attribute.ts`). Rule: `hono-email/no-html-tag-scan`.
- Errors from fetch, SDKs and sockets: classify them in `packages/core/src/adapter/utils.ts`. Throw `EmailValidationError` for errors this package creates. Rule: `hono-email/no-error-message-match`.
- Recipient addresses in `packages/core/src`: `addressToPath`. Rule: `hono-email/no-private-address-parser`.

## Delivery semantics

When delivery cannot be confirmed (a 2xx without a provider id, or no final SMTP reply after DATA), the receipt is `permanent` and `FallbackAdapter` does not resend: a duplicate email is worse than a failed send. `tools/formal/*/README.md` and the Quint models are the spec, and `*.quint.test.ts` checks the code against them.
