# Void receipt classification

A Quint model of `toReceipt` in `VoidEmailAdapter` and the one fallback that may follow it.

The envelope has two recipients. A per-recipient row is `ok`, `transient`, `permanent`, `uncertain`, or `missing`. The SDK result is either that list (`ok: false`), a confirmed id list, a success that does not prove the ids, a request-level error, or a throw after the SDK was invoked.

## Invariants

- `acceptedBlocksFallback` — an accepted recipient is not part of a resent envelope
- `permanentBlocksFallback`
- `fallbackIsClean` — the one fallback has nobody accepted and a definite rejection
- `cleanTransientFallsBack` — a covering list of definite failures falls back when one code is transient, including a mix of permanent and transient codes
- `partialAcceptDoesNotFallBack`
- `allOkInsideFailureIsUnknown` — `ok: false` whose rows are all successes is not reported as success
- `uncertainStopsFallback` — an uncertain recipient is left out of `rejected`
- `unknownShapesStayPut` — a bad success, a throw, and `OUTCOME_UNKNOWN` do not fall back
- `confirmedSuccess`
- `requestTransientFallsBack`

## How to run

From the repository root, with dev dependencies installed:

```sh
quint typecheck tools/formal/void-receipt/receipt.qnt
quint test tools/formal/void-receipt/receipt.qnt --main void_receipt
quint run tools/formal/void-receipt/receipt.qnt --main void_receipt --backend rust --max-samples 200 --max-steps 4 --seed 1
```

`packages/core/src/adapter/void/receipt.quint.test.ts` replays ITF traces on `VoidEmailAdapter` and `FallbackAdapter`. Veil is local only; CI uses the rust backend.
