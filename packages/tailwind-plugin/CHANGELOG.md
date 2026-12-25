# @hono-email/tailwind-plugin

## 1.0.0

### Major Changes

- [#222](https://github.com/hayatosc/hono-email/pull/222) [`081376e`](https://github.com/hayatosc/hono-email/commit/081376ec6e0c0e131d71da421b06fac62ac56476) Thanks [@hayatosc](https://github.com/hayatosc)! - Replace `css-tree` and `htmlrewriter` with email-specific CSS parsing and HTML rewriting. Markdown loads on demand and retains GFM and default sanitization. Deployments no longer need the `htmlrewriter` WebAssembly asset.

  Upgrade the core, Tailwind plugin and CLI together and rebuild generated CSS artifacts. When classes conflict, stylesheet order now determines the winner rather than the order of the HTML class attribute. Strict validation also rejects previously missed escaped declarations and encoded URLs. Review templates that relied on class order or passed these values through validation.

### Patch Changes

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`a9ce398`](https://github.com/hayatosc/hono-email/commit/a9ce3983208b3345cddad2f8799c63fed33e980e) Thanks [@hayatosc](https://github.com/hayatosc)! - The plugin now recompiles Tailwind artifacts only when a changed file is one Tailwind scanned, a config input, or a new source file in a scanned directory. Changes to logs, lockfiles, images and similar files no longer trigger full recompiles and preview reloads.

- [#220](https://github.com/hayatosc/hono-email/pull/220) [`0553971`](https://github.com/hayatosc/hono-email/commit/05539716da42092d0ab6f3a43ee3eca73f4b363b) Thanks [@hayatosc](https://github.com/hayatosc)! - The plugin now injects the Tailwind artifact when `Tailwind` is imported alongside a default import (`import Email, { Tailwind } from 'hono-email'`) or through a namespace import used as `<Email.Tailwind>`.
- Updated dependencies [[`c4848c0`](https://github.com/hayatosc/hono-email/commit/c4848c09a75de2bcdbc77c52d617e45f93ebde9d), [`499e7d0`](https://github.com/hayatosc/hono-email/commit/499e7d0076d29055ecf370d5c5fd86c5f833e2ea), [`169e284`](https://github.com/hayatosc/hono-email/commit/169e284442cfd095433b9500c1eb3a555ca1b528), [`2cc36ef`](https://github.com/hayatosc/hono-email/commit/2cc36ef48b3890babf0dce6f958a47bf2f385630), [`51e63c0`](https://github.com/hayatosc/hono-email/commit/51e63c0c629532b365c09afbddd9864879d82836), [`26f2d16`](https://github.com/hayatosc/hono-email/commit/26f2d160d9fd7afe158e27f173915796d5e1a9af), [`2c2b832`](https://github.com/hayatosc/hono-email/commit/2c2b8322c6bc8c9d3464faeec1a983b018ff66b9), [`f3bc775`](https://github.com/hayatosc/hono-email/commit/f3bc775d17e4e2fac5ad112e2cee00c0b3fdfc9e), [`ab24843`](https://github.com/hayatosc/hono-email/commit/ab24843f425d79a0a1e002c15fdf404b0d1f87c0), [`04e1d3a`](https://github.com/hayatosc/hono-email/commit/04e1d3a6098fe9b6dafa5b63503cbdab271f362b), [`9c312ed`](https://github.com/hayatosc/hono-email/commit/9c312ed928133240709f223a4c8990dd5adb8f78), [`7306d97`](https://github.com/hayatosc/hono-email/commit/7306d97ef7f991e338613d7f80fae795b279a651), [`087368e`](https://github.com/hayatosc/hono-email/commit/087368e3d5f5da66c8c5d6a62b6e61943106800a), [`415cbb9`](https://github.com/hayatosc/hono-email/commit/415cbb92cf9e18cd1a331d5907f6559fd878b391), [`e2509de`](https://github.com/hayatosc/hono-email/commit/e2509dea19c62351640eeeadfea156b8a5e7bfa4), [`e44826e`](https://github.com/hayatosc/hono-email/commit/e44826e17d64b55d43a1fe69de58a1c83a1f27f1), [`b8db3b2`](https://github.com/hayatosc/hono-email/commit/b8db3b27921d2e6cabc7839368b60a0a1c5de35a), [`39e532e`](https://github.com/hayatosc/hono-email/commit/39e532ef3979cee34c8763fb81b9df3952afd352), [`8a6e372`](https://github.com/hayatosc/hono-email/commit/8a6e3721305bccd9111eb7e69e92d9d0d3222934), [`84bbc72`](https://github.com/hayatosc/hono-email/commit/84bbc72b4452090de572fa06912d45fc06c18fed), [`459c950`](https://github.com/hayatosc/hono-email/commit/459c9509a1d85badf11f80fd07bcf368907054bb), [`f5f5a2a`](https://github.com/hayatosc/hono-email/commit/f5f5a2a501658d32229fb72ec8ae60de244afe8e), [`eecef63`](https://github.com/hayatosc/hono-email/commit/eecef63ea6af25ba492afc10033ac836711ba2c0), [`a993ae6`](https://github.com/hayatosc/hono-email/commit/a993ae63424d36538627a264ff6ff6c9dd6ada51), [`45913ff`](https://github.com/hayatosc/hono-email/commit/45913ff9bcf47d5e3576204803b53f9a2b6cab82), [`9a2c427`](https://github.com/hayatosc/hono-email/commit/9a2c427d66a8990754b4aa3c097c9fb55ea29e5f), [`8ed003f`](https://github.com/hayatosc/hono-email/commit/8ed003f404efd9f09a50d1809a226b16e22fff52), [`b8314ec`](https://github.com/hayatosc/hono-email/commit/b8314ec7433a4a105985d95b8e6553289684600d), [`081376e`](https://github.com/hayatosc/hono-email/commit/081376ec6e0c0e131d71da421b06fac62ac56476), [`4eb331b`](https://github.com/hayatosc/hono-email/commit/4eb331b6eaf9dcfbfd5351be71d6ffbb4c57a7b2), [`ca18ad6`](https://github.com/hayatosc/hono-email/commit/ca18ad6a85eebba1cad951ff43ed08083006a66a), [`2be5cb2`](https://github.com/hayatosc/hono-email/commit/2be5cb2fbd4877017211f598d1dd45c990552b04), [`87240ef`](https://github.com/hayatosc/hono-email/commit/87240ef05984cd97fd166660232b4917b3c15e98), [`c78a603`](https://github.com/hayatosc/hono-email/commit/c78a603a2293f4d6e13e7ea540b93bc7d005f022), [`67ba82a`](https://github.com/hayatosc/hono-email/commit/67ba82a5e1287a25aa6bd08c4ac9eae391967dca), [`67ba76b`](https://github.com/hayatosc/hono-email/commit/67ba76bf0876eb7e33c61f42eeb5dd5219544c4d), [`7091761`](https://github.com/hayatosc/hono-email/commit/7091761bb501759f411fd60c5f7f6af975d4727b), [`2f3baa5`](https://github.com/hayatosc/hono-email/commit/2f3baa5e1b13830cf6c2e1e88a8d4623e9b9d233), [`30131fb`](https://github.com/hayatosc/hono-email/commit/30131fb3c935acc4cb708661c23652d539871d46), [`d441873`](https://github.com/hayatosc/hono-email/commit/d4418739430e751c2b7c71952414f230cbee723b), [`3ce3168`](https://github.com/hayatosc/hono-email/commit/3ce3168a8d75ea5d166c018cd4ffe03a7f954923), [`34de771`](https://github.com/hayatosc/hono-email/commit/34de7715d99e100bce6617dad6391de7f8a0233a), [`5b1f6b3`](https://github.com/hayatosc/hono-email/commit/5b1f6b3f150949c1348fb6cbd2ca08f252a4ba8c), [`7645376`](https://github.com/hayatosc/hono-email/commit/764537692a228ff80c089bb9ea0fb2f88f798eef), [`bd81c1e`](https://github.com/hayatosc/hono-email/commit/bd81c1e7cf39388eaf8de9576825aab8841b5ae2), [`6b8b439`](https://github.com/hayatosc/hono-email/commit/6b8b4391eadc884be21bbfee9ef321f2d6881cc0), [`13b62a2`](https://github.com/hayatosc/hono-email/commit/13b62a2d0c597dacdfc6bbb87471b9712775fcbd), [`0468a3d`](https://github.com/hayatosc/hono-email/commit/0468a3d54aafa3344b844f17ca88496286c0ebf1), [`ddb9c39`](https://github.com/hayatosc/hono-email/commit/ddb9c39ba49e60013255e118bdde69f4f8a389e7), [`53dcbce`](https://github.com/hayatosc/hono-email/commit/53dcbce6a3b6dc0d0869a1de335dcdb249204917), [`c279201`](https://github.com/hayatosc/hono-email/commit/c2792019151dfca6b92e8ef96e2dae8185394486), [`e9a0415`](https://github.com/hayatosc/hono-email/commit/e9a0415cb4ca478507eb7d7f6610c7f2bb2b0f76), [`b21bee3`](https://github.com/hayatosc/hono-email/commit/b21bee303360cb2c52f19981d7b71ef508560a04), [`35523fd`](https://github.com/hayatosc/hono-email/commit/35523fdb89f00018a6508525ab6f3e9e6af5069a), [`3ee83bc`](https://github.com/hayatosc/hono-email/commit/3ee83bcd76e0b442f705cd396f31d13ce5dc7c10), [`78f49d8`](https://github.com/hayatosc/hono-email/commit/78f49d8f2bc31582e5ef6e208886d151402185ba), [`a78f81e`](https://github.com/hayatosc/hono-email/commit/a78f81e2158e71b4735c1f20f60bf64416bf70a3), [`0a51221`](https://github.com/hayatosc/hono-email/commit/0a51221ab66feedea075625ad91a0eebe1cb35a5), [`396e352`](https://github.com/hayatosc/hono-email/commit/396e35232fd0de21b45ebc248e61270cd259a550), [`0f16b79`](https://github.com/hayatosc/hono-email/commit/0f16b79b7d8b05e272612606f8fc1f7935fd1957), [`a1b010f`](https://github.com/hayatosc/hono-email/commit/a1b010f501172c7ea4d670a039c7ef8df1a10f88), [`84b186d`](https://github.com/hayatosc/hono-email/commit/84b186d2411adf959722946a63372fea30005dc4), [`27f31ae`](https://github.com/hayatosc/hono-email/commit/27f31aee9f86f321fff604f9518b54f628e509a0), [`0f2fce4`](https://github.com/hayatosc/hono-email/commit/0f2fce45a6f25f295c9dada739502651eb8c7f78), [`893d2b4`](https://github.com/hayatosc/hono-email/commit/893d2b46e0b49fe50e961fd6f614d381886322e1), [`d608f4d`](https://github.com/hayatosc/hono-email/commit/d608f4d92370315f0732b72f92121eb9b7ed7615), [`60c8b61`](https://github.com/hayatosc/hono-email/commit/60c8b61b3dbdd66e2467a981fd4abf5cc2de6ae7), [`2015ef0`](https://github.com/hayatosc/hono-email/commit/2015ef0243616da94ea9561eadf6949a58bea2bb), [`3566a7c`](https://github.com/hayatosc/hono-email/commit/3566a7c4c7f85fc280d269c100a343ed29d0235b), [`bd4d19c`](https://github.com/hayatosc/hono-email/commit/bd4d19cf180e3018fcce2cf118dd93431946f305), [`58a080a`](https://github.com/hayatosc/hono-email/commit/58a080a37f7525da62f2bc853b67d26950ef594a), [`0423ada`](https://github.com/hayatosc/hono-email/commit/0423ada46038aa5dcab9c77b6f13de76390d7a63), [`82a715a`](https://github.com/hayatosc/hono-email/commit/82a715afbe5ebe2df68b21ca51d60344d862f833), [`f9dd221`](https://github.com/hayatosc/hono-email/commit/f9dd22149a685f0a9b56271cb80ea9907d15b2a5), [`f7ff220`](https://github.com/hayatosc/hono-email/commit/f7ff22018d2c72fb86cbc678c5ebaf4706508f3b), [`e44d895`](https://github.com/hayatosc/hono-email/commit/e44d8953c5d282faf339ce5dc72ce3b774f05e85), [`c6dbbeb`](https://github.com/hayatosc/hono-email/commit/c6dbbebc6a665349de3fcc2a97e3dfeff0024fd3), [`89f41b1`](https://github.com/hayatosc/hono-email/commit/89f41b1d4c426467662c291d1c0310482080411a), [`a7f00ac`](https://github.com/hayatosc/hono-email/commit/a7f00ac215f7c0a622549008ba13644f17a941bf), [`3c95b23`](https://github.com/hayatosc/hono-email/commit/3c95b23f07e561721bb5d2c35bae404802dc2d5a), [`41f195f`](https://github.com/hayatosc/hono-email/commit/41f195f755ec8eef0e009f4daa7597e1da910519), [`4458716`](https://github.com/hayatosc/hono-email/commit/44587168ad0da21f87c4203d0961960c1932ad65), [`066257a`](https://github.com/hayatosc/hono-email/commit/066257ac82d62fc9d5cae2a47833a29560d658e7), [`d11ffaa`](https://github.com/hayatosc/hono-email/commit/d11ffaa4282878c8e049992d20288684b9c9d4b0), [`0f23cdc`](https://github.com/hayatosc/hono-email/commit/0f23cdc7c4aa6d441c18d9b299270eb44f60616a), [`fd3dddb`](https://github.com/hayatosc/hono-email/commit/fd3dddb20230b36ae0b499cd046cf200172bf1fa), [`d75d863`](https://github.com/hayatosc/hono-email/commit/d75d863cdb4bb1b82ca2e9f641c4fe3ba47615f5)]:
  - hono-email@1.0.0

## 0.11.0

No changes in this release.

## 0.10.0

No changes in this release.

## 0.9.0

### Minor Changes

- [#149](https://github.com/hayatosc/hono-email/pull/149) [`a32bba1`](https://github.com/hayatosc/hono-email/commit/a32bba1206b70844afdb0ecd4f3e5adcb2a5968c) Thanks [@hayatosc](https://github.com/hayatosc)! - Compile Tailwind CSS with the Node compiler and candidate scanner at build time, then inject serialized artifacts instead of relying on host CSS `?inline` support or runtime artifact building. Preserve the runtime artifact format, custom CSS, config dependencies, safelists, and automatic source discovery across all eight bundler integrations. Invalidate compiler caches and artifact modules for watch builds and Vite development updates.

  The low-level `buildPerFileArtifactModule` helper is now asynchronous and accepts compilation options. The deprecated `runtimeModuleSpecifier` option is retained but no longer generates a runtime import.

## 0.8.1

### Patch Changes

- [#128](https://github.com/hayatosc/hono-email/pull/128) [`86d66f3`](https://github.com/hayatosc/hono-email/commit/86d66f371879f9ad4961de7460810c24281f80a9) Thanks [@hayatosc](https://github.com/hayatosc)! - Fix Tailwind inlining so group and peer marker classes render without missing-class errors, CSS rule order is preserved, explicit inline styles win, and warning markers cannot be forged by document content. Markdown element styles no longer override an element's own `style` attribute. Aliased `Tailwind` imports now receive build-time artifact injection.

- [#125](https://github.com/hayatosc/hono-email/pull/125) [`2137954`](https://github.com/hayatosc/hono-email/commit/2137954903bd40977247088d6855104c4b473f9a) Thanks [@hayatosc](https://github.com/hayatosc)! - Update runtime dependencies to pick up security fixes. `@hono/node-server` moves to v2 (fixes the `serve-static` path traversal advisory GHSA-frvp-7c67-39w9), Vite moves to v8, `citty` to 0.2, and `unplugin` to 3.3. `PreviewServerOptions.host` and `.file` now accept an explicit `undefined`.

## 0.8.0

## 0.7.0

### Patch Changes

- [#119](https://github.com/hayatosc/hono-email/pull/119) [`b8c999a`](https://github.com/hayatosc/hono-email/commit/b8c999a67e1939bcea6a53811ddf91f97cbae394) Thanks [@hayatosc](https://github.com/hayatosc)! - Migrate the codebase to TypeScript 7 (native compiler preview).
  - Add `isolatedDeclarations: true` and `declaration: true` to TSConfigs.
  - Add explicit type annotations to exported components, functions, and command definitions to satisfy isolated declarations requirements.
  - Downgrade TypeScript in `docs` package to `^6.0.3` to avoid Astro check crash on native TypeScript.

## 0.6.2

### Patch Changes

- [#113](https://github.com/hayatosc/hono-email/pull/113) [`ebd6c61`](https://github.com/hayatosc/hono-email/commit/ebd6c61d7181491f3310621dff50027599f6751a) Thanks [@hayatosc](https://github.com/hayatosc)! - fix incomplete sanitization (backslash and double quotes escaping) for `@config` and `@source` paths in the CSS module builder

## 0.6.1

### Patch Changes

- [#97](https://github.com/hayatosc/hono-email/pull/97) [`0643326`](https://github.com/hayatosc/hono-email/commit/0643326cc9151f0b400fd1da7cca7a2700a255bc) Thanks [@hayatosc](https://github.com/hayatosc)! - fix: multiple regex and error handling issues in tailwind-plugin

## 0.6.0

### Minor Changes

- [#53](https://github.com/hayatosc/hono-email/pull/53) [`1912f69`](https://github.com/hayatosc/hono-email/commit/1912f69a36c80e89aa4b2bc8ec25a4032e091346) Thanks [@hayatosc](https://github.com/hayatosc)! - Remove README.md symlinks in packages and replace them with dedicated READMEs pointing to the new documentation site. The root README.md is also reorganized to serve as a high-level overview.

### Patch Changes

- [#50](https://github.com/hayatosc/hono-email/pull/50) [`c3577c4`](https://github.com/hayatosc/hono-email/commit/c3577c4168de4e2c4492cb83c929d058831431ce) Thanks [@hayatosc](https://github.com/hayatosc)! - fix css-tree internal use as esm bundles

## 0.5.1

## 0.5.0

### Minor Changes

- [#37](https://github.com/hayatosc/hono-email/pull/37) [`513c9c6`](https://github.com/hayatosc/hono-email/commit/513c9c65f41438606b22e011cece756a54d35971) Thanks [@hayatosc](https://github.com/hayatosc)! - add changeset
