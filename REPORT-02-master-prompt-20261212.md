# Report: master prompt (2026-12-13)

The README's own hello-world printed three warnings from the library's own components, and its plain text started with `Welcome\n\nWELCOME`. That is the core promise, "correct email out of the box", failing on the first page. Fixing that slice end to end came first.

## Sources read

- Local transcripts: only this session exists for this repo (`~/.claude/projects/*hono-email*`). The original checkout and the ablation folders hold empty memory directories.
- GitHub, read-only: all 56 issues and 155 PRs, newest first. All issues are closed. 135 PRs are by the owner.
- Docs, README, AGENTS/CONTRIBUTING, and commit history.

The issues fall into three batches:

- 2026-12-09 (5 issues): parity with React Email / JSX Email. Preview UI, `check`/`export` CLI, `/static`, Gmail 102 KB clip warning, VML button.
- 2026-11-06 (11 issues): parity with `@nestjs/mail`. Mailer, `defineMail`, telemetry, delivery rules, fallback, idempotency, test adapters, XOAUTH2, RSET, retry/abort, structured errors.
- 2026-06-29 (35 issues): a severity-tagged bug audit. Plus 3 plain-text bugs on 2026-05-29.

## 1. Real intent (north star)

You want to write an email once in `hono/jsx` and have it come out right in every real inbox: correct HTML, matching plain text, no surprises. You also want to send it from wherever a Hono app runs, Workers first, without the library ever sending a message twice or failing silently.

The parity checklists ("React Email has X", "`@nestjs/mail` has Y") point at the vibe, "a serious, complete tool". They are not the goal. Recency says the last batch was about developer feedback (preview, check, size warnings): you want to _see_ that an email is right before it ships.

## 2. Top 5 big-picture things to question (ranked)

1. **The validator disagrees with the library's own components.** `Button` emits `target` and an `<i hidden>`; `Preview` emits `opacity`. The README hello-world warns 3 times, so `onWarning: 'error'` (the recommended CI gate) fails on hello-world. Proven by running the README code.
2. **Core is half transport framework.** 8,387 of 16,011 core source lines (52%) are adapters, plus `mailer.ts` (505), `telemetry.ts` (221) and `adapter/rules.ts` (264), mostly from the November parity batch. The README says core "focuses on rendering". No usage data shows anyone uses `defineMail`, diagnostics channels, `intercept`/`suppress`, or `FallbackAdapter`. Guessed, not proven: most of it is unused.
3. **Nothing proves rendering in real clients.** Strict mode checks against caniemail data, which is a proxy. There are no Litmus or Email-on-Acid screenshots and no rendered-client fixtures. Several audit findings (shadows vanish, component defaults beat Tailwind classes, `pretty` changes visible text) are visual bugs that only that kind of check would catch.
4. **The retry policy contradicts the delivery principle.** The formal model and SMTP say "unconfirmed ⇒ do not resend". HTTP adapters retry a POST after a timeout with no idempotency key and mark it `permanent: false`, so `FallbackAdapter` resends (audit A4). Fixing it costs failover on genuine outages, so this is your call.
5. **"Lightweight" is not true for Workers.** A render-only import bundles to 437 KB minified from the published `dist` (334 KB from source). `css-tree` alone is 190 KB (57%). The published `dist` puts everything in one 1.4 MB chunk, which defeats tree-shaking.

## 3. Gap list

**Missing**

- A visual or real-client check of output.
- A hello-world test: something that fails CI when the README example warns.
- Usage evidence for the November framework features.

**We think we have it, but we don't**

- "Zero-config correct output": the defaults warn (item 1).
- "Lightweight" (item 5).
- "Never resends unconfirmed": not true for HTTP timeouts (item 4).

**Should be good, but is bad**

- Plain text: `<title>` leaks in; table cells and list items run together (audit C10).
- The README teaches the deprecated `Button`.

**Blind spots**

- Four HTTP adapters each carry a copy of the same 70-line send skeleton (Resend, SendGrid, Postmark, Mailgun), so a fix lands in one and drifts in the others.
- `docs/` examples are not type-checked. Audit D7–D10 found five broken ones.

## 4. Five options, low to high variance

1. **Polish.** Make the defaults pass strict mode, fix plain text, fix the README. A day.
2. **Polish + dedupe.** Option 1 plus collapsing the HTTP adapters into one skeleton with two functions per provider (build request, read response). About −250 lines.
3. **Split the transport framework out.** `hono-email` = render + components; `hono-email-send` (or `@hono-email/send`) = adapters, mailer, rules, telemetry. Core drops about 50% of its lines, and its README promise becomes true.
4. **Replace `css-tree`** with a small declaration parser for inlining and validation. Render-only bundle 334 KB → about 150 KB (guess). High risk: CSS parsing edge cases.
5. **Crazy: drop the transport layer.** Render returns `{ html, text }`; sending is one `fetch` in user code, with docs recipes per provider. Deletes about 10,000 lines (source plus tests). It kills SMTP, which some users need.

**Pick: 1 now, 2 next, 3 as the structural decision for you.** Option 1 is the 10% that decides whether the library feels right; it costs little and is fully provable. Option 2 is pure simplification with existing tests as a net. Option 3 is the real "10x simpler" move, but it is a package/API decision.

## 5. Simplification plan with numbers

| Step                                          | Before                       | After (target)                         | Status   |
| --------------------------------------------- | ---------------------------- | -------------------------------------- | -------- |
| Hello-world warnings (README example)         | 3                            | 0                                      | done, §8 |
| Hello-world plain-text lines that are wrong   | 1 (`Welcome` from `<title>`) | 0                                      | done, §8 |
| HTTP adapter send skeletons                   | 4 copies                     | 1                                      | done, §8 |
| Core source lines in transport/framework code | 8,387 + 990                  | unchanged until you decide on option 3 | question |

## 6. Obvious checks run

| Check                                                      | Result                                                   | Proven / guessed              |
| ---------------------------------------------------------- | -------------------------------------------------------- | ----------------------------- |
| README Quick Start runs as a consumer of the built package | runs; 3 warnings; plain text starts `Welcome\n\nWELCOME` | proven (ran it)               |
| Render-only bundle size                                    | 437 KB (published dist), 334 KB (source)                 | proven (`bun build --minify`) |
| What dominates that bundle                                 | css-tree 190 KB, hono 32 KB, character-entities 30 KB    | proven (metafile)             |
| Do the 4 HTTP adapters share the send skeleton?            | same 9 calls in the same order in all 4                  | proven (grep)                 |
| Are the November framework features used?                  | no data                                                  | not known                     |
| Real-client rendering                                      | never checked                                            | not known                     |

## 7. Questions for you (I went ahead with my recommendation on each)

1. Drop the default `target="_blank"` on `Link`/`LinkButton`? Clients ignore it (Gmail adds its own) and it fails strict mode. **Went ahead: yes.**
2. Skip CSS validation inside the hidden `<Preview>` block? It is never displayed, so support gaps there cannot affect rendering. **Went ahead: yes.**
3. HTTP POST after a timeout: stop resending (no duplicates, loses failover) or keep failover (possible duplicates)? **Not changed; your call** (audit A4).
4. Split transport out of core (option 3)? **Not done; package/API decision.**
5. Delete November features with no evidence of use (`defineMail`, diagnostics channels, `intercept`/`suppress`)? **Not done; needs usage data I don't have.**

Or should I just go ahead and fix everything? Per the rules for this run the answer is yes: below is what was done.

## 8. What was done

Every commit passed format, lint (which includes build), typecheck and tests. Behavior was locked by a test before each change.

1. **Hello-world is clean.** I wrote a goal test first: it renders the README welcome email with `onWarning: 'error'` and checks the exact plain text. It failed with 3 warnings. Four separate causes were each fixed in their own commit:
   - 4eb331b: removed the no-op `hidden` on `LinkButton`'s Outlook-only spacers.
   - ca18ad6: `Link`/`LinkButton` no longer default to `target="_blank"` (minor changeset; docs updated).
   - f9dd221 and 82a715a: the hidden `<Preview>` container no longer reports client-support warnings. An automated security review pointed out that the first version let any element bypass strict _errors_ by setting `data-hono-email-preview`. I confirmed that with a failing test and narrowed the change to warnings only.
   - 3c95b23: plain text leaves out `<head>`/`<title>`. This commit also adds the goal test.
2. **The README and docs teach `LinkButton`**, not the deprecated `Button` (7c53951; 7 files).
3. **One HTTP send path** (59ec8b7). Resend, SendGrid, Postmark and Mailgun now supply only `buildRequest` and `readResponse` to `adapter/http-provider.ts`.
   - Source lines: −309 in the four adapters, +165 for the shared module, net −144.
   - The send skeleton went from 4 copies to 1.
   - The existing 516 adapter tests, including the Quint model checks, passed unchanged; 4 new tests cover the shared path. The Node and Bun runtime suites pass.

**Proof, end to end:** I re-ran the README Quick Start as a consumer of the freshly built package, with `onWarning: 'error'`. Output: `warnings: []` and the plain text `"WELCOME\n\nThanks for signing up.\n\nGet started (https://example.com/start)"`. Before: 3 warnings, and the text started with `Welcome\n\nWELCOME`.

Tests: 1,259 → 1,270 passing, 0 failing.

## 9. Not verified / not done

- **No real-client rendering was checked.** Removing `target`, and leaving `opacity: 0` on `Preview`, are judged from caniemail data, not screenshots.
- **The `Preview` hiding styles are unchanged.** Only the validator's warnings about them are suppressed.
- **Questions 3–5 (HTTP retry policy, splitting transport out of core, deleting unused framework features) are left for you.** They change public behavior or packaging, and I have no usage data.
- **The bundle size (item 5 of §2) was measured but not reduced.** Replacing `css-tree` or fixing the single 1.4 MB `dist` chunk is the next simplification with a clear number attached.
- **Recency-weighted intent comes almost entirely from GitHub issues.** No earlier chat transcripts for this repo exist on this machine.

## 10. Follow-up session (2026-12-13)

The scope was four tasks, and three decisions were held back: `target="_blank"`, resending after a timeout, and splitting out transport. Dependency removal and bundle rebuilds were also left untouched. Every commit passed format, lint (which includes build), typecheck and tests. 25 commits.

| Measure                                               | Before | After                                                  |
| ----------------------------------------------------- | ------ | ------------------------------------------------------ |
| Modules on the untested allowlist                     | 33     | 6                                                      |
| Passing tests (`bun run test`)                        | 1,270  | 1,317 (0 failing)                                      |
| Runtime suites passing (Node/Bun/Deno/Cloudflare/SES) | 5 of 5 | 5 of 5 (Node 6 → 7 tests)                              |
| Audit round 2 findings                                | —      | 19: 13 fixed, 2 partly, 2 held, 1 accepted, 1 deferred |

1. **Untested modules (33 → 6).**
   - 14 modules got new behavior tests: attribute parsing, warning markers, Tailwind boundaries, the preview renderer, caniemail ratios and data shape, CSS declaration offsets, the Cloudflare REST connector, and the CLI runner.
   - 13 modules were already tested, but the check only matched file names. It now also counts:
     - a same-folder test that imports the module's values;
     - a `runtime-tests/` suite that imports it;
     - a test of a pure `export *` barrel.
   - Each rule has its own policy test.
   - The bundler entry test now checks each bundler's hook shape, not just `typeof function`.
   - Left on the list: the 4 browser preview UI files (they need a DOM test setup), plus `cli/src/index.ts` and `tailwind/css.ts`, which only re-export.
2. **Fixes from the audit, each with a test that failed before the fix.**
   - Two regressions introduced earlier on this branch:
     - The Node SMTP connector crashed the process with an uncaught EPIPE when writing after the server's FIN (0468a3d).
     - Plain text came out empty when `</head>` was omitted (89f41b1).
   - New fixes:
     - A Cloudflare 2xx response with an unreadable body caused a duplicate send through fallback (2c2b832).
     - `sendEmail` threw after delivery; invalid recipients are now rejected before sending (78f49d8).
     - Suppression lists missed IDN and `Name <addr>` entries (3ee83bc).
     - i18n locale lookups matched `Object.prototype` members (45913ff).
     - Data URIs with non-UTF-8 percent escapes were rejected (415cbb9).
     - DKIM did not fold the signature header and dropped oversigned names from `h=`; this is now verified against an independent RFC 6376 verifier (e44826e).
     - A per-send `unsubscribe` lost to Mailer default headers (2be5cb2).
     - Markdown fragment links (67ba76b).
     - The lint script crashed on unstaged deletions and misread `src/plan` folders (c2cc79e).
     - A TLS socket that finished its handshake after the STARTTLS timeout was left open (0423ada).
     - Invalid `Date` and custom `Content-Transfer-Encoding` headers (3ce3168).
   - Corrected the `EmailMessage.unsubscribe` doc comment (2ec4d0b).
3. **Runtime suites.** All five passed before and after. The new Node test reproduces the EPIPE crash.
4. **Second audit round.** Recorded in `AUDIT-20261212.md`, together with the first-round status column, which had never been updated from `open`.

Things that went wrong and were caught:

- 415cbb9 spread data into `push(...)`, which threw on multi-megabyte data URIs. An automated security review flagged it, and 6e2e429 fixed it.
- An RSA-4096 key in a new DKIM test timed out (over 5 s) under a full run. The test now uses a 2048-bit key (5cadc60).

Not verified / not done:

- **N2 decision.** An earlier commit (d15d394) deliberately chose to throw on invalid addresses. I kept that choice and moved the check before sending. If the intent was instead "never throw from `sendEmail`", this needs revisiting.
- **N3.** Adapters still ignore `message.unsubscribe`. Only the docs were corrected.
- **N9.** The remaining MIME gaps are still open: encoded-word-shaped ASCII subjects, msg-id validation, and `type=` on multipart/related.
- **R7.** Not reproduced; deferred together with C3.
- **N5, N10.** These belong to the held retry-policy decision (A4).
- **R6.** Accepted as is: a user can only suppress warnings on their own markup, and errors still throw.
- **No real mail server, real provider, or real email client was used.** The DKIM signatures are checked with an in-test verifier, not by a receiving MTA.
