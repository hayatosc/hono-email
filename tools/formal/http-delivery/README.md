# HTTP retry and fallback

A Quint model of one provider send: `fetchWithTimeoutAndRetry`, the receipt's `permanent` flag, and `FallbackAdapter`.

## What is modeled

The loop has at most three attempts. After it stops, fallback may submit the same message once.

| Outcome                            | Retry loop               | `permanent` | Fallback                  |
| ---------------------------------- | ------------------------ | ----------- | ------------------------- |
| confirmed 2xx (`ok`)               | no                       | false       | no                        |
| 429, 5xx, connection drop          | yes, until `maxAttempts` | false       | yes, after the loop stops |
| timeout                            | no                       | true        | no                        |
| 4xx other than 408 and 429         | no                       | true        | no                        |
| 408                                | no                       | false       | yes                       |
| caller abort                       | no                       | false       | no                        |
| 2xx error document (`explicit2xx`) | no                       | false       | yes                       |
| unconfirmed 2xx                    | no                       | true        | no                        |

An unconfirmed 2xx is a success status whose body is not the provider's error document and not a confirmed acceptance (empty, HTML, or an unexpected object). The payload may already be queued. 408 stays out of the retry loop: the server timed out waiting for the request, so another provider may still send it.

`explicit2xx` is Resend's `{ message }` / `{ name }`, Mailgun's `{ message }` without `id`, Postmark's `ErrorCode` other than 0, and Cloudflare's `success: false`. Those documents say the provider did not accept the message.

## Invariants

- `attemptsBound`
- `backoffOnlyAfterRetryable`
- `clientIsPermanent`
- `status408IsNotRetried`
- `okDoesNotFallBack`
- `abortDoesNotFallBack`
- `permanentDoesNotFallBack`
- `unconfirmedDoesNotFallBack`
- `timeoutIsNotResent`
- `oneFallback`

A timeout means the request may have reached the provider, so it is sent once. A connection drop (`drop`) failed before a response without timing out and is retried.

## Repaired bugs

`delivery_historical` sets `UNCONFIRMED_IS_TRANSIENT`. An unconfirmed 2xx kept `permanent: false`, and `unconfirmedDoesNotFallBack` fails. The trace is `attempt("unconfirmed")` then `fallback`.

`delivery_timeout_historical` sets `TIMEOUT_IS_TRANSIENT`. The loop retried a timed-out request and the receipt kept `permanent: false`, so `timeoutIsNotResent` fails.

## How to run

From the repository root, with dev dependencies installed:

```sh
quint typecheck tools/formal/http-delivery/delivery.qnt
quint test tools/formal/http-delivery/delivery.qnt --main delivery
quint run tools/formal/http-delivery/delivery.qnt --main delivery --backend rust --max-samples 200 --max-steps 12 --seed 1
```

The historical modules are expected to exit 1:

```sh
quint run tools/formal/http-delivery/delivery.qnt --main delivery_historical --backend rust --max-samples 200 --max-steps 12 --seed 1 --invariant unconfirmedDoesNotFallBack
quint run tools/formal/http-delivery/delivery.qnt --main delivery_timeout_historical --backend rust --max-samples 200 --max-steps 12 --seed 1 --invariant timeoutIsNotResent
```

`packages/core/src/adapter/http-delivery.quint.test.ts` replays ITF traces on `ResendAdapter` and `FallbackAdapter`. Veil is local only; CI uses the rust backend.
