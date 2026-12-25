# hono-email

## 1.0.0

### Major Changes

- [#222](https://github.com/hayatosc/hono-email/pull/222) [`081376e`](https://github.com/hayatosc/hono-email/commit/081376ec6e0c0e131d71da421b06fac62ac56476) Thanks [@hayatosc](https://github.com/hayatosc)! - Replace `css-tree` and `htmlrewriter` with email-specific CSS parsing and HTML rewriting. Markdown loads on demand and retains GFM and default sanitization. Deployments no longer need the `htmlrewriter` WebAssembly asset.

  Upgrade the core, Tailwind plugin and CLI together and rebuild generated CSS artifacts. When classes conflict, stylesheet order now determines the winner rather than the order of the HTML class attribute. Strict validation also rejects previously missed escaped declarations and encoded URLs. Review templates that relied on class order or passed these values through validation.

### Minor Changes

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`c4848c0`](https://github.com/hayatosc/hono-email/commit/c4848c09a75de2bcdbc77c52d617e45f93ebde9d) Thanks [@hayatosc](https://github.com/hayatosc)! - Every built-in adapter now turns `EmailMessage.unsubscribe` into `List-Unsubscribe` and `List-Unsubscribe-Post` headers, so calling `adapter.send()` directly no longer drops them. A header of the same name in `headers` still takes precedence.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`ca18ad6`](https://github.com/hayatosc/hono-email/commit/ca18ad6a85eebba1cad951ff43ed08083006a66a) Thanks [@hayatosc](https://github.com/hayatosc)! - `Link` and `LinkButton` no longer add `target="_blank"` by default. Email clients ignore or override `target` (caniemail lists it as unsupported), and the default made every email that used these components fail `onWarning: 'error'`. Pass `target` explicitly if you need it.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`6b8b439`](https://github.com/hayatosc/hono-email/commit/6b8b4391eadc884be21bbfee9ef321f2d6881cc0) Thanks [@hayatosc](https://github.com/hayatosc)! - A send request that times out is no longer resent. The Resend, SendGrid, Postmark and Mailgun adapters and Cloudflare's `RESTConnector` stop retrying once a request reaches `timeout`, and report it as `category: 'timeout'` with `permanent: true`, so `FallbackAdapter` does not send it to the next adapter either. The SES adapter does the same for an SDK request timeout. 429, 5xx and connection failures without a timeout are still retried.

### Patch Changes

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`499e7d0`](https://github.com/hayatosc/hono-email/commit/499e7d0076d29055ecf370d5c5fd86c5f833e2ea) Thanks [@hayatosc](https://github.com/hayatosc)! - When fetching an attachment URL fails (error status, or a body over `maxAttachmentSize`), the response body is now cancelled instead of being left open.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`169e284`](https://github.com/hayatosc/hono-email/commit/169e284442cfd095433b9500c1eb3a555ca1b528) Thanks [@hayatosc](https://github.com/hayatosc)! - Base64 attachment content with data after the `=` padding (for example two encodings joined together) or a dangling final character now throws `EmailValidationError` instead of being silently truncated. Unpadded base64 is still accepted.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`2cc36ef`](https://github.com/hayatosc/hono-email/commit/2cc36ef48b3890babf0dce6f958a47bf2f385630) Thanks [@hayatosc](https://github.com/hayatosc)! - Bun SMTP connector: write the rest of a partially written chunk from Bun's `drain` callback. Large messages were truncated because `Bun.connect` sockets do not buffer.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`51e63c0`](https://github.com/hayatosc/hono-email/commit/51e63c0c629532b365c09afbddd9864879d82836) Thanks [@hayatosc](https://github.com/hayatosc)! - `Card` writes a width it cannot express as an HTML attribute (such as `30rem`) as a CSS width instead of `width="30rem"`, which clients read as 30px. Pixel widths are written as a plain number (`width="600"`).

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`26f2d16`](https://github.com/hayatosc/hono-email/commit/26f2d160d9fd7afe158e27f173915796d5e1a9af) Thanks [@hayatosc](https://github.com/hayatosc)! - The Cloudflare adapter now sends bare addresses for string addresses such as `'Shop <shop@example.com>'`, keeping the display name for `from` and `replyTo` where the API accepts one, and `RESTConnector` ignores a trailing `/` in `apiBaseUrl`.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`2c2b832`](https://github.com/hayatosc/hono-email/commit/2c2b8322c6bc8c9d3464faeec1a983b018ff66b9) Thanks [@hayatosc](https://github.com/hayatosc)! - The Cloudflare REST connector treats a 2xx response whose body cannot be read as a permanent failure, so FallbackAdapter does not send the message a second time.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`f3bc775`](https://github.com/hayatosc/hono-email/commit/f3bc775d17e4e2fac5ad112e2cee00c0b3fdfc9e) Thanks [@hayatosc](https://github.com/hayatosc)! - Components such as `Text`, `Heading`, `Hr`, and `LinkButton` keep a string `style` prop instead of dropping it, and read margins and padding from it.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`ab24843`](https://github.com/hayatosc/hono-email/commit/ab24843f425d79a0a1e002c15fdf404b0d1f87c0) Thanks [@hayatosc](https://github.com/hayatosc)! - `<Conditional mso>` no longer leaks its content to every client when the children contain an HTML comment. A plain comment ended the `[if mso]` comment early; it is now dropped, and another conditional such as `[if gte mso 9]` is emitted next to the branch as `[if (mso)&(gte mso 9)]`.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`04e1d3a`](https://github.com/hayatosc/hono-email/commit/04e1d3a6098fe9b6dafa5b63503cbdab271f362b) Thanks [@hayatosc](https://github.com/hayatosc)! - `<Conditional>` no longer leaks Outlook-only content to other clients when its children emit their own conditional comments, as `LinkButton` does. Nested conditionals inside a branch are flattened to match the branch's condition.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`9c312ed`](https://github.com/hayatosc/hono-email/commit/9c312ed928133240709f223a4c8990dd5adb8f78) Thanks [@hayatosc](https://github.com/hayatosc)! - CSS inlining now resolves `var()` against custom properties set in the same rule before falling back to theme or `@property` initial values, so Tailwind v4 `shadow-*` and `ring-*` utilities keep their shadows.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`7306d97`](https://github.com/hayatosc/hono-email/commit/7306d97ef7f991e338613d7f80fae795b279a651) Thanks [@hayatosc](https://github.com/hayatosc)! - CSS inlining now expands logical border longhands such as `border-inline-width` and `border-block-start-color` (emitted by Tailwind v4 for `border-x`, `border-s` and similar), and splits two-value axis shorthands like `padding-block: 4px 8px` into their start and end sides.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`087368e`](https://github.com/hayatosc/hono-email/commit/087368e3d5f5da66c8c5d6a62b6e61943106800a) Thanks [@hayatosc](https://github.com/hayatosc)! - CSS inlining no longer replaces class names such as `toString` or `constructor` with `Object.prototype` functions.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`415cbb9`](https://github.com/hayatosc/hono-email/commit/415cbb92cf9e18cd1a331d5907f6559fd878b391) Thanks [@hayatosc](https://github.com/hayatosc)! - Data URI attachments accept percent-escapes that are not UTF-8 (such as `%FF`), as RFC 2397 allows.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`e2509de`](https://github.com/hayatosc/hono-email/commit/e2509dea19c62351640eeeadfea156b8a5e7bfa4) Thanks [@hayatosc](https://github.com/hayatosc)! - The Deno SMTP connector's `close()` no longer throws `BadResource` for a connection the server has already closed.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`e44826e`](https://github.com/hayatosc/hono-email/commit/e44826e17d64b55d43a1fe69de58a1c83a1f27f1) Thanks [@hayatosc](https://github.com/hayatosc)! - DKIM signatures are folded so the `DKIM-Signature` header stays under the 998-octet line limit with large keys, and oversigning (listing a header such as `From` twice in `headerFieldNames`) now keeps the extra entry in `h=`, as RFC 6376 intends.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`b8db3b2`](https://github.com/hayatosc/hono-email/commit/b8db3b27921d2e6cabc7839368b60a0a1c5de35a) Thanks [@hayatosc](https://github.com/hayatosc)! - `Font` with a `webFont` whose `fontFamily` matches a generic family name (such as `system-ui`) now emits a valid `@font-face` that the font-family list refers to.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`39e532e`](https://github.com/hayatosc/hono-email/commit/39e532ef3979cee34c8763fb81b9df3952afd352) Thanks [@hayatosc](https://github.com/hayatosc)! - `Font` rejects a numeric `fontWeight` outside 1–1000 instead of emitting a declaration CSS drops.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`8a6e372`](https://github.com/hayatosc/hono-email/commit/8a6e3721305bccd9111eb7e69e92d9d0d3222934) Thanks [@hayatosc](https://github.com/hayatosc)! - `Heading` without margins or styles no longer writes an empty `style=""` attribute.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`84bbc72`](https://github.com/hayatosc/hono-email/commit/84bbc72b4452090de572fa06912d45fc06c18fed) Thanks [@hayatosc](https://github.com/hayatosc)! - hono/css styles injected at runtime (for example from async components inside `<Tailwind>`) keep every declaration when the CSS contains quotes, such as `font-family: "Helvetica Neue"`.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`459c950`](https://github.com/hayatosc/hono-email/commit/459c9509a1d85badf11f80fd07bcf368907054bb) Thanks [@hayatosc](https://github.com/hayatosc)! - `<Html>` without a `lang` prop now uses the render locale (`render(..., { locale })` or `LocaleProvider`) instead of always writing `lang="en"`. An explicit `lang` still wins, and the default stays `en` when no locale is set.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`f5f5a2a`](https://github.com/hayatosc/hono-email/commit/f5f5a2a501658d32229fb72ec8ae60de244afe8e) Thanks [@hayatosc](https://github.com/hayatosc)! - When the per-send `signal` aborts an HTTP or SES request that is already in flight, the receipt is now `permanent: true`, like a timeout, because the provider may already have received it. An abort before the request starts, or during a retry backoff, stays `permanent: false`.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`eecef63`](https://github.com/hayatosc/hono-email/commit/eecef63ea6af25ba492afc10033ac836711ba2c0) Thanks [@hayatosc](https://github.com/hayatosc)! - The HTTP adapters' `timeout` now also covers reading the response body, so a provider that sends headers and then stalls no longer hangs the send. Such a timeout after a 2xx is reported as `category: 'timeout'`, `permanent: true`.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`a993ae6`](https://github.com/hayatosc/hono-email/commit/a993ae63424d36538627a264ff6ff6c9dd6ada51) Thanks [@hayatosc](https://github.com/hayatosc)! - Stop retrying HTTP requests when the server's `Retry-After` is longer than `retry.maxInterval`; the response is returned instead of blocking `send()` for the full delay.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`45913ff`](https://github.com/hayatosc/hono-email/commit/45913ff9bcf47d5e3576204803b53f9a2b6cab82) Thanks [@hayatosc](https://github.com/hayatosc)! - `createTranslator` no longer returns `Object.prototype` members for locales such as `constructor`; it falls back to the default locale.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`9a2c427`](https://github.com/hayatosc/hono-email/commit/9a2c427d66a8990754b4aa3c097c9fb55ea29e5f) Thanks [@hayatosc](https://github.com/hayatosc)! - Inlined `!important` class declarations, such as Tailwind's `!` utilities, keep the flag and win over the element's own style and later classes, as they do in a browser.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`8ed003f`](https://github.com/hayatosc/hono-email/commit/8ed003f404efd9f09a50d1809a226b16e22fff52) Thanks [@hayatosc](https://github.com/hayatosc)! - `Grid` and `Flex` now give each item of a `.map()` result its own cell and skip `false`, `null` and `undefined` children instead of rendering empty cells.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`b8314ec`](https://github.com/hayatosc/hono-email/commit/b8314ec7433a4a105985d95b8e6553289684600d) Thanks [@hayatosc](https://github.com/hayatosc)! - `Flex` and `Grid` gap cells are sized in CSS as well. They only had an HTML `width`/`height` attribute, which reads a leading number, so `gap="1.5rem"` produced a 1px gap. The attribute is now a plain number for px values (`width="12"`), kept for percentages, and omitted for other units.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`4eb331b`](https://github.com/hayatosc/hono-email/commit/4eb331b6eaf9dcfbfd5351be71d6ffbb4c57a7b2) Thanks [@hayatosc](https://github.com/hayatosc)! - Drop the `hidden` attribute from `LinkButton`'s Outlook spacer elements. Only Outlook desktop reads that markup, and it ignores `hidden`, so the output in every client is unchanged and the strict-mode warning is gone.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`2be5cb2`](https://github.com/hayatosc/hono-email/commit/2be5cb2fbd4877017211f598d1dd45c990552b04) Thanks [@hayatosc](https://github.com/hayatosc)! - A per-send `unsubscribe` on a Mailer now replaces default `List-Unsubscribe` headers instead of being overridden by them, so the generated One-Click `List-Unsubscribe-Post` header is never paired with a mailto-only `List-Unsubscribe`.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`87240ef`](https://github.com/hayatosc/hono-email/commit/87240ef05984cd97fd166660232b4917b3c15e98) Thanks [@hayatosc](https://github.com/hayatosc)! - Sanitized Markdown keeps `cid:` images (inline attachments), and a link whose `href` is only whitespace is unwrapped instead of making strict `render()` throw.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`c78a603`](https://github.com/hayatosc/hono-email/commit/c78a603a2293f4d6e13e7ea540b93bc7d005f022) Thanks [@hayatosc](https://github.com/hayatosc)! - `<Markdown>` tables keep GFM column alignment (`:-:`, `--:`). The alignment is now written as `text-align`, so the default left alignment of header cells no longer overrides it.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`67ba82a`](https://github.com/hayatosc/hono-email/commit/67ba82a5e1287a25aa6bd08c4ac9eae391967dca) Thanks [@hayatosc](https://github.com/hayatosc)! - Fix sanitized Markdown footnote links: ids were prefixed twice while links pointed at a single prefix. In-document `#fragment` links now follow the sanitizer's `user-content-` prefix.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`67ba76b`](https://github.com/hayatosc/hono-email/commit/67ba76bf0876eb7e33c61f42eeb5dd5219544c4d) Thanks [@hayatosc](https://github.com/hayatosc)! - Sanitized Markdown keeps `href="#"` as is, and links to anchors whose id already starts with `user-content-` now reach the sanitized id.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`7091761`](https://github.com/hayatosc/hono-email/commit/7091761bb501759f411fd60c5f7f6af975d4727b) Thanks [@hayatosc](https://github.com/hayatosc)! - `<Markdown>` inside `<Tailwind>` no longer fails on fenced code with a language, footnotes, or task lists. The marker classes remark adds to those elements (`language-*`, `footnotes`, `sr-only`, `contains-task-list`, `task-list-item`, `data-footnote-backref`) have no CSS in email and are now removed from the output.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`2f3baa5`](https://github.com/hayatosc/hono-email/commit/2f3baa5e1b13830cf6c2e1e88a8d4623e9b9d233) Thanks [@hayatosc](https://github.com/hayatosc)! - Numbers in `markdownCustomStyles` and `markdownContainerStyles` now get `px` the way element `style` props do (`padding: 8` becomes `8px`; `lineHeight`, `fontWeight` and other unitless properties stay bare). Before, they were written without a unit, which email clients ignore.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`30131fb`](https://github.com/hayatosc/hono-email/commit/30131fb3c935acc4cb708661c23652d539871d46) Thanks [@hayatosc](https://github.com/hayatosc)! - Only treat the Markdown Tailwind-parent marker as a tag attribute, so the same text in content no longer makes `render()` throw.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`d441873`](https://github.com/hayatosc/hono-email/commit/d4418739430e751c2b7c71952414f230cbee723b) Thanks [@hayatosc](https://github.com/hayatosc)! - Render sanitized Markdown with GFM task lists or raw `<picture>` HTML in strict mode. Task-list checkboxes become `☐` / `☑` text markers, and `<picture>` is unwrapped to its fallback `<img>`.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`3ce3168`](https://github.com/hayatosc/hono-email/commit/3ce3168a8d75ea5d166c018cd4ffe03a7f954923) Thanks [@hayatosc](https://github.com/hayatosc)! - Building a MIME message now rejects an invalid `date` instead of writing `Date: Invalid Date`, and rejects a custom `Content-Transfer-Encoding` header, which would otherwise apply to the multipart root (RFC 2045 §6.4).

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`34de771`](https://github.com/hayatosc/hono-email/commit/34de7715d99e100bce6617dad6391de7f8a0233a) Thanks [@hayatosc](https://github.com/hayatosc)! - An ASCII header value that contains an RFC 2047 encoded-word, such as a subject with a literal `=?UTF-8?B?...?=`, is now encoded so the recipient sees it unchanged instead of the decoded text.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`5b1f6b3`](https://github.com/hayatosc/hono-email/commit/5b1f6b3f150949c1348fb6cbd2ca08f252a4ba8c) Thanks [@hayatosc](https://github.com/hayatosc)! - An explicit `messageId` is now checked when a raw MIME message is built. A bare `id@domain` gets its angle brackets added; any other value that is not an RFC 5322 msg-id throws `EmailValidationError` instead of producing a `Message-ID` header that receiving servers may reject.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`7645376`](https://github.com/hayatosc/hono-email/commit/764537692a228ff80c089bb9ea0fb2f88f798eef) Thanks [@hayatosc](https://github.com/hayatosc)! - Raw MIME messages with inline images now declare `type="multipart/alternative"` on their `multipart/related` part, as RFC 2387 requires.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`bd81c1e`](https://github.com/hayatosc/hono-email/commit/bd81c1e7cf39388eaf8de9576825aab8841b5ae2) Thanks [@hayatosc](https://github.com/hayatosc)! - Minification collapses only ASCII whitespace, as HTML does. No-break spaces (U+00A0) and ideographic spaces (U+3000) in text were turned into ordinary spaces.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`13b62a2`](https://github.com/hayatosc/hono-email/commit/13b62a2d0c597dacdfc6bbb87471b9712775fcbd) Thanks [@hayatosc](https://github.com/hayatosc)! - Node SMTP connector: settle each write through the socket write callback, so writing to a pooled connection the server already closed rejects instead of hanging `send()` and `close()`.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`0468a3d`](https://github.com/hayatosc/hono-email/commit/0468a3d54aafa3344b844f17ca88496286c0ebf1) Thanks [@hayatosc](https://github.com/hayatosc)! - The Node SMTP connector no longer crashes the process with an uncaught EPIPE when it writes after the server half-closes the connection; the write rejects instead.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`ddb9c39`](https://github.com/hayatosc/hono-email/commit/ddb9c39ba49e60013255e118bdde69f4f8a389e7) Thanks [@hayatosc](https://github.com/hayatosc)! - Plain text honors `<li value>` in ordered lists: the item takes that number and later items count on from it, as in HTML.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`53dcbce`](https://github.com/hayatosc/hono-email/commit/53dcbce6a3b6dc0d0869a1de335dcdb249204917) Thanks [@hayatosc](https://github.com/hayatosc)! - Plain-text links trim whitespace around `href`, and a link with an empty `href` is written as its label only instead of `Home ()`.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`c279201`](https://github.com/hayatosc/hono-email/commit/c2792019151dfca6b92e8ef96e2dae8185394486) Thanks [@hayatosc](https://github.com/hayatosc)! - Plain text now numbers the items of an ordered list (`1.`, `2.`, starting from the list's `start` attribute) instead of writing `text.listBullet` before them, so numbered steps keep their numbers. Unordered lists and `<ol reversed>` still use the bullet.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`e9a0415`](https://github.com/hayatosc/hono-email/commit/e9a0415cb4ca478507eb7d7f6610c7f2bb2b0f76) Thanks [@hayatosc](https://github.com/hayatosc)! - Plain text output now separates table cells with a space and rows with a line break, and starts a `<div>` that follows inline text or a list on a new line. Previously `Name`/`Value` cells became `NameValue`.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`b21bee3`](https://github.com/hayatosc/hono-email/commit/b21bee303360cb2c52f19981d7b71ef508560a04) Thanks [@hayatosc](https://github.com/hayatosc)! - `pretty: true` no longer inserts line breaks between adjacent inline elements (such as `</strong><span>`), which rendered as extra spaces in the email.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`35523fd`](https://github.com/hayatosc/hono-email/commit/35523fdb89f00018a6508525ab6f3e9e6af5069a) Thanks [@hayatosc](https://github.com/hayatosc)! - `pretty` output keeps no-break and other non-ASCII spaces at the start or end of a line.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`3ee83bc`](https://github.com/hayatosc/hono-email/commit/3ee83bcd76e0b442f705cd396f31d13ce5dc7c10) Thanks [@hayatosc](https://github.com/hayatosc)! - `withDeliveryRules` now matches suppression entries and `allowList` rules written with a Unicode domain or as `Name <address>`, so opted-out recipients are no longer sent mail.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`78f49d8`](https://github.com/hayatosc/hono-email/commit/78f49d8f2bc31582e5ef6e208886d151402185ba) Thanks [@hayatosc](https://github.com/hayatosc)! - `sendEmail` now rejects an invalid recipient address before calling the adapter, instead of throwing after the message may already have been delivered. `extractMessageRecipients` keeps an unparseable address as written instead of throwing.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`a78f81e`](https://github.com/hayatosc/hono-email/commit/a78f81e2158e71b4735c1f20f60bf64416bf70a3) Thanks [@hayatosc](https://github.com/hayatosc)! - The SendGrid adapter drops repeated recipients across `to`, `cc` and `bcc` (compared case-insensitively) and leaves out an empty `text/plain` part. SendGrid rejects both with a 400.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`0a51221`](https://github.com/hayatosc/hono-email/commit/0a51221ab66feedea075625ad91a0eebe1cb35a5) Thanks [@hayatosc](https://github.com/hayatosc)! - A SES response without a `MessageId` is now a permanent failure, like an unconfirmed 2xx from the HTTP adapters, so `FallbackAdapter` does not send a message SES may already have accepted.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`396e352`](https://github.com/hayatosc/hono-email/commit/396e35232fd0de21b45ebc248e61270cd259a550) Thanks [@hayatosc](https://github.com/hayatosc)! - Short hex color expansion no longer rewrites numeric character references in style attributes (`&[#160](https://github.com/hayatosc/hono-email/issues/160);` was turned into `&[#116600](https://github.com/hayatosc/hono-email/issues/116600);`).

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`0f16b79`](https://github.com/hayatosc/hono-email/commit/0f16b79b7d8b05e272612606f8fc1f7935fd1957) Thanks [@hayatosc](https://github.com/hayatosc)! - Short hex color expansion skips CSS string literals, so text such as `content: "Order [#123](https://github.com/hayatosc/hono-email/issues/123)"` is no longer rewritten to `"Order [#112233](https://github.com/hayatosc/hono-email/issues/112233)"`.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`a1b010f`](https://github.com/hayatosc/hono-email/commit/a1b010f501172c7ea4d670a039c7ef8df1a10f88) Thanks [@hayatosc](https://github.com/hayatosc)! - Expand three-digit hex colors only inside attributes named `style`. Text such as `style='color:#abc'` inside `alt`, or a `data-style` attribute, is no longer rewritten.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`84b186d`](https://github.com/hayatosc/hono-email/commit/84b186d2411adf959722946a63372fea30005dc4) Thanks [@hayatosc](https://github.com/hayatosc)! - An SMTP send aborted after the message body was written now returns `permanent: true`, since the server may already have accepted the message.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`27f31ae`](https://github.com/hayatosc/hono-email/commit/27f31aee9f86f321fff604f9518b54f628e509a0) Thanks [@hayatosc](https://github.com/hayatosc)! - When SMTP `auth` has no `type`, hono-email now uses AUTH LOGIN if the server offers LOGIN but not PLAIN (for example Microsoft 365). `parseSmtpUrl` no longer sets `type: 'plain'`, so URL credentials get the same choice.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`0f2fce4`](https://github.com/hayatosc/hono-email/commit/0f2fce45a6f25f295c9dada739502651eb8c7f78) Thanks [@hayatosc](https://github.com/hayatosc)! - Accept SMTP reply lines that carry only a reply code (for example `250`), as RFC 5321 allows, instead of reporting a delivered message as an uncertain failure.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`893d2b4`](https://github.com/hayatosc/hono-email/commit/893d2b46e0b49fe50e961fd6f614d381886322e1) Thanks [@hayatosc](https://github.com/hayatosc)! - The SMTP client's 4096-octet response buffer limit now holds after the server sends invalid UTF-8.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`d608f4d`](https://github.com/hayatosc/hono-email/commit/d608f4d92370315f0732b72f92121eb9b7ed7615) Thanks [@hayatosc](https://github.com/hayatosc)! - The SMTP pool no longer reuses a connection the server has closed (for example after an idle timeout); the next send opens a new connection instead of failing.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`60c8b61`](https://github.com/hayatosc/hono-email/commit/60c8b61b3dbdd66e2467a981fd4abf5cc2de6ae7) Thanks [@hayatosc](https://github.com/hayatosc)! - The SMTP pool now notices a server-closed idle connection on every connector, including Deno's, whose sockets have no `closed` promise. A pooled session keeps one read pending between messages, and any unprompted input (421, then EOF) retires the connection before the next send.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`2015ef0`](https://github.com/hayatosc/hono-email/commit/2015ef0243616da94ea9561eadf6949a58bea2bb) Thanks [@hayatosc](https://github.com/hayatosc)! - Redact AUTH credentials from `SmtpCommandError.command`, so failed receipts no longer carry the base64 AUTH PLAIN/LOGIN payload.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`3566a7c`](https://github.com/hayatosc/hono-email/commit/3566a7c4c7f85fc280d269c100a343ed29d0235b) Thanks [@hayatosc](https://github.com/hayatosc)! - An SMTP send that the server accepted is no longer reported as failed when closing a retired pool connection (`pool.maxMessages`) fails afterwards, so FallbackAdapter does not resend it.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`bd4d19c`](https://github.com/hayatosc/hono-email/commit/bd4d19cf180e3018fcce2cf118dd93431946f305) Thanks [@hayatosc](https://github.com/hayatosc)! - An invalid SMTP connection URL now throws an `EmailValidationError` that does not contain the URL, so the password no longer appears in logged errors.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`58a080a`](https://github.com/hayatosc/hono-email/commit/58a080a37f7525da62f2bc853b67d26950ef594a) Thanks [@hayatosc](https://github.com/hayatosc)! - The SMTP client now sends `MAIL FROM` with `SMTPUTF8` when a header address (for example an internationalized `To`) needs it and the server offers the extension, not only when the envelope does.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`0423ada`](https://github.com/hayatosc/hono-email/commit/0423ada46038aa5dcab9c77b6f13de76390d7a63) Thanks [@hayatosc](https://github.com/hayatosc)! - When a STARTTLS handshake times out but finishes later, the upgraded TLS socket is now closed instead of left open.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`82a715a`](https://github.com/hayatosc/hono-email/commit/82a715afbe5ebe2df68b21ca51d60344d862f833) Thanks [@hayatosc](https://github.com/hayatosc)! - Keep strict-mode errors (such as unsafe `url()` schemes) active on the `<Preview>` container. Only its client-support warnings are suppressed.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`f9dd221`](https://github.com/hayatosc/hono-email/commit/f9dd22149a685f0a9b56271cb80ea9907d15b2a5) Thanks [@hayatosc](https://github.com/hayatosc)! - Strict mode no longer validates CSS on the hidden `<Preview>` container. It is never displayed, so its hiding styles (such as `opacity: 0`) no longer produce warnings.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`f7ff220`](https://github.com/hayatosc/hono-email/commit/f7ff22018d2c72fb86cbc678c5ebaf4706508f3b) Thanks [@hayatosc](https://github.com/hayatosc)! - Merging class styles into an existing `style` attribute no longer breaks values that contain semicolons, such as `url('data:image/png;base64,…')` or quoted strings.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`e44d895`](https://github.com/hayatosc/hono-email/commit/e44d8953c5d282faf339ce5dc72ce3b774f05e85) Thanks [@hayatosc](https://github.com/hayatosc)! - Plain text generation stays linear and keeps private-use characters (U+E000/U+E001) when they appear in the email content; previously they could make it quadratic and uppercase non-heading text.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`c6dbbeb`](https://github.com/hayatosc/hono-email/commit/c6dbbebc6a665349de3fcc2a97e3dfeff0024fd3) Thanks [@hayatosc](https://github.com/hayatosc)! - Make plain-text whitespace cleanup linear, so a long whitespace run (for example in an untrusted Markdown code block) no longer makes `render()` take seconds.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`89f41b1`](https://github.com/hayatosc/hono-email/commit/89f41b1d4c426467662c291d1c0310482080411a) Thanks [@hayatosc](https://github.com/hayatosc)! - Plain text no longer comes out empty when an HTML document leaves out the optional `</head>` tag.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`a7f00ac`](https://github.com/hayatosc/hono-email/commit/a7f00ac215f7c0a622549008ba13644f17a941bf) Thanks [@hayatosc](https://github.com/hayatosc)! - Plain text output keeps the whitespace and line breaks inside `<pre>`, ends the block after `</pre>`, and no longer starts lines with spaces taken from source indentation (for example with `pretty: true`).

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`3c95b23`](https://github.com/hayatosc/hono-email/commit/3c95b23f07e561721bb5d2c35bae404802dc2d5a) Thanks [@hayatosc](https://github.com/hayatosc)! - Plain text no longer starts with the document `<title>`; the `<head>` is left out entirely.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`41f195f`](https://github.com/hayatosc/hono-email/commit/41f195f755ec8eef0e009f4daa7597e1da910519) Thanks [@hayatosc](https://github.com/hayatosc)! - `createTranslator` matches locales case-insensitively, so `pt-br` or `PT-BR` finds a `pt-BR` catalog instead of falling back to the default locale. An exact key still wins.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`4458716`](https://github.com/hayatosc/hono-email/commit/44587168ad0da21f87c4203d0961960c1932ad65) Thanks [@hayatosc](https://github.com/hayatosc)! - `createTranslator` falls back one subtag at a time (`zh-Hant-TW` → `zh-Hant` → `zh`) and accepts `_` separators such as `pt_BR`.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`066257a`](https://github.com/hayatosc/hono-email/commit/066257ac82d62fc9d5cae2a47833a29560d658e7) Thanks [@hayatosc](https://github.com/hayatosc)! - `unsubscribe.url` and `unsubscribe.email` with non-ASCII characters are written to `List-Unsubscribe` in their ASCII URL form (punycode host, percent-encoded path and query) instead of making the whole header an RFC 2047 encoded-word, which mail clients cannot read as a URL. ASCII values are unchanged.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`d11ffaa`](https://github.com/hayatosc/hono-email/commit/d11ffaa4282878c8e049992d20288684b9c9d4b0) Thanks [@hayatosc](https://github.com/hayatosc)! - Compatibility validation of inline `style` attributes no longer takes quadratic time on long values without a colon.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`0f23cdc`](https://github.com/hayatosc/hono-email/commit/0f23cdc7c4aa6d441c18d9b299270eb44f60616a) Thanks [@hayatosc](https://github.com/hayatosc)! - Strict validation reads the first of repeated attributes, as browsers do. `<a href="javascript:…" href="https://…">` passed the unsafe URL check because the last value was checked.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`fd3dddb`](https://github.com/hayatosc/hono-email/commit/fd3dddb20230b36ae0b499cd046cf200172bf1fa) Thanks [@hayatosc](https://github.com/hayatosc)! - Strict mode now checks URL schemes in `srcset` candidates and `background` attributes, as it already did for `src`.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`d75d863`](https://github.com/hayatosc/hono-email/commit/d75d863cdb4bb1b82ca2e9f641c4fe3ba47615f5) Thanks [@hayatosc](https://github.com/hayatosc)! - `widows` leaves a text block alone when its last two words are already joined by a non-breaking space (`&nbsp;`, `&[#160](https://github.com/hayatosc/hono-email/issues/160);` or U+00A0), instead of joining a third word as well.

## 0.11.0

### Minor Changes

- [#212](https://github.com/hayatosc/hono-email/pull/212) [`d898c02`](https://github.com/hayatosc/hono-email/commit/d898c027c5e03d7d3266443bbd806185422a4f4a) Thanks [@hayatosc](https://github.com/hayatosc)! - Warn in strict mode when rendered HTML exceeds Gmail's 102 KiB (`104,448` bytes) clipping limit or when total `<style>` block CSS exceeds Gmail's 16 KiB (`16,384` bytes) limit, and export `validateHtmlSize`, `GMAIL_HTML_SIZE_LIMIT_BYTES`, and `GMAIL_STYLE_SIZE_LIMIT_BYTES`.

- [#217](https://github.com/hayatosc/hono-email/pull/217) [`e48c82e`](https://github.com/hayatosc/hono-email/commit/e48c82ed15e84996538310373a43a10aec69fad5) Thanks [@hayatosc](https://github.com/hayatosc)! - Add opt-in `vml` prop (`LinkButtonVmlOptions`) to `LinkButton` (and `Button`) to emit an Outlook desktop `<v:roundrect>` fallback with `<v:textbox>` alongside the standard non-MSO `<a>` element.

- [#206](https://github.com/hayatosc/hono-email/pull/206) [`02b05df`](https://github.com/hayatosc/hono-email/commit/02b05df784da93a35ddf0f0b8c06f6f8742a8017) Thanks [@hayatosc](https://github.com/hayatosc)! - Support Hono v5 (`^4.5.0 || ^5.0.0`) alongside Hono v4.5+ in `hono-email` and `@hono-email/cli`.

### Patch Changes

- [#186](https://github.com/hayatosc/hono-email/pull/186) [`c908ad0`](https://github.com/hayatosc/hono-email/commit/c908ad0532e4f7643adf8e0d65ee493bf234ce33) Thanks [@hayatosc](https://github.com/hayatosc)! - Classify invalid fetch URLs, timeouts, and invalid header values with shared helpers in `adapter/utils.ts`. Attachment fetches, `SesAdapter`, SMTP, and the other HTTP adapters use those helpers, so the same foreign errors stay validation or timeout failures.

- [#195](https://github.com/hayatosc/hono-email/pull/195) [`9d2005a`](https://github.com/hayatosc/hono-email/commit/9d2005afe08a8037229e2f1987c750e81656702d) Thanks [@hayatosc](https://github.com/hayatosc)! - Do not apply the 76 octet encoded-word limit to a subject that only contains the `=?UTF-8?B?` marker. `=?UTF-8?B?` followed by 80 `a` characters was rejected even though the line fits in 998 octets.

- [#186](https://github.com/hayatosc/hono-email/pull/186) [`3f842e3`](https://github.com/hayatosc/hono-email/commit/3f842e3464a034177b9b35ab0cbe8b624e4f3782) Thanks [@hayatosc](https://github.com/hayatosc)! - Scan HTML with the shared tokenizer during normalization, pretty-printing, six-digit hex expansion, strict validation, and hono/css inlining. Quoted attributes and literal less-than signs stay intact, a generated head style moves only when it has a closing tag, and three-digit hex colors inside Outlook conditional comments expand to six digits. hono/css style blocks stay ahead of runtime CSS.

- [#195](https://github.com/hayatosc/hono-email/pull/195) [`dc94235`](https://github.com/hayatosc/hono-email/commit/dc942351ee15c941b190ace032e2bea689cbc512) Thanks [@hayatosc](https://github.com/hayatosc)! - Treat an HTTP 2xx that does not prove the provider rejected the message as a permanent failure. The payload may already be queued, so `FallbackAdapter` must not submit it to the next adapter. A 2xx body that is the provider's error document, and an explicit 408, 429, or 5xx response, still fall back.

- [#195](https://github.com/hayatosc/hono-email/pull/195) [`e37df6b`](https://github.com/hayatosc/hono-email/commit/e37df6b45bcca3301552e0cbc6c88eb9dd978adb) Thanks [@hayatosc](https://github.com/hayatosc)! - Stop IDNA conversion from percent-decoding a domain. `user@日本.jp%2eevil.com` was rewritten to `user@xn--wgv71a.jp.evil.com`, and `%2c` inserted a comma into the `To` header.

- [#195](https://github.com/hayatosc/hono-email/pull/195) [`f6ffab8`](https://github.com/hayatosc/hono-email/commit/f6ffab8a759631881d860615744ba1ca92ac55f1) Thanks [@hayatosc](https://github.com/hayatosc)! - Do not fall back after a one-shot attachment stream has been read. The stream is closed, so the next adapter would send an empty file. Abort still stops the chain without marking the receipt permanent.

- [#195](https://github.com/hayatosc/hono-email/pull/195) [`0a13d06`](https://github.com/hayatosc/hono-email/commit/0a13d065f8942e17b201af040979156eec40b878) Thanks [@hayatosc](https://github.com/hayatosc)! - Split an attachment filename that does not fit on a 998-octet line into RFC 2231 continuations (`filename*0*`, `name*0*`, and the following sections). A 120-character Japanese filename or a 1,000-character ASCII filename used to throw `Header Content-Type cannot be folded below 998 octets`, so the message was not sent.

- [#186](https://github.com/hayatosc/hono-email/pull/186) [`e8607cd`](https://github.com/hayatosc/hono-email/commit/e8607cde04ff2b41675f6323878852699f722c41) Thanks [@hayatosc](https://github.com/hayatosc)! - Parse telemetry recipients with `addressToPath`, so display names and IDNA domains match the envelope (`Ada Lovelace <ada@日本.jp>` becomes `ada@xn--wgv71a.jp`). An address that `addressToPath` rejects throws `EmailValidationError`.

- [#195](https://github.com/hayatosc/hono-email/pull/195) [`5f9175f`](https://github.com/hayatosc/hono-email/commit/5f9175f737fe6e3c55964ad92520cf1f80e63acb) Thanks [@hayatosc](https://github.com/hayatosc)! - Cancel an SMTP connect that has not joined the pool when the transport is closed. `close()` previously left that socket open and waited for a greeting that never arrives.

- [#195](https://github.com/hayatosc/hono-email/pull/195) [`15afff2`](https://github.com/hayatosc/hono-email/commit/15afff228d0665c50b23a96229aa5309a56311f2) Thanks [@hayatosc](https://github.com/hayatosc)! - Keep every `RCPT TO` 250 address on a `reject-all` failure receipt. The transaction is still reset and no message is sent, and `successful` stays false.

- [#195](https://github.com/hayatosc/hono-email/pull/195) [`ccd4374`](https://github.com/hayatosc/hono-email/commit/ccd43742cce3089a432d3d10f0eb54160106eab6) Thanks [@hayatosc](https://github.com/hayatosc)! - Treat a missing SMTP reply after the DATA payload as a permanent failure. The message may already be queued, so `FallbackAdapter` must not submit it to the next adapter. A timeout before DATA, and an explicit 4xx DATA reply, still fall back.

## 0.10.0

### Minor Changes

- [#170](https://github.com/hayatosc/hono-email/pull/170) [`65514bc`](https://github.com/hayatosc/hono-email/commit/65514bcc1d2fa577990942971ff089b6721d20c8) Thanks [@hayatosc](https://github.com/hayatosc)! - Support `signal?: AbortSignal` and `retry?: RequestRetryOptions | boolean` in `EmailSendOptions` and `SendEmailOptions`, propagating across all built-in delivery adapters (`ResendAdapter`, `SendGridAdapter`, `PostmarkAdapter`, `MailgunAdapter`, `CloudflareEmailAdapter`, `SesAdapter`, `SmtpTransport`, and testing adapters). Includes immediate cancellation during retry sleep (`sleepWithSignal`), full jitter exponential backoff (`jitter: 'full'`), and capping `Retry-After` headers to `maxInterval`.

- [#173](https://github.com/hayatosc/hono-email/pull/173) [`4299688`](https://github.com/hayatosc/hono-email/commit/429968845884a7e878253ba6868e92dc0123a6fc) Thanks [@hayatosc](https://github.com/hayatosc)! - Support display-name formatted string addresses (`'Ada Lovelace <ada@example.com>'`, `'"Orders, Inc." <orders@example.com>'`) across adapters, prevent comma-injection attacks, and encode non-ASCII attachment filenames using RFC 2231 / RFC 5987 (`filename*` and `name*` parameters).

- [#154](https://github.com/hayatosc/hono-email/pull/154) [`77fefcc`](https://github.com/hayatosc/hono-email/commit/77fefcc546972e6c7e984154e3135da8f0ed038e) Thanks [@hayatosc](https://github.com/hayatosc)! - Add `hono-email/aws-ses` with an AWS SDK v3 SES adapter, rendering helpers, per-send configuration sets and tags, attachment support, and SDK error preservation. Keep the SDK optional for non-SES consumers and document a tested SQS-triggered Lambda worker with partial batch failure handling.

- [#174](https://github.com/hayatosc/hono-email/pull/174) [`92f634e`](https://github.com/hayatosc/hono-email/commit/92f634ed6d98aa77b646a82c78da150ba9bb6f66) Thanks [@hayatosc](https://github.com/hayatosc)! - Add `createMailer()` client to configure reusable default sender options (`adapter`, `from`, `replyTo`, `headers`, `render`, `retry`) and type-safe `defineMail()` for defining reusable mailables (`Mailable<TData>`). Includes `mailer.send()` with automatic mailable building or direct drafts, `mailer.render()` for preview and unit testing without delivery, and `isMailable()` runtime type guard.

- [#177](https://github.com/hayatosc/hono-email/pull/177) [`426a4eb`](https://github.com/hayatosc/hono-email/commit/426a4eb46d70eeccc679ebf99d691b75a2435a9b) Thanks [@hayatosc](https://github.com/hayatosc)! - Add delivery rules (`withDeliveryRules`) for staging interception and suppression filtering, `FallbackAdapter` for automatic failover across multiple adapters on transient errors, and RFC 8058 One-Click Unsubscribe options (`unsubscribe: { url, email }`).

- [#176](https://github.com/hayatosc/hono-email/pull/176) [`0cb0780`](https://github.com/hayatosc/hono-email/commit/0cb07809f99822384253fe2b04e497e1502ab080) Thanks [@hayatosc](https://github.com/hayatosc)! - Add email i18n support (`LocaleContext`, `LocaleProvider`, `useLocale()`, `createTranslator()`) with automatic `RenderOptions.locale` injection, and `inlineCidImagesAsDataUrls()` helper to convert inline `cid:...` attachment references into `data:...` URLs for browser previews.

- [#168](https://github.com/hayatosc/hono-email/pull/168) [`24b2802`](https://github.com/hayatosc/hono-email/commit/24b280292b183ad165c3fb1fe358112c12892c4a) Thanks [@hayatosc](https://github.com/hayatosc)! - Support `idempotencyKey` in `EmailMessage` and `EmailDraft`. For SMTP and raw MIME sends, `idempotencyKey` derives a deterministic RFC 5322 `Message-ID` when `messageId` is omitted. For `ResendAdapter`, `idempotencyKey` is forwarded via the `Idempotency-Key` HTTP header with Latin-1 character and length validation (up to 256 characters) for 24-hour deduplication.

- [#175](https://github.com/hayatosc/hono-email/pull/175) [`34fcd69`](https://github.com/hayatosc/hono-email/commit/34fcd6967154a8197a8acf128c225b1d0209ef88) Thanks [@hayatosc](https://github.com/hayatosc)! - Add observability and telemetry support with lifecycle event hooks (`onSent`, `onFailed`, `onEvent`) and automatic `node:diagnostics_channel` integration (`hono-email:sent`, `hono-email:failed`). Telemetry hooks report `durationMs`, `messageId`, `subject`, `recipients`, `permanent`, `receipt`, and `message` across both `sendEmail()` and `createMailer()`.

- [#172](https://github.com/hayatosc/hono-email/pull/172) [`1c81791`](https://github.com/hayatosc/hono-email/commit/1c817919883ccaf4fe5181ae070a03c4708713ed) Thanks [@hayatosc](https://github.com/hayatosc)! - Support XOAUTH2 authentication, connection pool `idleTimeout`, URL connection strings, custom TLS options (`ca`, `rejectUnauthorized`), Ed25519 DKIM signing (RFC 8463), and IDNA / SMTPUTF8 address handling in `SmtpTransport`.

- [#171](https://github.com/hayatosc/hono-email/pull/171) [`0567784`](https://github.com/hayatosc/hono-email/commit/05677849dd56eb8db782041eb494f016f2c10f01) Thanks [@hayatosc](https://github.com/hayatosc)! - Support `recipientRejectionPolicy?: SmtpRecipientRejectionPolicy` (`'deliver-accepted' | 'reject-all'`) in `SmtpTransportOptions` and `SmtpSendOptions`. When set to `'reject-all'`, the SMTP transport issues an `RSET` command and aborts delivery without sending `DATA` if any recipient is rejected during `RCPT TO`, returning a failed receipt with `category: 'recipients_rejected'` to prevent duplicate delivery upon retry.

- [#169](https://github.com/hayatosc/hono-email/pull/169) [`cf953d0`](https://github.com/hayatosc/hono-email/commit/cf953d04852cc8ef95444f57249295e46369640f) Thanks [@hayatosc](https://github.com/hayatosc)! - Add `hono-email/testing` entrypoint with `InMemoryAdapter`, `FileAdapter`, and `LogAdapter`:

  - `InMemoryAdapter`: Records sent emails in memory with `assertSent` and `assertNotSent` helpers, `mail.link()` (with HTML entity decoding and relative URL support), `mail.attachment()`, `failNext()`, and query filters.
  - `FileAdapter`: Writes sent emails as RFC 5322 `.eml` files to disk for local email client preview.
  - `LogAdapter`: Outputs formatted email delivery summaries and optional body contents to the console or a custom logger.

- [#180](https://github.com/hayatosc/hono-email/pull/180) [`93e124c`](https://github.com/hayatosc/hono-email/commit/93e124cdc66d3157df13623735218980d824f4f3) Thanks [@hayatosc](https://github.com/hayatosc)! - Add `hono-email/void` with `VoidEmailAdapter` for sending rendered email through a caller-provided Void Framework SDK. Forward recipients, attachments, headers, and idempotency keys, and preserve partial and uncertain delivery outcomes without automatic fallback.

### Patch Changes

- [#178](https://github.com/hayatosc/hono-email/pull/178) [`31983df`](https://github.com/hayatosc/hono-email/commit/31983df18f376f809758689d0855fd65a7c7be09) Thanks [@hayatosc](https://github.com/hayatosc)! - Fix issues in recently added features: Ed25519 DKIM now signs the SHA-256 hash of the header data as RFC 8463 requires; `SmtpTransport` returns a validation receipt instead of throwing for invalid addresses and no longer leaks a pooled connection when a queued send is aborted; `withDeliveryRules` applies suppression and intercept checks to SMTP envelope recipients; `FallbackAdapter` no longer lets errors thrown by `onFallback` break the fallback chain and stops falling back once the send is aborted; header maps (including generated `List-Unsubscribe` headers) merge case-insensitively; single-address parse errors are classified as validation errors; raw MIME messages whose visible `To` is empty but still have Cc, Bcc, or envelope recipients get `To: undisclosed-recipients:;`; and the preview server rejects non-string remote attachment sources and unsafe `contentType` values when inlining `cid:` images.

## 0.9.0

### Patch Changes

- [#142](https://github.com/hayatosc/hono-email/pull/142) [`3dbba17`](https://github.com/hayatosc/hono-email/commit/3dbba17c6e343aacf89e9b9d936d048529929538) Thanks [@hayatosc](https://github.com/hayatosc)! - Keep SMTP connector failures in failed delivery receipts even when their message matches a closed transport error, and document the built-in adapter error contract.

  Export `SmtpTransportClosedError` from `hono-email/smtp` and set its error name so consumers can identify closed-transport lifecycle rejections with `instanceof` and in logs.

- [#139](https://github.com/hayatosc/hono-email/pull/139) [`3767247`](https://github.com/hayatosc/hono-email/commit/3767247f3140a0bcf1970ce240f172070e2f8371) Thanks [@hayatosc](https://github.com/hayatosc)! - Use the shared source-preserving HTML tokenizer for preview relocation, widow prevention, and strict tag validation. Preserve quoted attributes, literal less-than signs, and raw text while retaining tag, URL, and CSS restrictions in Outlook conditional comments. Reject incomplete markup in strict validation instead of hiding restricted content, and keep existing attribute parsing behavior.

- [#137](https://github.com/hayatosc/hono-email/pull/137) [`8beeae6`](https://github.com/hayatosc/hono-email/commit/8beeae62dcfc55add5ca154a4f0d634c6b3a959b) Thanks [@hayatosc](https://github.com/hayatosc)! - Support nested Tailwind wrappers with explicit ownership by the nearest wrapper. Preserve inner artifacts' inline styles, original and renamed classes, head CSS, and dropped-class warnings without outer wrappers revalidating or reapplying processed HTML. Missing classes in each wrapper's own scope still reject rendering.

- [#139](https://github.com/hayatosc/hono-email/pull/139) [`1d1e757`](https://github.com/hayatosc/hono-email/commit/1d1e75703586184b7c0f77aa229a85340e450eef) Thanks [@hayatosc](https://github.com/hayatosc)! - Use the shared HTML tokenizer for plain-text conversion. Respect quoted attribute boundaries, exclude entire nested preview subtrees and unclosed comments or CSS/script content, and preserve literal text while retaining plain-text formatting options and Outlook comment handling.

- [#137](https://github.com/hayatosc/hono-email/pull/137) [`0aaff8f`](https://github.com/hayatosc/hono-email/commit/0aaff8f726746039f25cc4cc781e9faafc82dd8b) Thanks [@hayatosc](https://github.com/hayatosc)! - Reject synchronous and asynchronous JSX rendering failures instead of returning incomplete HTML, including missing Tailwind classes, errors inside Conditional, and rendering callback failures. Preserve the original thrown value and prevent failed drafts from reaching email adapters.

- [#138](https://github.com/hayatosc/hono-email/pull/138) [`c656100`](https://github.com/hayatosc/hono-email/commit/c6561008df0ef4685c0e878dc1e2ccab17590a96) Thanks [@hayatosc](https://github.com/hayatosc)! - Extract CSS artifact building and HTML inlining into shared internal modules. Tailwind keeps its existing artifact API and rendering behavior, while hono/css uses the generic helpers directly. Preserve CSS ordering, class renaming, warnings, and Markdown parent guards.

- [#142](https://github.com/hayatosc/hono-email/pull/142) [`7d116c0`](https://github.com/hayatosc/hono-email/commit/7d116c0f62d5540778336113362007f91f0c6570) Thanks [@hayatosc](https://github.com/hayatosc)! - Add SMTP-specific per-send DKIM configuration through `SmtpTransport.send(message, options)` and export `SmtpSendOptions` from `hono-email/smtp`. Per-send DKIM takes precedence over legacy `message.dkim` and transport defaults without changing later sends.

  Deprecate, but retain, `EmailMessage.dkim` for backward compatibility. Document migration to SMTP send options and clarify that HTTP provider adapters do not apply local DKIM settings; signing is configured with the provider.

- [#139](https://github.com/hayatosc/hono-email/pull/139) [`83af6ee`](https://github.com/hayatosc/hono-email/commit/83af6eecb61d6dc29216d0a62151bedc64bbd3c0) Thanks [@hayatosc](https://github.com/hayatosc)! - Add an internal source-preserving HTML tokenizer and use it in the shared transform walker. Preserve quoted attribute boundaries, literal less-than signs, unclosed comments, and raw text contexts while retaining existing skip-region behavior.

- [#146](https://github.com/hayatosc/hono-email/pull/146) [`7cf21e5`](https://github.com/hayatosc/hono-email/commit/7cf21e5cbb66a533e8f09e52c0bcf3d82821ba35) Thanks [@hayatosc](https://github.com/hayatosc)! - Require Hono 4.5 or newer, which provides the JSX server rendering entry point used by the core, and verify hono/css against the minimum, development, and latest Hono versions in CI.

- [#134](https://github.com/hayatosc/hono-email/pull/134) [`efa7223`](https://github.com/hayatosc/hono-email/commit/efa72234172c6e5c25b3e80dc8f9eef120f0e521) Thanks [@hayatosc](https://github.com/hayatosc)! - Replace non-null assertions in the widow-prevention transform and harden the Cloudflare Workers email connector to fail with a clear error when the workers payload is missing.

## 0.8.1

### Patch Changes

- [#127](https://github.com/hayatosc/hono-email/pull/127) [`0237e03`](https://github.com/hayatosc/hono-email/commit/0237e037a11175108fa58ed2ab80af2f60fa40ed) Thanks [@hayatosc](https://github.com/hayatosc)! - Validate Cloudflare adapter addresses consistently with other providers and report cc/bcc-only messages accurately.

- [#132](https://github.com/hayatosc/hono-email/pull/132) [`ec9fbb7`](https://github.com/hayatosc/hono-email/commit/ec9fbb747df8fecd3145f949dca0db65fd5951c9) Thanks [@hayatosc](https://github.com/hayatosc)! - Fix strict CSS validation misreading selectors as declarations and prevent three-digit hex expansion from changing CSS id selectors.

- [#128](https://github.com/hayatosc/hono-email/pull/128) [`86d66f3`](https://github.com/hayatosc/hono-email/commit/86d66f371879f9ad4961de7460810c24281f80a9) Thanks [@hayatosc](https://github.com/hayatosc)! - Fix Tailwind inlining so group and peer marker classes render without missing-class errors, CSS rule order is preserved, explicit inline styles win, and warning markers cannot be forged by document content. Markdown element styles no longer override an element's own `style` attribute. Aliased `Tailwind` imports now receive build-time artifact injection.

- [#130](https://github.com/hayatosc/hono-email/pull/130) [`de2fe6c`](https://github.com/hayatosc/hono-email/commit/de2fe6c70511bcf628729a3ee8eaeac0877c7bb1) Thanks [@hayatosc](https://github.com/hayatosc)! - Keep generated MIME headers within RFC line limits, compute the correct DKIM hash for empty bodies, and reject oversized SMTP response buffers. Long custom or attachment header values that cannot be folded below the RFC line limit now fail clearly instead of producing malformed messages.

- [#133](https://github.com/hayatosc/hono-email/pull/133) [`3db0b21`](https://github.com/hayatosc/hono-email/commit/3db0b21a60e1f16ce375b882f0f8a99ec88438f9) Thanks [@hayatosc](https://github.com/hayatosc)! - Preserve whitespace-sensitive HTML in pretty output and retain URLs when converting links with single-quoted or unquoted `href` attributes to plain text.

## 0.8.0

### Patch Changes

- [#121](https://github.com/hayatosc/hono-email/pull/121) [`eabf5c6`](https://github.com/hayatosc/hono-email/commit/eabf5c6679095c9c67a1f6f0196feca0e71ccea0) Thanks [@hayatosc](https://github.com/hayatosc)! - fix(core): move Markdown dependencies to devDependencies to avoid leaking Node.js builtins

  The Markdown rendering pipeline (`unified`, `remark-*`, `rehype-*`) is fully bundled into `dist` at build time, so it does not need to be a runtime dependency. Previously declaring them as `dependencies` caused consumers to transitively install `micromark` → `debug`, which pulls in the Node.js builtins `tty` and `util` (`debug/src/node.js`). This tripped "Unexpected Node.js imports" checks and edge-runtime deployments even though the prebuilt output never referenced those builtins.

  Only `htmlrewriter` remains a runtime dependency because it is imported as an external module (and is runtime/platform agnostic: Node.js, browser, Cloudflare Workers, Deno, Bun). The Markdown deps are now `devDependencies`, so `npm i hono-email` no longer drags `debug`/`tty`/`util` into the consumer dependency graph.

## 0.7.0

### Minor Changes

- [#90](https://github.com/hayatosc/hono-email/pull/90) [`ef66d90`](https://github.com/hayatosc/hono-email/commit/ef66d9032974c5c444dd69b38b176da335014701) Thanks [@hayatosc](https://github.com/hayatosc)! - Support dynamic caniemail.com validation for HTML attributes and image formats in strict mode, and add `warningClients` configuration options.

### Patch Changes

- [#118](https://github.com/hayatosc/hono-email/pull/118) [`d160fdf`](https://github.com/hayatosc/hono-email/commit/d160fdfba6379c2029fb65e48081cf657dd43d5d) Thanks [@hayatosc](https://github.com/hayatosc)! - - Fix HTMLRewriter parsing crash caused by self-closing meta tags in layout components.

  - Fix HTML splitting bug in TOKEN_PATTERN parser when quotes contain `>` characters in Preview relocate logic.
  - Robust case/whitespace-insensitive style property verification in validateStyleTags.
  - Support custom AbortSignal propagation in fetchWithTimeoutAndRetry without overwriting timeouts.
  - Enable HTTP 429 Too Many Requests retry logic and parse Retry-After headers in adapters.
  - Consume and cancel response bodies during retries to prevent connection pinning.
  - Make preventWidows walk through nested inline tags (e.g. `<b>bold</b>`) to join trailing words.
  - Resolve remote and local attachments in parallel using Promise.all during email preparation.
  - Add `--host` option to preview CLI and server to bind to specific interfaces for mobile testing.

- [#119](https://github.com/hayatosc/hono-email/pull/119) [`b8c999a`](https://github.com/hayatosc/hono-email/commit/b8c999a67e1939bcea6a53811ddf91f97cbae394) Thanks [@hayatosc](https://github.com/hayatosc)! - Migrate the codebase to TypeScript 7 (native compiler preview).
  - Add `isolatedDeclarations: true` and `declaration: true` to TSConfigs.
  - Add explicit type annotations to exported components, functions, and command definitions to satisfy isolated declarations requirements.
  - Downgrade TypeScript in `docs` package to `^6.0.3` to avoid Astro check crash on native TypeScript.

## 0.6.2

### Patch Changes

- [#110](https://github.com/hayatosc/hono-email/pull/110) [`517b9a6`](https://github.com/hayatosc/hono-email/commit/517b9a6b81413b2e575220e8a36085b25853eda8) Thanks [@hayatosc](https://github.com/hayatosc)! - bundle css-tree ESM dist to eliminate nodejs_compat requirement on Cloudflare Workers

## 0.6.1

### Patch Changes

- [#96](https://github.com/hayatosc/hono-email/pull/96) [`7787799`](https://github.com/hayatosc/hono-email/commit/778779901f9e8614aafeba64c1399581f8641b5c) Thanks [@hayatosc](https://github.com/hayatosc)! - refactor: extract shared utilities to adapter/utils.ts

- [#102](https://github.com/hayatosc/hono-email/pull/102) [`9de37f3`](https://github.com/hayatosc/hono-email/commit/9de37f39e05575783c10409eaac60d6d1d4b5462) Thanks [@hayatosc](https://github.com/hayatosc)! - test: add Preview component nested JSX test

- [#93](https://github.com/hayatosc/hono-email/pull/93) [`319fd93`](https://github.com/hayatosc/hono-email/commit/319fd93c665238bec10e92711536f77390c7c19d) Thanks [@hayatosc](https://github.com/hayatosc)! - fix: move runtime dependencies from devDependencies to dependencies

- [#109](https://github.com/hayatosc/hono-email/pull/109) [`12cd84a`](https://github.com/hayatosc/hono-email/commit/12cd84a79f7262f8dc1bf08296b6fdadfe396c8e) Thanks [@hayatosc](https://github.com/hayatosc)! - perf(cloudflare): build only the payload requested by the connector kind

- [#101](https://github.com/hayatosc/hono-email/pull/101) [`fef5c4b`](https://github.com/hayatosc/hono-email/commit/fef5c4b3d7c50bb0df650cef6a40f2176d7c3851) Thanks [@hayatosc](https://github.com/hayatosc)! - docs: add security warning for markdown sanitize: false option

- [#108](https://github.com/hayatosc/hono-email/pull/108) [`c08f1b0`](https://github.com/hayatosc/hono-email/commit/c08f1b0a0e84da5bf296a4443b10b1ed92fb27ca) Thanks [@hayatosc](https://github.com/hayatosc)! - feat: introduce LinkButton and deprecate Button alias

- [#108](https://github.com/hayatosc/hono-email/pull/108) [`377ba3c`](https://github.com/hayatosc/hono-email/commit/377ba3c834f48b9d9f8d78ff6087d20d31c4ecb5) Thanks [@hayatosc](https://github.com/hayatosc)! - ci: run Node runtime tests with tsx

- [#99](https://github.com/hayatosc/hono-email/pull/99) [`350078f`](https://github.com/hayatosc/hono-email/commit/350078f60f46b21250e9604269104189cd79572c) Thanks [@hayatosc](https://github.com/hayatosc)! - fix: improve SMTP security and error handling

- [#100](https://github.com/hayatosc/hono-email/pull/100) [`95c305d`](https://github.com/hayatosc/hono-email/commit/95c305d8e5c1f766c18007633661a01fed34a6a7) Thanks [@hayatosc](https://github.com/hayatosc)! - fix: core rendering improvements for preview text, CSS escaping, and pretty print

## 0.6.0

### Minor Changes

- [#53](https://github.com/hayatosc/hono-email/pull/53) [`1912f69`](https://github.com/hayatosc/hono-email/commit/1912f69a36c80e89aa4b2bc8ec25a4032e091346) Thanks [@hayatosc](https://github.com/hayatosc)! - Remove README.md symlinks in packages and replace them with dedicated READMEs pointing to the new documentation site. The root README.md is also reorganized to serve as a high-level overview.

### Patch Changes

- [#50](https://github.com/hayatosc/hono-email/pull/50) [`c3577c4`](https://github.com/hayatosc/hono-email/commit/c3577c4168de4e2c4492cb83c929d058831431ce) Thanks [@hayatosc](https://github.com/hayatosc)! - fix css-tree internal use as esm bundles

## 0.5.1

### Patch Changes

- [#47](https://github.com/hayatosc/hono-email/pull/47) [`b7d154d`](https://github.com/hayatosc/hono-email/commit/b7d154d02df0fd6df164179465078c18d184e871) Thanks [@hayatosc](https://github.com/hayatosc)! - Fix Resend adapter sending `contentId` (camelCase) instead of `content_id` (snake_case) in attachment payloads.

  The Resend API requires `content_id` and `content_type` (snake_case) in attachment objects, matching the shape documented in [resend-openapi](https://github.com/resend/resend-openapi) and the official Node SDK. The previous camelCase field was silently ignored by the API, causing inline image embedding via `cid:` references to silently fail.

  - **Fix:** attachment `contentId` is now correctly sent as `content_id`
  - **Fix:** attachment MIME type is now sent as `content_type` (previously omitted)
  - **Fix:** `ResendErrorResponse.type` removed — the Resend API only returns `name`, not `type`

## 0.5.0

### Minor Changes

- [#37](https://github.com/hayatosc/hono-email/pull/37) [`513c9c6`](https://github.com/hayatosc/hono-email/commit/513c9c65f41438606b22e011cece756a54d35971) Thanks [@hayatosc](https://github.com/hayatosc)! - add changeset
