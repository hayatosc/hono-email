# @hono-email/cli

## 0.12.0

### Patch Changes

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`ecf4098`](https://github.com/hayatosc/hono-email/commit/ecf4098cb108289d595baec5422a425e02d1bd2c) Thanks [@hayatosc](https://github.com/hayatosc)! - `hono-email check` and `hono-email export` now load the email Tailwind plugin the same way `preview` does in `auto` mode, so templates using `<Tailwind>` render instead of failing. A project without `@hono-email/tailwind-plugin` installed works as before.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`a2602fe`](https://github.com/hayatosc/hono-email/commit/a2602fecb695ed8a6bbbdb4e06ad394dd79f7d0f) Thanks [@hayatosc](https://github.com/hayatosc)! - Answer a request with a malformed `Host` header with 400 instead of crashing the preview server.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`25cde0f`](https://github.com/hayatosc/hono-email/commit/25cde0fb5812b061ef683e66867c63ce2e0252e3) Thanks [@hayatosc](https://github.com/hayatosc)! - The preview API now answers `415` to a `POST` that is not `application/json` and `413` to a body over 1 MiB, so a cross-site form or simple request can no longer trigger template renders.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`c4b3fb5`](https://github.com/hayatosc/hono-email/commit/c4b3fb5054d326761732feeb5d11023b99bac129) Thanks [@hayatosc](https://github.com/hayatosc)! - `startPreviewServer` now closes its Vite server when it fails to start, for example when the port is in use, so watchers no longer keep the process alive.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`93f4b3e`](https://github.com/hayatosc/hono-email/commit/93f4b3effb85a5e594729f7eeb3a67502dabf4a3) Thanks [@hayatosc](https://github.com/hayatosc)! - The preview server, when bound to a loopback address (the default), now refuses requests whose `Host` is not `localhost`, a `*.localhost` name or an IP literal on every route, not only those Vite serves. This blocks DNS-rebinding access to `/api` and `/static`. Binding `--host` to another address keeps accepting any host name.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`9ae0084`](https://github.com/hayatosc/hono-email/commit/9ae008430a39004d991b332a31bd13f7191df551) Thanks [@hayatosc](https://github.com/hayatosc)! - Template discovery skips `*.test.*`, `*.spec.*` and `*.stories.*` files, so tests and stories kept next to email templates no longer appear in the preview list or make `check` and `export` fail with "No exported component function found".

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`1f46693`](https://github.com/hayatosc/hono-email/commit/1f46693ff95f4e28ee6b9977fb1690c7e6625ec9) Thanks [@hayatosc](https://github.com/hayatosc)! - Template discovery now warns when two files map to the same template name (such as `foo-bar.tsx` and `FooBar.tsx`), and `export` fails instead of silently overwriting when two templates would write the same output file.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`6963d2f`](https://github.com/hayatosc/hono-email/commit/6963d2f016b3839f22488f3f28a1546c7c505722) Thanks [@hayatosc](https://github.com/hayatosc)! - A component's own `previewProps` property (as used by named-export templates) is now read as the props schema when the module has no `previewProps` export, so its defaults and required fields apply in the preview, `check` and `export`.

## 0.11.0

### Minor Changes

- [#212](https://github.com/hayatosc/hono-email/pull/212) [`955ab3b`](https://github.com/hayatosc/hono-email/commit/955ab3b3a0a8cd27ebcbd3c025e690bd2776e682) Thanks [@hayatosc](https://github.com/hayatosc)! - Add `check` and `export` subcommands to the `hono-email` CLI (plus programmatic `checkTemplates` and `exportTemplates` exports) while keeping backward compatibility when invoked without a subcommand or with `preview`.

- [#212](https://github.com/hayatosc/hono-email/pull/212) [`062245f`](https://github.com/hayatosc/hono-email/commit/062245f48b593690548a14ed723e4658929608c4) Thanks [@hayatosc](https://github.com/hayatosc)! - Serve local static assets from `<dir>/static/*` at `/static/*` in the preview server with configurable `--static-dir` / `staticDir` (or `false` to disable), image/asset MIME types, and path-traversal and symlink containment checks.

- [#212](https://github.com/hayatosc/hono-email/pull/212) [`c744d62`](https://github.com/hayatosc/hono-email/commit/c744d62824d01b3479ab2867d5ad0e18b615c0ad) Thanks [@hayatosc](https://github.com/hayatosc)! - Add an **HTML Source** tab with a **Copy HTML** button, a **Light / Dark** preview color-scheme toggle, and a live HTML UTF-8 byte-size badge (highlighting templates over Gmail's 102 KiB clipping limit) to the preview UI.

- [#218](https://github.com/hayatosc/hono-email/pull/218) [`70636d1`](https://github.com/hayatosc/hono-email/commit/70636d1300df8525178cb37f4e5cb8f7ecce1f6c) Thanks [@hayatosc](https://github.com/hayatosc)! - Rename `@hono-email/preview` to `@hono-email/cli`. The `hono-email` bin and the `preview`, `check`, and `export` subcommands are unchanged.

- [#206](https://github.com/hayatosc/hono-email/pull/206) [`02b05df`](https://github.com/hayatosc/hono-email/commit/02b05df784da93a35ddf0f0b8c06f6f8742a8017) Thanks [@hayatosc](https://github.com/hayatosc)! - Support Hono v5 (`^4.5.0 || ^5.0.0`) alongside Hono v4.5+ in `hono-email` and `@hono-email/cli`.

## 0.10.0

### Minor Changes

- [#176](https://github.com/hayatosc/hono-email/pull/176) [`0cb0780`](https://github.com/hayatosc/hono-email/commit/0cb07809f99822384253fe2b04e497e1502ab080) Thanks [@hayatosc](https://github.com/hayatosc)! - Add email i18n support (`LocaleContext`, `LocaleProvider`, `useLocale()`, `createTranslator()`) with automatic `RenderOptions.locale` injection, and `inlineCidImagesAsDataUrls()` helper to convert inline `cid:...` attachment references into `data:...` URLs for browser previews.

### Patch Changes

- [#178](https://github.com/hayatosc/hono-email/pull/178) [`31983df`](https://github.com/hayatosc/hono-email/commit/31983df18f376f809758689d0855fd65a7c7be09) Thanks [@hayatosc](https://github.com/hayatosc)! - Fix issues in recently added features: Ed25519 DKIM now signs the SHA-256 hash of the header data as RFC 8463 requires; `SmtpTransport` returns a validation receipt instead of throwing for invalid addresses and no longer leaks a pooled connection when a queued send is aborted; `withDeliveryRules` applies suppression and intercept checks to SMTP envelope recipients; `FallbackAdapter` no longer lets errors thrown by `onFallback` break the fallback chain and stops falling back once the send is aborted; header maps (including generated `List-Unsubscribe` headers) merge case-insensitively; single-address parse errors are classified as validation errors; raw MIME messages whose visible `To` is empty but still have Cc, Bcc, or envelope recipients get `To: undisclosed-recipients:;`; and the preview server rejects non-string remote attachment sources and unsafe `contentType` values when inlining `cid:` images.

## 0.9.0

### Minor Changes

- [#136](https://github.com/hayatosc/hono-email/pull/136) [`84087e2`](https://github.com/hayatosc/hono-email/commit/84087e2a5d2659ed9597be51185823b157195427) Thanks [@hayatosc](https://github.com/hayatosc)! - Add `definePreviewProps<Props>()` to check preview form schemas against component props while preserving the existing runtime schema format.

### Patch Changes

- [#149](https://github.com/hayatosc/hono-email/pull/149) [`96f2480`](https://github.com/hayatosc/hono-email/commit/96f2480e68e1f63a4719a6951c2ae69f34b271b1) Thanks [@hayatosc](https://github.com/hayatosc)! - Add a `tailwind` API option (`true`, `false`, or `'auto'`) and `--tailwind on|off|auto` CLI control. Keep automatic detection as the default, exclude generic PostCSS configs, and report a missing email plugin peer from the user's project. Preview now registers only the email Tailwind plugin (requiring version 0.9.0 or later), preserves project theme configuration, and exposes `tailwindcss` as an optional peer for discovery instead of installing host Tailwind Vite CSS processing. The email plugin's dependencies control the compiler version.

  Preserve native Fetch globals when starting the HTTP adapter and select Bun's native HTMLRewriter entry during preview SSR to prevent empty Tailwind render output.

- [#134](https://github.com/hayatosc/hono-email/pull/134) [`efa7223`](https://github.com/hayatosc/hono-email/commit/efa72234172c6e5c25b3e80dc8f9eef120f0e521) Thanks [@hayatosc](https://github.com/hayatosc)! - Refactor the preview API routes to use Hono middleware and centralized error handling. Template lookup, module loading, and component resolution now run once per request in a shared middleware, and unexpected errors are mapped through `app.onError`. Response shapes and status codes are unchanged.

## 0.8.1

### Patch Changes

- [#129](https://github.com/hayatosc/hono-email/pull/129) [`6c5dfc7`](https://github.com/hayatosc/hono-email/commit/6c5dfc75a97d9504c604491ef63170b37d32012b) Thanks [@hayatosc](https://github.com/hayatosc)! - Fix template discovery to ignore dependency and build directories, avoid symlink loops, refresh cached results on template changes, and warn when external symlinks are skipped. The preview UI now updates its template list live, surfaces API errors clearly, supports JSX templates, resolves documented named components with sibling `previewProps` exports, and ignores inherited properties when checking required props.

- [#125](https://github.com/hayatosc/hono-email/pull/125) [`2137954`](https://github.com/hayatosc/hono-email/commit/2137954903bd40977247088d6855104c4b473f9a) Thanks [@hayatosc](https://github.com/hayatosc)! - Update runtime dependencies to pick up security fixes. `@hono/node-server` moves to v2 (fixes the `serve-static` path traversal advisory GHSA-frvp-7c67-39w9), Vite moves to v8, `citty` to 0.2, and `unplugin` to 3.3. `PreviewServerOptions.host` and `.file` now accept an explicit `undefined`.

## 0.8.0

### Minor Changes

- [#124](https://github.com/hayatosc/hono-email/pull/124) [`57ee6b3`](https://github.com/hayatosc/hono-email/commit/57ee6b34e38e4f9ddb117804f89b2a92037b470b) Thanks [@hayatosc](https://github.com/hayatosc)! - Add a `-f, --file <path>` CLI option to `hono-email preview` to explicitly opt in to loading a Vite config file into the preview server. The default remains not loading any config, per the `configFile: false` fix. If the loaded config already registers a Tailwind CSS plugin, the preview server's built-in Tailwind auto-detection is skipped to avoid registering it twice.

### Patch Changes

- [#122](https://github.com/hayatosc/hono-email/pull/122) [`4bbb4fd`](https://github.com/hayatosc/hono-email/commit/4bbb4fd3d1840d01456b592dd3001cd523ed4698) Thanks [@hayatosc](https://github.com/hayatosc)! - Stop the preview server from auto-loading the user's `vite.config.*`. Previously Vite discovered and merged the project's config into the preview server's internal Vite instance, so foreign plugins (e.g. `@cloudflare/vite-plugin`) broke the preview. The preview server now always runs with its own self-contained plugin set (`configFile: false`); settings from the project's Vite config (such as `resolve.alias`) no longer apply to the preview.

## 0.7.0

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

- [#118](https://github.com/hayatosc/hono-email/pull/118) [`ce2c139`](https://github.com/hayatosc/hono-email/commit/ce2c139e63ca9b8fd60161805bb7cce824adcfd4) Thanks [@hayatosc](https://github.com/hayatosc)! - Fix the `@hono-email/tailwind-plugin` dependency issue in `@hono-email/preview` by declaring it as an optional peerDependency and adding clean error handling if import fails at runtime.

- [#119](https://github.com/hayatosc/hono-email/pull/119) [`b8c999a`](https://github.com/hayatosc/hono-email/commit/b8c999a67e1939bcea6a53811ddf91f97cbae394) Thanks [@hayatosc](https://github.com/hayatosc)! - Migrate the codebase to TypeScript 7 (native compiler preview).
  - Add `isolatedDeclarations: true` and `declaration: true` to TSConfigs.
  - Add explicit type annotations to exported components, functions, and command definitions to satisfy isolated declarations requirements.
  - Downgrade TypeScript in `docs` package to `^6.0.3` to avoid Astro check crash on native TypeScript.

## 0.6.2

## 0.6.1

### Patch Changes

- [#107](https://github.com/hayatosc/hono-email/pull/107) [`a17d480`](https://github.com/hayatosc/hono-email/commit/a17d480757bf24a50445a0e323bf102a8da76234) Thanks [@hayatosc](https://github.com/hayatosc)! - fix: make prepareClientHtml replacement more robust

- [#106](https://github.com/hayatosc/hono-email/pull/106) [`caaa824`](https://github.com/hayatosc/hono-email/commit/caaa824ea808f78cdc4caeb3cc0943c7f258d662) Thanks [@hayatosc](https://github.com/hayatosc)! - fix: require previewProps marker for named email component exports

- [#105](https://github.com/hayatosc/hono-email/pull/105) [`e1f00f6`](https://github.com/hayatosc/hono-email/commit/e1f00f6eb08189dac2c86d3beec369a2515931e6) Thanks [@hayatosc](https://github.com/hayatosc)! - fix: respect prefers-reduced-motion in preview client styles

- [#98](https://github.com/hayatosc/hono-email/pull/98) [`227a1bc`](https://github.com/hayatosc/hono-email/commit/227a1bc8df6a1b460e7eebd85517c6569ef62abc) Thanks [@hayatosc](https://github.com/hayatosc)! - fix: multiple stability and error handling improvements in preview server

## 0.6.0

### Minor Changes

- [#53](https://github.com/hayatosc/hono-email/pull/53) [`1912f69`](https://github.com/hayatosc/hono-email/commit/1912f69a36c80e89aa4b2bc8ec25a4032e091346) Thanks [@hayatosc](https://github.com/hayatosc)! - Remove README.md symlinks in packages and replace them with dedicated READMEs pointing to the new documentation site. The root README.md is also reorganized to serve as a high-level overview.

### Patch Changes

- [#50](https://github.com/hayatosc/hono-email/pull/50) [`c3577c4`](https://github.com/hayatosc/hono-email/commit/c3577c4168de4e2c4492cb83c929d058831431ce) Thanks [@hayatosc](https://github.com/hayatosc)! - fix css-tree internal use as esm bundles

## 0.5.1

### Patch Changes

- [#45](https://github.com/hayatosc/hono-email/pull/45) [`abfbb08`](https://github.com/hayatosc/hono-email/commit/abfbb08a654d247279f96dec37c9d40fc96682ea) Thanks [@hayatosc](https://github.com/hayatosc)! - Rename the CLI and fix the binary, and stop shipping raw `.tsx` sources.
  - **Breaking:** the CLI is now `hono-email preview` (a `preview` subcommand of the `hono-email` bin) instead of the standalone `hono-email-preview` command. Update scripts to `npx hono-email preview --dir ./emails`.
  - Emit the `#!/usr/bin/env node` shebang from the CLI source so the published bin is executable, and replace the `import.meta.main` guard (only defined on Node 24.2+) with a `realpathSync`-based check that runs on all supported Node versions.
  - Pre-bundle the browser preview UI with Vite into `dist/client` instead of copying raw `.tsx` files. The published package now serves compiled assets, and template live-reload is delivered over a Server-Sent Events channel (`/__live`) rather than Vite's `import.meta.hot`, which is unavailable in the compiled client.

## 0.5.0

### Minor Changes

- [#37](https://github.com/hayatosc/hono-email/pull/37) [`513c9c6`](https://github.com/hayatosc/hono-email/commit/513c9c65f41438606b22e011cece756a54d35971) Thanks [@hayatosc](https://github.com/hayatosc)! - add changeset

- [#39](https://github.com/hayatosc/hono-email/pull/39) [`e21d6fb`](https://github.com/hayatosc/hono-email/commit/e21d6fbd9c959df6c5a974d7cb894b2cfaf70ec0) Thanks [@hayatosc](https://github.com/hayatosc)! - Add structured props editing to the preview form. `previewProps` now supports
  `multiline: true` to edit string props in a textarea, and `item` to describe the
  fields of an object array so each element is edited with add/remove controls
  instead of a single text box. Object arrays and multiline strings no longer break
  the rendered preview when edited.

### Patch Changes

- [#42](https://github.com/hayatosc/hono-email/pull/42) [`2490c16`](https://github.com/hayatosc/hono-email/commit/2490c1634b17cf0ef7c550342726985b9af5d6e0) Thanks [@hayatosc](https://github.com/hayatosc)! - Drive template hot-reload through Vite's Environment API module graph. Editing a shared component imported by a template (outside the templates directory) now refreshes the preview, which the previous `templateDir`-only file check missed.
