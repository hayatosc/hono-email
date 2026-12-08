// How VoidEmailAdapter turns one SDK result into a receipt, and whether
// FallbackAdapter may submit that same envelope again.
//
// Two envelope recipients. Each delivery row is one of:
//   ok, transient (definite, retryable), permanent (definite, not retryable),
//   uncertain (the provider may already have accepted it), missing (no row).
//
// Shapes:
//   deliveries          ok:false with a per-recipient list
//   success             ok:true and both ids are present and non-blank
//   success_bad         ok:true but the id list does not prove acceptance
//   request_permanent   ok:false with a permanent request error
//   request_transient   ok:false with a transient request error
//   request_unknown     ok:false with OUTCOME_UNKNOWN
//   throw               the SDK threw after it was invoked
module void_receipt {
  pure val TAGS = Set("ok", "transient", "permanent", "uncertain", "missing")
  pure val KINDS = Set(
    "deliveries",
    "success",
    "success_bad",
    "request_permanent",
    "request_transient",
    "request_unknown",
    "throw"
  )

  var left: str
  var right: str
  var shape: str
  var accepted: int
  var rejected: int
  var permanent: bool
  var fallback: int
  var classified: bool

  pure def covered(l: str, r: str): bool = l != "missing" and r != "missing"

  pure def countOk(l: str, r: str): int =
    (if (l == "ok") 1 else 0) + (if (r == "ok") 1 else 0)

  pure def countDefiniteFailure(l: str, r: str): int =
    (if (l == "transient" or l == "permanent") 1 else 0) +
      (if (r == "transient" or r == "permanent") 1 else 0)

  pure def anyUncertain(l: str, r: str): bool = l == "uncertain" or r == "uncertain"

  pure def anyTransient(l: str, r: str): bool = l == "transient" or r == "transient"

  // Fallback is allowed only when nobody was accepted, every row is a definite
  // failure, the rows cover the envelope, and at least one failure can be retried.
  // A request-level transient error is the other case: the SDK rejected the call.
  pure def allowsFallback(l: str, r: str, kind: str): bool =
    (kind == "deliveries" and
      covered(l, r) and
      countOk(l, r) == 0 and
      not(anyUncertain(l, r)) and
      anyTransient(l, r)) or
      kind == "request_transient"

  pure def isPermanent(l: str, r: str, kind: str): bool =
    if (kind == "success") false
    else if (allowsFallback(l, r, kind)) false
    else true

  pure def acceptedCount(l: str, r: str, kind: str): int =
    if (kind == "success") 2
    else if (kind == "deliveries" and covered(l, r) and countOk(l, r) > 0 and countOk(l, r) < 2)
      countOk(l, r)
    else 0

  pure def rejectedCount(l: str, r: str, kind: str): int =
    if (kind == "request_permanent" or kind == "request_transient") 2
    else if (kind == "deliveries" and covered(l, r) and countOk(l, r) != 2)
      countDefiniteFailure(l, r)
    else 0

  action init = all {
    left' = "missing",
    right' = "missing",
    shape' = "none",
    accepted' = 0,
    rejected' = 0,
    permanent' = false,
    fallback' = 0,
    classified' = false,
  }

  action classify(l: str, r: str, kind: str): bool = all {
    not(classified),
    TAGS.contains(l),
    TAGS.contains(r),
    KINDS.contains(kind),
    left' = l,
    right' = r,
    shape' = kind,
    accepted' = acceptedCount(l, r, kind),
    rejected' = rejectedCount(l, r, kind),
    permanent' = isPermanent(l, r, kind),
    fallback' = if (allowsFallback(l, r, kind)) 1 else 0,
    classified' = true,
  }

  action step = {
    nondet l = oneOf(TAGS)
    nondet r = oneOf(TAGS)
    nondet kind = oneOf(KINDS)
    classify(l, r, kind)
  }

  /// Fallback never runs once any recipient was accepted.
  invariant acceptedBlocksFallback = not(classified) or accepted == 0 or fallback == 0

  /// A permanent receipt is not submitted to the next adapter.
  invariant permanentBlocksFallback = not(classified) or not(permanent) or fallback == 0

  /// The one fallback send is a definite transient failure, with nobody accepted.
  invariant fallbackIsClean =
    not(classified) or
      fallback == 0 or
      (accepted == 0 and not(permanent) and rejected > 0 and (fallback == 1))

  /// A covered list of only definite failures, one of them transient, does fall back.
  /// Mixed permanent and transient codes are included: nobody was accepted.
  invariant cleanTransientFallsBack =
    not(classified) or
      shape != "deliveries" or
      not(covered(left, right)) or
      countOk(left, right) != 0 or
      anyUncertain(left, right) or
      not(anyTransient(left, right)) or
      (fallback == 1 and not(permanent) and accepted == 0)

  /// One acceptance beside a failure is permanent and is not sent again.
  invariant partialAcceptDoesNotFallBack =
    not(classified) or
      shape != "deliveries" or
      not(covered(left, right)) or
      countOk(left, right) == 0 or
      countOk(left, right) == 2 or
      (fallback == 0 and permanent and accepted == countOk(left, right))

  /// ok:false whose rows are all successes is an unknown outcome, not a success.
  invariant allOkInsideFailureIsUnknown =
    not(classified) or
      shape != "deliveries" or
      not(covered(left, right)) or
      countOk(left, right) != 2 or
      (permanent and fallback == 0 and accepted == 0 and rejected == 0)

  /// An uncertain row is omitted from rejected, and the envelope is not resent.
  invariant uncertainStopsFallback =
    not(classified) or
      shape != "deliveries" or
      not(covered(left, right)) or
      not(anyUncertain(left, right)) or
      (permanent and
        fallback == 0 and
        rejected == countDefiniteFailure(left, right))

  /// A success that does not prove both ids, a throw, or OUTCOME_UNKNOWN stays put.
  invariant unknownShapesStayPut =
    not(classified) or
      (shape != "success_bad" and shape != "throw" and shape != "request_unknown") or
      (permanent and fallback == 0 and accepted == 0 and rejected == 0)

  /// A confirmed acceptance is not sent again.
  invariant confirmedSuccess =
    not(classified) or shape != "success" or (accepted == 2 and fallback == 0 and not(permanent))

  /// A transient request error falls back and still names both recipients as rejected.
  invariant requestTransientFallsBack =
    not(classified) or
      shape != "request_transient" or
      (fallback == 1 and not(permanent) and rejected == 2 and accepted == 0)

  run mixedTransientFallsBackTest = {
    init.then(classify("permanent", "transient", "deliveries")).then(all {
      assert(fallback == 1),
      assert(not(permanent)),
      assert(accepted == 0),
      assert(rejected == 2),
      left' = left,
      right' = right,
      shape' = shape,
      accepted' = accepted,
      rejected' = rejected,
      permanent' = permanent,
      fallback' = fallback,
      classified' = classified,
    })
  }

  run partialAcceptTest = {
    init.then(classify("ok", "transient", "deliveries")).then(all {
      assert(fallback == 0),
      assert(permanent),
      assert(accepted == 1),
      assert(rejected == 1),
      left' = left,
      right' = right,
      shape' = shape,
      accepted' = accepted,
      rejected' = rejected,
      permanent' = permanent,
      fallback' = fallback,
      classified' = classified,
    })
  }

  run uncertainOmittedTest = {
    init.then(classify("uncertain", "permanent", "deliveries")).then(all {
      assert(fallback == 0),
      assert(permanent),
      assert(accepted == 0),
      assert(rejected == 1),
      left' = left,
      right' = right,
      shape' = shape,
      accepted' = accepted,
      rejected' = rejected,
      permanent' = permanent,
      fallback' = fallback,
      classified' = classified,
    })
  }

  run allOkInsideFailureTest = {
    init.then(classify("ok", "ok", "deliveries")).then(all {
      assert(fallback == 0),
      assert(permanent),
      assert(accepted == 0),
      assert(rejected == 0),
      left' = left,
      right' = right,
      shape' = shape,
      accepted' = accepted,
      rejected' = rejected,
      permanent' = permanent,
      fallback' = fallback,
      classified' = classified,
    })
  }

  run mismatchTest = {
    init.then(classify("transient", "missing", "deliveries")).then(all {
      assert(fallback == 0),
      assert(permanent),
      assert(accepted == 0),
      assert(rejected == 0),
      left' = left,
      right' = right,
      shape' = shape,
      accepted' = accepted,
      rejected' = rejected,
      permanent' = permanent,
      fallback' = fallback,
      classified' = classified,
    })
  }

  run throwTest = {
    init.then(classify("missing", "missing", "throw")).then(all {
      assert(fallback == 0),
      assert(permanent),
      assert(rejected == 0),
      left' = left,
      right' = right,
      shape' = shape,
      accepted' = accepted,
      rejected' = rejected,
      permanent' = permanent,
      fallback' = fallback,
      classified' = classified,
    })
  }
}
