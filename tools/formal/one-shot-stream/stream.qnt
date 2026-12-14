// A one-shot attachment stream and the fallback that may follow a failed send.
//
// Reading the stream closes it. releaseLock() then lets the next adapter observe
// an empty body. SEAL_CONSUMED is the repaired policy: a non-abort failure after
// that read is permanent, so fallback does not run. An abort interrupts a request that
// may already have reached the provider, so it is permanent too; the caller's signal
// also stops the chain.
module stream_logic {
  const SEAL_CONSUMED: bool

  pure val OUTCOMES = Set("ok", "transient", "permanent", "abort")

  var read: bool
  var outcome: str
  var permanent: bool
  var fallbackSends: int
  var phase: str
  var actionTaken: str

  action init = all {
    read' = false,
    outcome' = "none",
    permanent' = false,
    fallbackSends' = 0,
    phase' = "ready",
    actionTaken' = "init",
  }

  action readStream: bool = all {
    phase == "ready",
    not(read),
    read' = true,
    outcome' = outcome,
    permanent' = permanent,
    fallbackSends' = fallbackSends,
    phase' = "ready",
    actionTaken' = "read",
  }

  action finish(kind: str): bool = all {
    phase == "ready",
    OUTCOMES.contains(kind),
    read' = read,
    outcome' = kind,
    permanent' =
      if (kind == "permanent" or kind == "abort") true
      else if (kind == "transient" and read and SEAL_CONSUMED) true
      else false,
    fallbackSends' = fallbackSends,
    phase' = "done",
    actionTaken' = "finish",
  }

  action sendFallback: bool = all {
    phase == "done",
    outcome != "ok",
    outcome != "abort",
    not(permanent),
    fallbackSends == 0,
    read' = read,
    outcome' = outcome,
    permanent' = permanent,
    fallbackSends' = 1,
    phase' = "done",
    actionTaken' = "fallback",
  }

  action step = {
    nondet kind = oneOf(OUTCOMES)
    any {
      readStream,
      finish(kind),
      sendFallback,
    }
  }

  /// A transient failure after the stream was read is not submitted again.
  invariant consumedTransientDoesNotFallBack =
    not(read) or outcome != "transient" or fallbackSends == 0

  /// A stream that was not read can still fall back, so the failure stays transient.
  invariant unreadTransientIsNotPermanent =
    read or outcome != "transient" or not(permanent)

  /// An abort is permanent and does not fall back.
  invariant abortIsNotResent = outcome != "abort" or (permanent and fallbackSends == 0)

  /// A confirmed send is not repeated.
  invariant okDoesNotFallBack = outcome != "ok" or fallbackSends == 0

  /// A permanent failure is not repeated.
  invariant permanentDoesNotFallBack = not(permanent) or fallbackSends == 0

  invariant oneFallback = fallbackSends == 0 or fallbackSends == 1
}

module stream_fallback {
  import stream_logic(SEAL_CONSUMED = true).*

  run consumedTransientTest = {
    init.then(readStream).then(finish("transient")).then(all {
      assert(permanent),
      assert(fallbackSends == 0),
      read' = read,
      outcome' = outcome,
      permanent' = permanent,
      fallbackSends' = fallbackSends,
      phase' = phase,
      actionTaken' = actionTaken,
    })
  }

  run unreadTransientTest = {
    init.then(finish("transient")).then(sendFallback).then(all {
      assert(not(permanent)),
      assert(fallbackSends == 1),
      read' = read,
      outcome' = outcome,
      permanent' = permanent,
      fallbackSends' = fallbackSends,
      phase' = phase,
      actionTaken' = actionTaken,
    })
  }

  run abortAfterReadTest = {
    init.then(readStream).then(finish("abort")).then(all {
      assert(permanent),
      assert(fallbackSends == 0),
      read' = read,
      outcome' = outcome,
      permanent' = permanent,
      fallbackSends' = fallbackSends,
      phase' = phase,
      actionTaken' = actionTaken,
    })
  }
}

module stream_fallback_historical {
  import stream_logic(SEAL_CONSUMED = false).*
}
