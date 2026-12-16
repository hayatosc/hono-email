// One HTTP send: the retry loop, then at most one fallback.
//
// Outcomes of an attempt:
//   ok           confirmed 2xx
//   rate         429, retried, then eligible for fallback
//   server       5xx, retried, then eligible for fallback
//   client       other 4xx, not retried, not eligible for fallback
//   status408    408, not retried (the server was waiting for the request) but eligible for fallback
//   drop         the connection failed before a response; retried, then eligible for fallback
//   timeout      the request reached its timeout; the provider may have received it, so it
//                is permanent and neither retried nor eligible for fallback
//   unconfirmed  2xx whose body does not prove the provider rejected the message
//   explicit2xx  2xx whose body is the provider's error document; not retried, eligible for fallback
//   abort        the caller aborted a request in flight; the provider may have received it,
//                so it is permanent, not retried, and not eligible for fallback
//
// UNCONFIRMED_IS_TRANSIENT is the old classification: an unconfirmed 2xx was permanent=false,
// so FallbackAdapter submitted the message to the next adapter.
// TIMEOUT_IS_TRANSIENT is the old timeout handling: the loop retried a timed-out request and
// the receipt was permanent=false, so FallbackAdapter sent it again as well.
module delivery_logic {
  const UNCONFIRMED_IS_TRANSIENT: bool
  const TIMEOUT_IS_TRANSIENT: bool

  pure val MAX_ATTEMPTS = 3
  pure val KINDS = Set(
    "ok",
    "rate",
    "server",
    "client",
    "status408",
    "drop",
    "timeout",
    "unconfirmed",
    "explicit2xx",
    "abort"
  )

  var attempts: int
  var phase: str
  var last: str
  var permanent: bool
  var fallbackSends: int
  var actionTaken: str

  pure def retryable(kind: str): bool =
    kind == "rate" or kind == "server" or kind == "drop" or (kind == "timeout" and TIMEOUT_IS_TRANSIENT)

  pure def failureIsPermanent(kind: str): bool =
    kind == "client" or
    kind == "abort" or
    (kind == "unconfirmed" and not(UNCONFIRMED_IS_TRANSIENT)) or
    (kind == "timeout" and not(TIMEOUT_IS_TRANSIENT))

  action init = all {
    attempts' = 0,
    phase' = "ready",
    last' = "none",
    permanent' = false,
    fallbackSends' = 0,
    actionTaken' = "init",
  }

  action attempt(kind: str): bool = all {
    phase == "ready",
    attempts < MAX_ATTEMPTS,
    KINDS.contains(kind),
    attempts' = attempts + 1,
    last' = kind,
    actionTaken' = "attempt",
    phase' = if (retryable(kind) and attempts + 1 < MAX_ATTEMPTS) "backoff" else "done",
    permanent' = failureIsPermanent(kind),
    fallbackSends' = fallbackSends,
  }

  action retry: bool = all {
    phase == "backoff",
    attempts' = attempts,
    phase' = "ready",
    last' = last,
    permanent' = permanent,
    fallbackSends' = fallbackSends,
    actionTaken' = "retry",
  }

  // The next adapter runs only after the loop has stopped on a non-permanent failure,
  // and only when the caller has not aborted.
  action fallback: bool = all {
    phase == "done",
    last != "ok",
    last != "abort",
    not(permanent),
    fallbackSends == 0,
    attempts' = attempts,
    phase' = "done",
    last' = last,
    permanent' = permanent,
    fallbackSends' = 1,
    actionTaken' = "fallback",
  }

  action step = {
    nondet kind = oneOf(KINDS)
    any {
      attempt(kind),
      retry,
      fallback,
    }
  }

  /// The loop never starts more requests than maxAttempts.
  invariant attemptsBound = attempts >= 0 and attempts <= MAX_ATTEMPTS

  /// 429, 5xx, and a dropped connection are the only outcomes that wait to retry.
  invariant backoffOnlyAfterRetryable =
    phase != "backoff" or last == "rate" or last == "server" or last == "drop"

  /// A 4xx client error, other than 408 and 429, is permanent.
  invariant clientIsPermanent = last != "client" or permanent

  /// 408 is not repeated by the retry loop. Fallback may still try another provider.
  invariant status408IsNotRetried = last != "status408" or phase != "backoff"

  /// A confirmed acceptance is not submitted again.
  invariant okDoesNotFallBack = last != "ok" or fallbackSends == 0

  /// Aborting the caller stops the chain.
  invariant abortDoesNotFallBack = last != "abort" or fallbackSends == 0

  /// A permanent failure is not submitted to the next adapter.
  invariant permanentDoesNotFallBack = not(permanent) or fallbackSends == 0

  /// An unconfirmed 2xx is not submitted again. The old classifier violates this.
  invariant unconfirmedDoesNotFallBack = last != "unconfirmed" or fallbackSends == 0

  /// A timed-out request is not sent again: no retry and no fallback. The old handling
  /// violates this.
  invariant timeoutIsNotResent = last != "timeout" or (phase != "backoff" and fallbackSends == 0)

  /// Fallback runs at most once.
  invariant oneFallback = fallbackSends == 0 or fallbackSends == 1
}

module delivery {
  import delivery_logic(UNCONFIRMED_IS_TRANSIENT = false, TIMEOUT_IS_TRANSIENT = false).*

  run unconfirmedDoesNotFallBackTest = {
    init.then(attempt("unconfirmed")).then(all {
      assert(permanent),
      assert(phase == "done"),
      assert(fallbackSends == 0),
      assert(attempts == 1),
      attempts' = attempts,
      phase' = phase,
      last' = last,
      permanent' = permanent,
      fallbackSends' = fallbackSends,
      actionTaken' = actionTaken,
    })
  }

  run explicit2xxFallsBackTest = {
    init.then(attempt("explicit2xx")).then(fallback).then(all {
      assert(not(permanent)),
      assert(fallbackSends == 1),
      assert(attempts == 1),
      attempts' = attempts,
      phase' = phase,
      last' = last,
      permanent' = permanent,
      fallbackSends' = fallbackSends,
      actionTaken' = actionTaken,
    })
  }

  run status408IsNotRetriedTest = {
    init.then(attempt("status408")).then(fallback).then(all {
      assert(not(permanent)),
      assert(phase == "done"),
      assert(fallbackSends == 1),
      assert(attempts == 1),
      attempts' = attempts,
      phase' = phase,
      last' = last,
      permanent' = permanent,
      fallbackSends' = fallbackSends,
      actionTaken' = actionTaken,
    })
  }

  run clientDoesNotFallBackTest = {
    init.then(attempt("client")).then(all {
      assert(permanent),
      assert(fallbackSends == 0),
      attempts' = attempts,
      phase' = phase,
      last' = last,
      permanent' = permanent,
      fallbackSends' = fallbackSends,
      actionTaken' = actionTaken,
    })
  }

  run serverRetriesThenFallsBackTest = {
    init
      .then(attempt("server"))
      .then(retry)
      .then(attempt("server"))
      .then(retry)
      .then(attempt("server"))
      .then(fallback)
      .then(all {
        assert(attempts == 3),
        assert(not(permanent)),
        assert(fallbackSends == 1),
        attempts' = attempts,
        phase' = phase,
        last' = last,
        permanent' = permanent,
        fallbackSends' = fallbackSends,
        actionTaken' = actionTaken,
      })
  }

  run abortDoesNotFallBackTest = {
    init.then(attempt("abort")).then(all {
      assert(permanent),
      assert(fallbackSends == 0),
      assert(attempts == 1),
      attempts' = attempts,
      phase' = phase,
      last' = last,
      permanent' = permanent,
      fallbackSends' = fallbackSends,
      actionTaken' = actionTaken,
    })
  }

  run dropThenOkTest = {
    init.then(attempt("drop")).then(retry).then(attempt("ok")).then(all {
      assert(attempts == 2),
      assert(last == "ok"),
      assert(fallbackSends == 0),
      attempts' = attempts,
      phase' = phase,
      last' = last,
      permanent' = permanent,
      fallbackSends' = fallbackSends,
      actionTaken' = actionTaken,
    })
  }

  run timeoutIsNotResentTest = {
    init.then(attempt("timeout")).then(all {
      assert(permanent),
      assert(phase == "done"),
      assert(attempts == 1),
      assert(fallbackSends == 0),
      attempts' = attempts,
      phase' = phase,
      last' = last,
      permanent' = permanent,
      fallbackSends' = fallbackSends,
      actionTaken' = actionTaken,
    })
  }
}

module delivery_historical {
  import delivery_logic(UNCONFIRMED_IS_TRANSIENT = true, TIMEOUT_IS_TRANSIENT = false).*
}

module delivery_timeout_historical {
  import delivery_logic(UNCONFIRMED_IS_TRANSIENT = false, TIMEOUT_IS_TRANSIENT = true).*
}
