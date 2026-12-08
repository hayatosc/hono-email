// SMTP connection pool. Bounds: 2 connections, 2 messages each, 3 clients.
// Connection ids are 1..3 so a third live connection is representable.
// `slots` is the ids that have joined the pool, oldest first. An idle
// acquire takes the first idle entry. A connect still in flight is reserved
// capacity and is not listed until it becomes busy or idle.
//
// Repaired behaviors are switches:
//   LEAK_ABORTED_OPEN: a slot opened for a waiter who already aborted stays busy.
//   DISCARD_ON_PRESEND: a pre-send failure drops the connection instead of releasing it.
//   CLOSE_LEAKS_OPENING: close() leaves a connect that has not joined the slot list.
module pool_logic {
  const LEAK_ABORTED_OPEN: bool
  const DISCARD_ON_PRESEND: bool
  const CLOSE_LEAKS_OPENING: bool

  pure val MAX_CONN = 2
  pure val MAX_MSG = 2
  pure val CLIENTS = Set(1, 2, 3)
  pure val CONNS = Set(1, 2, 3)

  pure def listed(items: List[int], value: int): bool =
    items.indices().exists(index => items.nth(index) == value)

  pure def without(items: List[int], value: int): List[int] =
    items.foldl(List(), (acc, entry) => if (entry == value) acc else acc.append(entry))

  pure def listedOrAppend(items: List[int], value: int): List[int] =
    if (listed(items, value)) items else items.append(value)

  pure def lowest(ids: Set[int]): int =
    ids.fold(0, (best, id) => if (best == 0 or id < best) id else best)

  // First idle id in pool order. 0 when none are idle.
  pure def firstIdle(items: List[int], phases: int -> str): int =
    items.foldl(0, (best, id) => if (best == 0 and phases.get(id) == "idle") id else best)

  type Snap = {
    phase: int -> str,
    sent: int -> int,
    owner: int -> int,
    openKind: int -> str,
    clientPhase: int -> str,
    outcome: int -> str,
    waiters: List[int],
    slots: List[int],
    presendKept: bool,
  }

  type Grant = {
    phase: int -> str,
    sent: int -> int,
    owner: int -> int,
    openKind: int -> str,
    clientPhase: int -> str,
    outcome: int -> str,
    pending: List[int],
    slots: List[int],
    presendKept: bool,
    assigned: bool,
  }

  var phase: int -> str
  var sent: int -> int
  var owner: int -> int
  var openKind: int -> str
  var clientPhase: int -> str
  var outcome: int -> str
  var waiters: List[int]
  var slots: List[int]
  var closed: bool
  var presendKept: bool

  pure def snapOf(grant: Grant): Snap = {
    phase: grant.phase,
    sent: grant.sent,
    owner: grant.owner,
    openKind: grant.openKind,
    clientPhase: grant.clientPhase,
    outcome: grant.outcome,
    waiters: grant.pending,
    slots: grant.slots,
    presendKept: grant.presendKept,
  }

  // Hand `id` to the next waiter that will actually send. Pre-send waiters
  // settle immediately. The fixed pool keeps the connection; the old one drops it.
  pure def grant(id: int, snap: Snap, kept: bool): Snap = {
    val folded = snap.waiters.foldl(
      {
        phase: snap.phase,
        sent: snap.sent,
        owner: snap.owner,
        openKind: snap.openKind,
        clientPhase: snap.clientPhase,
        outcome: snap.outcome,
        pending: List(),
        slots: snap.slots,
        presendKept: kept,
        assigned: false,
      },
      (acc, client) =>
        if (acc.assigned) {
          {
            phase: acc.phase,
            sent: acc.sent,
            owner: acc.owner,
            openKind: acc.openKind,
            clientPhase: acc.clientPhase,
            outcome: acc.outcome,
            pending: acc.pending.append(client),
            slots: acc.slots,
            presendKept: acc.presendKept,
            assigned: true,
          }
        } else if (acc.outcome.get(client) == "presend") {
          if (DISCARD_ON_PRESEND) {
            {
              phase: acc.phase.set(id, "empty"),
              sent: acc.sent.set(id, 0),
              owner: acc.owner.set(id, 0),
              openKind: acc.openKind.set(id, "none"),
              clientPhase: acc.clientPhase.set(client, "free"),
              outcome: acc.outcome.set(client, "none"),
              pending: List(),
              slots: without(acc.slots, id),
              presendKept: false,
              assigned: true,
            }
          } else {
            {
              phase: acc.phase,
              sent: acc.sent,
              owner: acc.owner,
              openKind: acc.openKind,
              clientPhase: acc.clientPhase.set(client, "free"),
              outcome: acc.outcome.set(client, "none"),
              pending: acc.pending,
              slots: acc.slots,
              presendKept: true,
              assigned: false,
            }
          }
        } else {
          {
            phase: acc.phase.set(id, "busy"),
            sent: acc.sent,
            owner: acc.owner.set(id, client),
            openKind: acc.openKind.set(id, "none"),
            clientPhase: acc.clientPhase.set(client, "holding"),
            outcome: acc.outcome,
            pending: List(),
            slots: listedOrAppend(acc.slots, id),
            presendKept: acc.presendKept,
            assigned: true,
          }
        }
    )
    if (folded.assigned) {
      snapOf(folded)
    } else {
      {
        phase: folded.phase.set(id, "idle"),
        sent: folded.sent,
        owner: folded.owner.set(id, 0),
        openKind: folded.openKind.set(id, "none"),
        clientPhase: folded.clientPhase,
        outcome: folded.outcome,
        waiters: folded.pending,
        slots: listedOrAppend(folded.slots, id),
        presendKept: folded.presendKept,
      }
    }
  }

  pure def serveStep(snap: Snap): Snap = {
    if (snap.waiters.length() == 0) {
      snap
    } else {
      val idleId = firstIdle(snap.slots, snap.phase)
      if (idleId != 0) {
        grant(idleId, snap, snap.presendKept)
      } else {
        val occupied = CONNS.filter(conn => snap.phase.get(conn) != "empty").size()
        val freshId = lowest(CONNS.filter(conn => snap.phase.get(conn) == "empty"))
        if (occupied < MAX_CONN and freshId != 0) {
          val client = snap.waiters.head()
          {
            phase: snap.phase.set(freshId, "opening"),
            sent: snap.sent.set(freshId, 0),
            owner: snap.owner.set(freshId, client),
            openKind: snap.openKind.set(freshId, "waiter"),
            clientPhase: snap.clientPhase.set(client, "opening"),
            outcome: snap.outcome,
            waiters: snap.waiters.tail(),
            slots: snap.slots,
            presendKept: snap.presendKept,
          }
        } else {
          snap
        }
      }
    }
  }

  pure def serveAll(snap: Snap): Snap = serveStep(serveStep(serveStep(snap)))

  action disabled: bool = all {
    false,
    phase' = phase,
    sent' = sent,
    owner' = owner,
    openKind' = openKind,
    clientPhase' = clientPhase,
    outcome' = outcome,
    waiters' = waiters,
    slots' = slots,
    presendKept' = presendKept,
    closed' = closed,
  }

  action apply(upcoming: Snap): bool = all {
    phase' = upcoming.phase,
    sent' = upcoming.sent,
    owner' = upcoming.owner,
    openKind' = upcoming.openKind,
    clientPhase' = upcoming.clientPhase,
    outcome' = upcoming.outcome,
    waiters' = upcoming.waiters,
    slots' = upcoming.slots,
    presendKept' = upcoming.presendKept,
    closed' = closed,
  }

  action init = all {
    phase' = CONNS.mapBy(conn => "empty"),
    sent' = CONNS.mapBy(conn => 0),
    owner' = CONNS.mapBy(conn => 0),
    openKind' = CONNS.mapBy(conn => "none"),
    clientPhase' = CLIENTS.mapBy(client => "free"),
    outcome' = CLIENTS.mapBy(client => "none"),
    waiters' = List(),
    slots' = List(),
    closed' = false,
    presendKept' = true,
  }

  action startOnIdle(client: int, kind: str, id: int): bool = all {
    if (kind == "presend") {
      apply(serveAll(grant(
        id,
        {
          phase: phase,
          sent: sent,
          owner: owner,
          openKind: openKind,
          clientPhase: clientPhase,
          outcome: outcome.set(client, "none"),
          waiters: waiters,
          slots: slots,
          presendKept: presendKept,
        },
        presendKept,
      )))
    } else {
      apply({
        phase: phase.set(id, "busy"),
        sent: sent,
        owner: owner.set(id, client),
        openKind: openKind.set(id, "none"),
        clientPhase: clientPhase.set(client, "holding"),
        outcome: outcome.set(client, kind),
        waiters: waiters,
        slots: slots,
        presendKept: presendKept,
      })
    },
  }

  action startOpen(client: int, kind: str, id: int): bool = apply({
    phase: phase.set(id, "opening"),
    sent: sent.set(id, 0),
    owner: owner.set(id, client),
    openKind: openKind.set(id, "direct"),
    clientPhase: clientPhase.set(client, "opening"),
    outcome: outcome.set(client, kind),
    waiters: waiters,
    slots: slots,
    presendKept: presendKept,
  })

  action enqueue(client: int, kind: str): bool = all {
    not(listed(waiters, client)),
    apply({
      phase: phase,
      sent: sent,
      owner: owner,
      openKind: openKind,
      clientPhase: clientPhase.set(client, "waiting"),
      outcome: outcome.set(client, kind),
      waiters: waiters.append(client),
      slots: slots,
      presendKept: presendKept,
    }),
  }

  action start(client: int, kind: str): bool = all {
    not(closed),
    clientPhase.get(client) == "free",
    // An aborted waiter can leave a connect in flight. Finish that open
    // before the same client acquires again, so finishOpen(client) stays unique.
    not(CONNS.exists(conn => phase.get(conn) == "opening" and owner.get(conn) == client)),
    val idleId = firstIdle(slots, phase)
    val freshId = lowest(CONNS.filter(conn => phase.get(conn) == "empty"))
    val occupied = CONNS.filter(conn => phase.get(conn) != "empty").size()
    if (idleId != 0) {
      startOnIdle(client, kind, idleId)
    } else if (occupied < MAX_CONN and freshId != 0) {
      startOpen(client, kind, freshId)
    } else {
      enqueue(client, kind)
    }
  }

  def openingFor(client: int): Set[int] =
    CONNS.filter(conn => phase.get(conn) == "opening" and owner.get(conn) == client)

  action finishOpen(client: int): bool = all {
    openingFor(client).size() == 1,
    val id = openingFor(client).getOnlyElement()
    if (clientPhase.get(client) == "opening" and outcome.get(client) == "presend") {
        if (DISCARD_ON_PRESEND) {
          apply(serveAll({
            phase: phase.set(id, "empty"),
            sent: sent.set(id, 0),
            owner: owner.set(id, 0),
            openKind: openKind.set(id, "none"),
            clientPhase: clientPhase.set(client, "free"),
            outcome: outcome.set(client, "none"),
            waiters: waiters,
            slots: without(slots, id),
            presendKept: false,
          }))
        } else {
          apply(serveAll(grant(
            id,
            {
              phase: phase.set(id, "idle"),
              sent: sent,
              owner: owner.set(id, 0),
              openKind: openKind.set(id, "none"),
              clientPhase: clientPhase.set(client, "free"),
              outcome: outcome.set(client, "none"),
              waiters: waiters,
              slots: slots,
              presendKept: presendKept,
            },
            true,
          )))
        }
      } else if (clientPhase.get(client) == "opening") {
        apply({
          phase: phase.set(id, "busy"),
          sent: sent,
          owner: owner,
          openKind: openKind.set(id, "none"),
          clientPhase: clientPhase.set(client, "holding"),
          outcome: outcome,
          waiters: waiters,
          slots: listedOrAppend(slots, id),
          presendKept: presendKept,
        })
      } else if (clientPhase.get(client) == "free" and openKind.get(id) == "waiter") {
        if (LEAK_ABORTED_OPEN) {
          apply({
            phase: phase.set(id, "busy"),
            sent: sent,
            owner: owner,
            openKind: openKind.set(id, "none"),
            clientPhase: clientPhase,
            outcome: outcome,
            waiters: waiters,
            slots: listedOrAppend(slots, id),
            presendKept: presendKept,
          })
        } else {
          apply(serveAll(grant(
            id,
            {
              phase: phase.set(id, "idle"),
              sent: sent,
              owner: owner.set(id, 0),
              openKind: openKind.set(id, "none"),
              clientPhase: clientPhase,
              outcome: outcome,
              waiters: waiters,
              slots: slots,
              presendKept: presendKept,
            },
            presendKept,
          )))
        }
      } else {
        disabled
      }
  }

  def heldBy(client: int): Set[int] =
    CONNS.filter(conn => phase.get(conn) == "busy" and owner.get(conn) == client)

  action finishSend(client: int): bool = all {
    clientPhase.get(client) == "holding",
    heldBy(client).size() == 1,
    outcome.get(client) != "presend",
    val id = heldBy(client).getOnlyElement()
    val delivered = sent.get(id) + 1
    if (outcome.get(client) == "transport") {
        apply(serveAll({
          phase: phase.set(id, "empty"),
          sent: sent.set(id, 0),
          owner: owner.set(id, 0),
          openKind: openKind.set(id, "none"),
          clientPhase: clientPhase.set(client, "free"),
          outcome: outcome.set(client, "none"),
          waiters: waiters,
          slots: without(slots, id),
          presendKept: presendKept,
        }))
      } else if (delivered >= MAX_MSG) {
        apply(serveAll({
          phase: phase.set(id, "empty"),
          sent: sent.set(id, 0),
          owner: owner.set(id, 0),
          openKind: openKind.set(id, "none"),
          clientPhase: clientPhase.set(client, "free"),
          outcome: outcome.set(client, "none"),
          waiters: waiters,
          slots: without(slots, id),
          presendKept: presendKept,
        }))
      } else {
        apply(serveAll(grant(
          id,
          {
            phase: phase,
            sent: sent.set(id, delivered),
            owner: owner.set(id, 0),
            openKind: openKind,
            clientPhase: clientPhase.set(client, "free"),
            outcome: outcome.set(client, "none"),
            waiters: waiters,
            slots: slots,
            presendKept: presendKept,
          },
          presendKept,
        )))
      }
  }

  action abort(client: int): bool = all {
    if (clientPhase.get(client) == "waiting") {
      apply({
        phase: phase,
        sent: sent,
        owner: owner,
        openKind: openKind,
        clientPhase: clientPhase.set(client, "free"),
        outcome: outcome.set(client, "none"),
        waiters: without(waiters, client),
        slots: slots,
        presendKept: presendKept,
      })
    } else if (clientPhase.get(client) == "opening" and openingFor(client).size() == 1) {
      val id = openingFor(client).getOnlyElement()
      if (openKind.get(id) == "direct") {
          apply(serveAll({
            phase: phase.set(id, "empty"),
            sent: sent.set(id, 0),
            owner: owner.set(id, 0),
            openKind: openKind.set(id, "none"),
            clientPhase: clientPhase.set(client, "free"),
            outcome: outcome.set(client, "none"),
            waiters: waiters,
            slots: without(slots, id),
            presendKept: presendKept,
          }))
        } else {
          // Opened for a waiter, with no abort signal on the connect.
          // finishOpen returns the slot, unless LEAK_ABORTED_OPEN is set.
          apply({
            phase: phase,
            sent: sent,
            owner: owner,
            openKind: openKind,
            clientPhase: clientPhase.set(client, "free"),
            outcome: outcome.set(client, "none"),
            waiters: waiters,
            slots: slots,
            presendKept: presendKept,
          })
      }
    } else if (clientPhase.get(client) == "holding" and heldBy(client).size() == 1) {
      val id = heldBy(client).getOnlyElement()
      apply(serveAll({
          phase: phase.set(id, "empty"),
          sent: sent.set(id, 0),
          owner: owner.set(id, 0),
          openKind: openKind.set(id, "none"),
          clientPhase: clientPhase.set(client, "free"),
          outcome: outcome.set(client, "none"),
          waiters: waiters,
          slots: without(slots, id),
          presendKept: presendKept,
        }))
    } else {
      disabled
    }
  }

  action idle(id: int): bool = all {
    not(closed),
    phase.get(id) == "idle",
    apply(serveAll({
      phase: phase.set(id, "empty"),
      sent: sent.set(id, 0),
      owner: owner.set(id, 0),
      openKind: openKind.set(id, "none"),
      clientPhase: clientPhase,
      outcome: outcome,
      waiters: waiters,
      slots: without(slots, id),
      presendKept: presendKept,
    }))
  }

  // close() waits for a send that already holds a socket. It must also cancel
  // a connect that has not joined the slot list; the old pool left that socket up.
  action close: bool = all {
    not(closed),
    CLIENTS.forall(client => clientPhase.get(client) != "holding"),
    phase' = CONNS.mapBy(conn =>
      if (CLOSE_LEAKS_OPENING and phase.get(conn) == "opening") "opening" else "empty"),
    sent' = CONNS.mapBy(conn =>
      if (CLOSE_LEAKS_OPENING and phase.get(conn) == "opening") sent.get(conn) else 0),
    owner' = CONNS.mapBy(conn =>
      if (CLOSE_LEAKS_OPENING and phase.get(conn) == "opening") owner.get(conn) else 0),
    openKind' = CONNS.mapBy(conn =>
      if (CLOSE_LEAKS_OPENING and phase.get(conn) == "opening") openKind.get(conn) else "none"),
    clientPhase' = CLIENTS.mapBy(client =>
      if (CLOSE_LEAKS_OPENING and clientPhase.get(client) == "opening") "opening" else "free"),
    outcome' = CLIENTS.mapBy(client =>
      if (CLOSE_LEAKS_OPENING and clientPhase.get(client) == "opening") outcome.get(client) else "none"),
    waiters' = List(),
    slots' = List(),
    presendKept' = presendKept,
    closed' = true,
  }

  action step = {
    nondet client = oneOf(CLIENTS)
    any {
      start(client, "ok"),
      start(client, "presend"),
      start(client, "transport"),
      finishOpen(client),
      finishSend(client),
      abort(client),
      idle(client),
      close,
    }
  }

  val occupiedCount = CONNS.filter(conn => phase.get(conn) != "empty").size()

  val busyIds = CONNS.filter(conn => phase.get(conn) == "busy")

  val idleCount = CONNS.filter(conn => phase.get(conn) == "idle").size()

  /// Live sockets, including ones still opening, stay within the pool limit.
  invariant capacity = occupiedCount <= MAX_CONN

  /// A busy connection belongs to exactly one client who is holding it.
  invariant exclusiveUse =
    busyIds.forall(conn =>
      clientPhase.get(owner.get(conn)) == "holding" and
        busyIds.forall(other => other == conn or owner.get(other) != owner.get(conn))
    )

  /// An empty connection has no owner, so a discarded socket cannot be handed out.
  invariant closedNotHandedOut =
    CONNS.forall(conn => phase.get(conn) != "empty" or owner.get(conn) == 0)

  /// A release never leaves an idle connection beside a queued client.
  invariant noIdleWhileWaiting = closed or waiters.length() == 0 or idleCount == 0

  /// A queued client appears once, and a client who is not queued does not.
  invariant clientAccounted =
    CLIENTS.forall(client =>
      val times = waiters.indices().filter(index => waiters.nth(index) == client).size()
      (clientPhase.get(client) == "waiting" and times == 1) or
        (clientPhase.get(client) != "waiting" and times == 0)
    )

  /// A pre-send failure keeps the connection. The old pool sets this false.
  invariant presendKeepsConnection = presendKept

  /// After close, nobody is still queued.
  invariant closeRejectsWaiters = not(closed) or waiters.length() == 0

  /// close() leaves no socket open, including a connect that has not joined the slot list.
  invariant closedHasNoSocket = not(closed) or occupiedCount == 0

  /// close() settles every client. A sender whose connect was in flight is not left opening.
  invariant closeSettlesClients =
    not(closed) or CLIENTS.forall(client => clientPhase.get(client) == "free")

  /// Message counts stay inside the configured limit.
  invariant sentInRange =
    CONNS.forall(conn => sent.get(conn) >= 0 and sent.get(conn) <= MAX_MSG)

  /// Busy and idle connections are exactly the slot list. An opening connect is not listed.
  invariant slotsMatchPhases =
    CONNS.forall(conn =>
      (phase.get(conn) == "busy" or phase.get(conn) == "idle") == listed(slots, conn)
    ) and
      slots.indices().forall(left =>
        CONNS.contains(slots.nth(left)) and
          slots.indices().forall(right => left == right or slots.nth(left) != slots.nth(right))
      )
}

module pool {
  import pool_logic(
    LEAK_ABORTED_OPEN=false,
    DISCARD_ON_PRESEND=false,
    CLOSE_LEAKS_OPENING=false,
  ).*

  run waiterAbortReturnsTheSlotTest = {
    init
      .then(start(1, "transport"))
      .then(finishOpen(1))
      .then(start(2, "ok"))
      .then(finishOpen(2))
      .then(start(3, "ok"))
      .then(finishSend(1))
      .then(abort(3))
      .then(finishOpen(3))
      .then(all {
        assert(clientPhase.get(3) == "free"),
        assert(CONNS.filter(conn => phase.get(conn) == "busy" and owner.get(conn) == 3).size() == 0),
        assert(presendKept),
        phase' = phase,
        sent' = sent,
        owner' = owner,
        openKind' = openKind,
        clientPhase' = clientPhase,
        outcome' = outcome,
        waiters' = waiters,
        slots' = slots,
        presendKept' = presendKept,
        closed' = closed,
      })
  }

  run presendKeepsTheConnectionTest = {
    init
      .then(start(1, "presend"))
      .then(finishOpen(1))
      .then(all {
        assert(presendKept),
        assert(CONNS.filter(conn => phase.get(conn) == "idle").size() == 1),
        phase' = phase,
        sent' = sent,
        owner' = owner,
        openKind' = openKind,
        clientPhase' = clientPhase,
        outcome' = outcome,
        waiters' = waiters,
        slots' = slots,
        presendKept' = presendKept,
        closed' = closed,
      })
  }

  run closeDuringOpenCancelsTheConnectTest = {
    init
      .then(start(1, "ok"))
      .then(close)
      .then(all {
        assert(closed),
        assert(CONNS.forall(conn => phase.get(conn) == "empty")),
        assert(clientPhase.get(1) == "free"),
        assert(waiters.length() == 0),
        phase' = phase,
        sent' = sent,
        owner' = owner,
        openKind' = openKind,
        clientPhase' = clientPhase,
        outcome' = outcome,
        waiters' = waiters,
        slots' = slots,
        presendKept' = presendKept,
        closed' = closed,
      })
  }

  run twoIdleConnectionsRetireOneTest = {
    init
      .then(start(1, "ok"))
      .then(finishOpen(1))
      .then(start(2, "ok"))
      .then(finishOpen(2))
      .then(finishSend(1))
      .then(finishSend(2))
      .then(idle(1))
      .then(all {
        assert(phase.get(1) == "empty"),
        assert(phase.get(2) == "idle"),
        assert(clientPhase.get(1) == "free"),
        assert(clientPhase.get(2) == "free"),
        phase' = phase,
        sent' = sent,
        owner' = owner,
        openKind' = openKind,
        clientPhase' = clientPhase,
        outcome' = outcome,
        waiters' = waiters,
        slots' = slots,
        presendKept' = presendKept,
        closed' = closed,
      })
  }
}

module pool_historical_abort {
  import pool_logic(
    LEAK_ABORTED_OPEN=true,
    DISCARD_ON_PRESEND=false,
    CLOSE_LEAKS_OPENING=false,
  ).*
}

module pool_historical_presend {
  import pool_logic(
    LEAK_ABORTED_OPEN=false,
    DISCARD_ON_PRESEND=true,
    CLOSE_LEAKS_OPENING=false,
  ).*
}

module pool_historical_close {
  import pool_logic(
    LEAK_ABORTED_OPEN=false,
    DISCARD_ON_PRESEND=false,
    CLOSE_LEAKS_OPENING=true,
  ).*
}
