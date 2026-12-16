# One-shot attachment streams

A Quint model of reading an attachment `ReadableStream` and the fallback that may follow.

`readReadableStream` calls `releaseLock()` when it finishes. The stream is closed, so the next adapter's reader observes an empty body. A non-abort failure after that read is permanent. An unread transient failure still falls back. An abort interrupts a request that may already have reached the provider, so it is permanent and does not fall back.

## Invariants

- `consumedTransientDoesNotFallBack`
- `unreadTransientIsNotPermanent`
- `abortIsNotResent`
- `okDoesNotFallBack`
- `permanentDoesNotFallBack`
- `oneFallback`

## Repaired bug

`stream_fallback_historical` leaves `SEAL_CONSUMED` false. `readStream`, `finish("transient")`, then `fallback` violates `consumedTransientDoesNotFallBack`. The backup send observed a 0-byte attachment.

## How to run

From the repository root, with dev dependencies installed:

```sh
quint typecheck tools/formal/one-shot-stream/stream.qnt
quint test tools/formal/one-shot-stream/stream.qnt --main stream_fallback
quint run tools/formal/one-shot-stream/stream.qnt --main stream_fallback --backend rust --max-samples 80 --max-steps 6 --seed 1
```

The historical module is expected to exit 1:

```sh
quint run tools/formal/one-shot-stream/stream.qnt --main stream_fallback_historical --backend rust --max-samples 80 --max-steps 6 --seed 1 --invariant consumedTransientDoesNotFallBack
```

`packages/core/src/adapter/one-shot-stream.quint.test.ts` replays ITF traces on `ResendAdapter` and `FallbackAdapter`. Veil is local only; CI uses the rust backend.
