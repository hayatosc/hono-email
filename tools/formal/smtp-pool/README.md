# SMTP connection pool

A Quint model of `SmtpTransport`'s connection pool (`packages/core/src/adapter/smtp/index.ts`).
The pool is the concurrency state machine: who holds a socket, who is waiting, and when a
socket is opened, reused, retired, or destroyed. XOAUTH2 runs once when a session is opened
and is not repeated on reuse. Retry-After belongs to the HTTP adapters, not this pool.

## What is modeled

Three clients and at most two connections, each of which can deliver two messages.
Connections are `empty`, `opening`, `busy`, or `idle`. Clients are `free`, `waiting`,
`opening`, or `holding`. A send's outcome is chosen when it starts:

- `ok` completes a message and returns the connection, or retires it at `maxMessages`
- `presend` fails before any SMTP command and keeps the connection
- `transport` fails during the message and destroys the connection

`slots` keeps connection ids that have joined the pool, oldest first. An idle acquire takes
the first idle entry. A connect still in flight counts toward `maxConnections` and is not
listed until it is busy or idle. Actions are `start`, `finishOpen`, `finishSend`, `abort`,
`idle`, and `close`.

`idle(id)` retires one idle connection, including when several are idle and while another
connect is in flight. A client does not start a new send while a connect opened for their
aborted wait is still in flight, so `finishOpen(client)` names one connection. `close` may
run during that connect. It waits for a client who already holds a socket, and it cancels
a connect that has not joined the slot list.

## Invariants

- `capacity`: live sockets, including ones still opening, stay within `maxConnections`
- `exclusiveUse`: a busy connection belongs to one client who is holding it
- `closedNotHandedOut`: an empty connection has no owner
- `noIdleWhileWaiting`: a release does not leave an idle connection beside a queued client
- `clientAccounted`: a client is queued once, and only while they are waiting
- `presendKeepsConnection`: a pre-send failure keeps the connection
- `closeRejectsWaiters`: after close, nobody is still queued
- `closedHasNoSocket`: after close, no socket is left open, including a connect that has not joined the slot list
- `closeSettlesClients`: after close, every client is free
- `sentInRange`: a connection's message count stays inside `maxMessages`
- `slotsMatchPhases`: the slot list is exactly the busy and idle connections, without duplicates

`noIdleWhileWaiting` is the safety half of "a queued acquire eventually proceeds": it holds
only when holders eventually release. The model does not claim that a client who waits
forever on other clients is served.

## Repaired bugs

`pool_historical_abort` sets `LEAK_ABORTED_OPEN`. A slot opened for a waiter who already
aborted stays busy, and `exclusiveUse` fails.

`pool_historical_presend` sets `DISCARD_ON_PRESEND`. A pre-send failure drops the
connection, and `presendKeepsConnection` fails.

`pool_historical_close` sets `CLOSE_LEAKS_OPENING`. `close` leaves an in-flight connect
open, and `closedHasNoSocket` fails. The shortest trace is `start(1, "ok")` then `close`:
connection 1 is still `opening` after `closed` becomes true.

## How to run

From the repository root, with dev dependencies installed:

```sh
quint typecheck tools/formal/smtp-pool/pool.qnt
quint test tools/formal/smtp-pool/pool.qnt --main pool
quint run tools/formal/smtp-pool/pool.qnt --main pool --backend rust --max-samples 200 --max-steps 30 --seed 1
```

The historical modules are expected to exit 1:

```sh
quint run tools/formal/smtp-pool/pool.qnt --main pool_historical_abort --backend rust --max-samples 200 --max-steps 40 --seed 1 --invariant exclusiveUse
quint run tools/formal/smtp-pool/pool.qnt --main pool_historical_presend --backend rust --max-samples 200 --max-steps 40 --seed 1 --invariant presendKeepsConnection
quint run tools/formal/smtp-pool/pool.qnt --main pool_historical_close --backend rust --max-samples 200 --max-steps 40 --seed 1 --invariant closedHasNoSocket
```

`packages/core/src/adapter/smtp/pool.quint.test.ts` generates ITF traces
(`quint run --mbt --out-itf`) and replays each action on `SmtpTransport` with an in-memory
SMTP socket. It checks the same client phases and the live-socket count. Connection ids in
the model are not socket indexes. Random traces keep the idle timer from firing, because a
wall-clock timeout would retire a socket while other actions are still running. One scripted
trace uses a short timeout and waits for that single idle connection to be retired. Another
replays the close-during-connect counterexample: `start` then `close` must leave no socket
open. The test runs as part of `bun test`.
