import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { SmtpTransport, SmtpTransportClosedError, type EmailMessage, type SmtpSocket } from '.'

const CRLF = '\r\n'
const HELD_IDLE_MS = 2_147_483_647
const CLIENTS = [1, 2, 3] as const
const CONNS = [1, 2, 3] as const
const repoRoot = join(import.meta.dir, '../../../../..')
const specPath = join(repoRoot, 'tools/formal/smtp-pool/pool.qnt')
const quintBin = join(repoRoot, 'node_modules/.bin/quint')

type Kind = 'ok' | 'presend' | 'transport'
type ClientPhase = 'free' | 'waiting' | 'opening' | 'holding'
type Stage = 'greeting' | 'session' | 'down'

type View = {
  action: string
  client: number
  clientPhase: Record<number, ClientPhase>
  outcome: Record<number, string>
  owner: Record<number, number>
  connPhase: Record<number, string>
  closed: boolean
  presendKept: boolean
}

type Deferred<T> = {
  promise: Promise<T>
  resolve(value: T): void
  reject(error: unknown): void
  settled: boolean
}

type LiveSocket = {
  opener: number | undefined
  holder: number | undefined
  stage: Stage
  greeting: Deferred<void>
  decision: Deferred<'ok' | 'transport'>
  mailReached: boolean
  mailInFlight: boolean
  sawSecondMail: boolean
  closing: boolean
}

type ClientRun = {
  controller: AbortController
  settled: boolean
}

const createDeferred = <T>(): Deferred<T> => {
  let resolve: (value: T) => void = () => {}
  let reject: (error: unknown) => void = () => {}
  const deferred: Deferred<T> = {
    settled: false,
    promise: new Promise<T>((innerResolve, innerReject) => {
      resolve = innerResolve
      reject = innerReject
    }),
    resolve(value) {
      if (deferred.settled) {
        return
      }
      deferred.settled = true
      resolve(value)
    },
    reject(error) {
      if (deferred.settled) {
        return
      }
      deferred.settled = true
      reject(error)
    },
  }
  // A rejected greeting or decision is an expected shutdown, not a test failure.
  deferred.promise.catch(() => {})
  return deferred
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const asInt = (value: unknown): number => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }
  if (isRecord(value)) {
    const raw = value['#bigint']
    if (typeof raw === 'string' && /^-?\d+$/.test(raw)) {
      return Number(raw)
    }
  }
  throw new Error(`expected an int, received ${JSON.stringify(value)}`)
}

const field = (state: Record<string, unknown>, suffix: string): unknown => {
  const key = Object.keys(state).find((name) => name === suffix || name.endsWith(`::${suffix}`))
  if (key === undefined) {
    throw new Error(`trace state is missing ${suffix}`)
  }
  return state[key]
}

const mapEntries = (value: unknown): unknown[][] => {
  if (!isRecord(value) || !Array.isArray(value['#map'])) {
    throw new Error(`expected a map, received ${JSON.stringify(value)}`)
  }
  const entries: unknown[][] = []
  for (const entry of value['#map']) {
    if (!Array.isArray(entry)) {
      throw new Error(`expected a map entry, received ${JSON.stringify(entry)}`)
    }
    entries.push(entry)
  }
  return entries
}

const asPhase = (value: string | undefined): ClientPhase => {
  if (value === 'free' || value === 'waiting' || value === 'opening' || value === 'holding') {
    return value
  }
  throw new Error(`unexpected client phase ${value}`)
}

const pickedClient = (value: unknown): number => {
  if (!isRecord(value) || !isRecord(value.client) || value.client.tag !== 'Some') {
    return 0
  }
  return asInt(value.client.value)
}

const readStates = (file: string): Record<string, unknown>[] => {
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
  if (!isRecord(parsed) || !Array.isArray(parsed.states)) {
    throw new Error(`${file} has no states`)
  }
  const states: Record<string, unknown>[] = []
  for (const state of parsed.states) {
    if (!isRecord(state)) {
      throw new Error(`${file} has a state that is not an object`)
    }
    states.push(state)
  }
  return states
}

const stringRecord = (value: unknown): Record<number, string> => {
  const record: Record<number, string> = {}
  for (const entry of mapEntries(value)) {
    if (entry.length !== 2 || typeof entry[1] !== 'string') {
      throw new Error(`expected a string map entry, received ${JSON.stringify(entry)}`)
    }
    record[asInt(entry[0])] = entry[1]
  }
  return record
}

const intRecord = (value: unknown): Record<number, number> => {
  const record: Record<number, number> = {}
  for (const entry of mapEntries(value)) {
    if (entry.length !== 2) {
      throw new Error(`expected an int map entry, received ${JSON.stringify(entry)}`)
    }
    record[asInt(entry[0])] = asInt(entry[1])
  }
  return record
}

const parseState = (state: Record<string, unknown>): View => {
  const client = pickedClient(field(state, 'nondetPicks'))
  const clientPhase = stringRecord(field(state, 'clientPhase'))
  return {
    action: String(field(state, 'actionTaken')),
    client,
    clientPhase: {
      1: asPhase(clientPhase[1]),
      2: asPhase(clientPhase[2]),
      3: asPhase(clientPhase[3]),
    },
    outcome: stringRecord(field(state, 'outcome')),
    owner: intRecord(field(state, 'owner')),
    connPhase: stringRecord(field(state, 'phase')),
    closed: field(state, 'closed') === true,
    presendKept: field(state, 'presendKept') === true,
  }
}

const messageFor = (client: number, kind: Kind): EmailMessage => ({
  from: 'sender@example.com',
  html: '<p>Hi</p>',
  subject: `client ${client}`,
  text: 'Hi',
  to: kind === 'presend' ? 'ユーザー@example.com' : `user${client}@example.com`,
})

const QUINT_TIMEOUT_MS = 60_000

const runQuint = (args: string[]): { status: number | null; output: string } => {
  const result = spawnSync(quintBin, args, {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: QUINT_TIMEOUT_MS,
  })
  const failure = result.error === undefined ? '' : `\n${result.error.message}`
  return {
    status: result.status,
    output: `${result.stdout ?? ''}${result.stderr ?? ''}${failure}`,
  }
}

describe('SMTP pool Quint model', () => {
  test('the fixed model passes and the repaired bugs violate their invariants', () => {
    const tests = runQuint(['test', specPath, '--main', 'pool'])
    expect(tests.status, tests.output).toBe(0)

    const fixed = runQuint([
      'run',
      specPath,
      '--main',
      'pool',
      '--backend',
      'rust',
      '--max-samples',
      '40',
      '--max-steps',
      '20',
      '--seed',
      '1',
    ])
    expect(fixed.status, fixed.output).toBe(0)

    const abortLeak = runQuint([
      'run',
      specPath,
      '--main',
      'pool_historical_abort',
      '--backend',
      'rust',
      '--max-samples',
      '200',
      '--max-steps',
      '40',
      '--seed',
      '1',
      '--invariant',
      'exclusiveUse',
    ])
    expect(abortLeak.status, abortLeak.output).toBe(1)
    expect(abortLeak.output).toContain('exclusiveUse')

    const presendDrop = runQuint([
      'run',
      specPath,
      '--main',
      'pool_historical_presend',
      '--backend',
      'rust',
      '--max-samples',
      '200',
      '--max-steps',
      '40',
      '--seed',
      '1',
      '--invariant',
      'presendKeepsConnection',
    ])
    expect(presendDrop.status, presendDrop.output).toBe(1)
    expect(presendDrop.output).toContain('presendKeepsConnection')

    const closeLeak = runQuint([
      'run',
      specPath,
      '--main',
      'pool_historical_close',
      '--backend',
      'rust',
      '--max-samples',
      '200',
      '--max-steps',
      '40',
      '--seed',
      '1',
      '--invariant',
      'closedHasNoSocket',
    ])
    expect(closeLeak.status, closeLeak.output).toBe(1)
    expect(closeLeak.output).toContain('closedHasNoSocket')
  }, 180_000)

  test('replays Quint traces against the real pool', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'smtp-pool-'))
    const generated = runQuint([
      'run',
      specPath,
      '--main',
      'pool',
      '--backend',
      'rust',
      '--mbt',
      '--max-samples',
      '4',
      '--max-steps',
      '14',
      '--n-traces',
      '3',
      '--seed',
      '1',
      '--out-itf',
      join(directory, 'trace{seq}.itf.json'),
    ])
    expect(generated.status, generated.output).toBe(0)

    const traces = readdirSync(directory)
      .filter((name) => name.endsWith('.itf.json'))
      .sort()
      .map((name) => ({
        name,
        states: readStates(join(directory, name)),
      }))
    expect(traces.length).toBeGreaterThan(0)
    expect(traces.reduce((total, trace) => total + trace.states.length, 0)).toBeGreaterThan(
      traces.length,
    )

    for (const trace of traces) {
      await replayTrace(trace.name, trace.states.map(parseState))
    }
  }, 120_000)

  test('retires the one idle connection', async () => {
    const free = { 1: 'free', 2: 'free', 3: 'free' } as const
    const none = { 1: 'none', 2: 'none', 3: 'none' }
    const noOwner = { 1: 0, 2: 0, 3: 0 }
    const empty = { 1: 'empty', 2: 'empty', 3: 'empty' }
    await replayTrace(
      'idle',
      [
        {
          action: 'init',
          client: 0,
          clientPhase: { ...free },
          outcome: { ...none },
          owner: { ...noOwner },
          connPhase: { ...empty },
          closed: false,
          presendKept: true,
        },
        {
          action: 'start',
          client: 1,
          clientPhase: { 1: 'opening', 2: 'free', 3: 'free' },
          outcome: { 1: 'ok', 2: 'none', 3: 'none' },
          owner: { 1: 1, 2: 0, 3: 0 },
          connPhase: { 1: 'opening', 2: 'empty', 3: 'empty' },
          closed: false,
          presendKept: true,
        },
        {
          action: 'finishOpen',
          client: 1,
          clientPhase: { 1: 'holding', 2: 'free', 3: 'free' },
          outcome: { 1: 'ok', 2: 'none', 3: 'none' },
          owner: { 1: 1, 2: 0, 3: 0 },
          connPhase: { 1: 'busy', 2: 'empty', 3: 'empty' },
          closed: false,
          presendKept: true,
        },
        {
          action: 'finishSend',
          client: 1,
          clientPhase: { ...free },
          outcome: { ...none },
          owner: { ...noOwner },
          connPhase: { 1: 'idle', 2: 'empty', 3: 'empty' },
          closed: false,
          presendKept: true,
        },
        {
          action: 'idle',
          client: 0,
          clientPhase: { ...free },
          outcome: { ...none },
          owner: { ...noOwner },
          connPhase: { ...empty },
          closed: false,
          presendKept: true,
        },
      ],
      200,
    )
  })

  test('close during an in-flight connect leaves no socket', async () => {
    const free = { 1: 'free', 2: 'free', 3: 'free' } as const
    const none = { 1: 'none', 2: 'none', 3: 'none' }
    const noOwner = { 1: 0, 2: 0, 3: 0 }
    const empty = { 1: 'empty', 2: 'empty', 3: 'empty' }
    await replayTrace('close-during-open', [
      {
        action: 'init',
        client: 0,
        clientPhase: { ...free },
        outcome: { ...none },
        owner: { ...noOwner },
        connPhase: { ...empty },
        closed: false,
        presendKept: true,
      },
      {
        action: 'start',
        client: 1,
        clientPhase: { 1: 'opening', 2: 'free', 3: 'free' },
        outcome: { 1: 'ok', 2: 'none', 3: 'none' },
        owner: { 1: 1, 2: 0, 3: 0 },
        connPhase: { 1: 'opening', 2: 'empty', 3: 'empty' },
        closed: false,
        presendKept: true,
      },
      {
        action: 'close',
        client: 0,
        clientPhase: { ...free },
        outcome: { ...none },
        owner: { ...noOwner },
        connPhase: { ...empty },
        closed: true,
        presendKept: true,
      },
    ])
  })
})

const occupiedCount = (view: View): number =>
  CONNS.filter((id) => view.connPhase[id] !== 'empty').length

const replayTrace = async (name: string, states: View[], idleMs = HELD_IDLE_MS): Promise<void> => {
  const sockets: LiveSocket[] = []
  const tasks: Promise<void>[] = []
  const clients = new Map<number, ClientRun>()
  const failures: string[] = []

  const liveCount = (): number => sockets.filter((socket) => socket.stage !== 'down').length

  const markDown = (socket: LiveSocket): void => {
    if (socket.stage === 'down') {
      return
    }
    socket.stage = 'down'
  }

  const connector = {
    connect(): SmtpSocket {
      const clientToServer = new TransformStream<Uint8Array, Uint8Array>()
      const serverToClient = new TransformStream<Uint8Array, Uint8Array>()
      const reader = clientToServer.readable.getReader()
      const writer = serverToClient.writable.getWriter()
      const decoder = new TextDecoder()
      const encoder = new TextEncoder()
      let buffer = ''
      const socket: LiveSocket = {
        opener: undefined,
        holder: undefined,
        stage: 'greeting',
        greeting: createDeferred<void>(),
        decision: createDeferred<'ok' | 'transport'>(),
        mailReached: false,
        mailInFlight: false,
        sawSecondMail: false,
        closing: false,
      }
      sockets.push(socket)

      const fail = (error: unknown): void => {
        if (!socket.closing) {
          failures.push(error instanceof Error ? error.message : String(error))
        }
      }

      const readLine = async (): Promise<string> => {
        while (true) {
          const lineEnd = buffer.indexOf(CRLF)
          if (lineEnd >= 0) {
            const line = buffer.slice(0, lineEnd)
            buffer = buffer.slice(lineEnd + CRLF.length)
            return line
          }
          const chunk = await reader.read()
          if (chunk.done) {
            throw new Error('mock SMTP client closed the stream')
          }
          buffer += decoder.decode(chunk.value, { stream: true })
        }
      }

      const write = (value: string): Promise<void> => writer.write(encoder.encode(value))

      tasks.push(
        (async () => {
          try {
            await socket.greeting.promise
            await write('220 smtp.example.com ready\r\n')
            const ehlo = await readLine()
            if (!ehlo.startsWith('EHLO ')) {
              throw new Error(`expected EHLO, received ${ehlo}`)
            }
            await write('250 smtp.example.com\r\n')
            socket.stage = 'session'
            while (socket.stage === 'session') {
              const line = await readLine()
              if (line.startsWith('QUIT')) {
                await write('221 Bye\r\n')
                return
              }
              if (line.startsWith('RSET')) {
                await write('250 OK\r\n')
                continue
              }
              if (!line.startsWith('MAIL FROM:')) {
                throw new Error(`unexpected SMTP command ${line}`)
              }
              if (socket.mailInFlight) {
                socket.sawSecondMail = true
              }
              socket.mailInFlight = true
              socket.mailReached = true
              const decision = socket.decision
              const kind = await decision.promise
              socket.mailInFlight = false
              socket.mailReached = false
              socket.holder = undefined
              socket.decision = createDeferred<'ok' | 'transport'>()
              if (kind === 'transport') {
                await writer.close()
                return
              }
              await write('250 OK\r\n')
              const rcpt = await readLine()
              if (!rcpt.startsWith('RCPT TO:')) {
                throw new Error(`expected RCPT, received ${rcpt}`)
              }
              await write('250 Accepted\r\n')
              const data = await readLine()
              if (data !== 'DATA') {
                throw new Error(`expected DATA, received ${data}`)
              }
              await write('354 Continue\r\n')
              while ((await readLine()) !== '.') {
                // The message body ends at the SMTP dot line.
              }
              await write('250 queued\r\n')
            }
          } catch (error) {
            fail(error)
          } finally {
            markDown(socket)
            await reader.cancel().catch(() => {})
            await writer.close().catch(() => {})
          }
        })(),
      )

      const smtpSocket: SmtpSocket = {
        readable: serverToClient.readable,
        writable: clientToServer.writable,
        opened: Promise.resolve(),
        close: async () => {
          socket.closing = true
          socket.greeting.reject(new Error('socket closed'))
          socket.decision.reject(new Error('socket closed'))
          await reader.cancel().catch(() => {})
          await writer.close().catch(() => {})
          markDown(socket)
        },
      }
      return smtpSocket
    },
  }

  const smtp = new SmtpTransport({
    connector,
    hostname: 'smtp.example.com',
    pool: { idleTimeout: idleMs, maxConnections: 2, maxMessages: 2 },
    port: 25,
    secure: false,
  })

  const assign = (view: View): void => {
    const openers = new Set(
      sockets.flatMap((socket) =>
        socket.stage === 'greeting' && socket.opener !== undefined ? [socket.opener] : [],
      ),
    )
    const unassigned = sockets.filter(
      (socket) => socket.stage === 'greeting' && socket.opener === undefined,
    )
    // New connects are allocated lowest id first, which is also connect() order.
    const owners = CONNS.filter((id) => view.connPhase[id] === 'opening')
      .sort((left, right) => left - right)
      .map((id) => view.owner[id] ?? 0)
    let cursor = 0
    for (const owner of owners) {
      if (owner === 0 || openers.has(owner)) {
        continue
      }
      const socket = unassigned[cursor]
      if (socket === undefined) {
        break
      }
      socket.opener = owner
      openers.add(owner)
      cursor += 1
    }

    const holding = CLIENTS.filter((client) => view.clientPhase[client] === 'holding')
    const waitingForMail = holding.filter(
      (client) => !sockets.some((socket) => socket.holder === client && socket.mailReached),
    )
    const available = sockets.filter(
      (socket) => socket.stage !== 'down' && socket.mailReached && socket.holder === undefined,
    )
    if (waitingForMail.length > 1 || available.length > 1) {
      throw new Error(
        `ambiguous MAIL holders clients=${waitingForMail.join(',')} sockets=${available.length}`,
      )
    }
    if (waitingForMail.length === 1 && available.length === 1) {
      const socket = available[0]
      const client = waitingForMail[0]
      if (socket !== undefined && client !== undefined) {
        socket.holder = client
      }
    }
  }

  const mismatch = (view: View): string | undefined => {
    if (failures.length > 0) {
      return failures.join('; ')
    }
    if (sockets.some((socket) => socket.sawSecondMail)) {
      return 'two MAIL commands were in flight on one socket'
    }
    if (!view.presendKept) {
      return 'the model dropped a connection after a pre-send failure'
    }
    if (liveCount() !== occupiedCount(view)) {
      return `live sockets ${liveCount()} but the model has ${occupiedCount(view)} occupied`
    }
    for (const client of CLIENTS) {
      const phase = view.clientPhase[client]
      const run = clients.get(client)
      const pending = run !== undefined && !run.settled
      const active = phase === 'waiting' || phase === 'opening' || phase === 'holding'
      if (active && !pending) {
        return `client ${client} is ${phase} in the model but the send has settled`
      }
      if (!active && pending) {
        return `client ${client} is ${phase} in the model but the send is still pending`
      }
      if (
        phase === 'opening' &&
        !sockets.some((socket) => socket.opener === client && socket.stage === 'greeting')
      ) {
        return `client ${client} is opening but no socket is waiting for a greeting`
      }
      if (
        phase === 'holding' &&
        !sockets.some((socket) => socket.holder === client && socket.mailReached)
      ) {
        return `client ${client} is holding but no socket has reached MAIL`
      }
    }
    return undefined
  }

  const waitUntil = async (view: View, label: string): Promise<void> => {
    const deadline = Date.now() + 2_000
    let problem = mismatch(view)
    while (problem !== undefined && Date.now() < deadline) {
      assign(view)
      problem = mismatch(view)
      if (problem === undefined) {
        return
      }
      await Bun.sleep(5)
    }
    assign(view)
    problem = mismatch(view)
    if (problem !== undefined) {
      throw new Error(`${name} ${label}: ${problem}`)
    }
  }

  const start = (client: number, kind: Kind): void => {
    const controller = new AbortController()
    const run: ClientRun = { controller, settled: false }
    clients.set(client, run)
    const task = smtp.send(messageFor(client, kind), { signal: controller.signal })
    void task.then(
      () => {
        run.settled = true
      },
      () => {
        run.settled = true
      },
    )
  }

  try {
    for (let index = 1; index < states.length; index += 1) {
      const before = states[index - 1]
      const after = states[index]
      if (before === undefined || after === undefined) {
        throw new Error(`${name} is missing state ${index}`)
      }
      const label = `step ${index} ${after.action}(${after.client})`
      if (after.action === 'start') {
        const kind =
          after.clientPhase[after.client] === 'free' ? 'presend' : after.outcome[after.client]
        if (kind !== 'ok' && kind !== 'presend' && kind !== 'transport') {
          throw new Error(`${name} ${label} has outcome ${kind}`)
        }
        start(after.client, kind)
      } else if (after.action === 'finishOpen') {
        const socket = sockets.find(
          (entry) => entry.opener === after.client && entry.stage === 'greeting',
        )
        if (socket === undefined) {
          throw new Error(`${name} ${label} has no greeting socket`)
        }
        socket.greeting.resolve()
      } else if (after.action === 'finishSend') {
        const kind = before.outcome[after.client]
        if (kind !== 'ok' && kind !== 'transport') {
          throw new Error(`${name} ${label} cannot finish outcome ${kind}`)
        }
        const socket = sockets.find((entry) => entry.holder === after.client && entry.mailReached)
        if (socket === undefined) {
          throw new Error(`${name} ${label} has no MAIL in flight`)
        }
        socket.decision.resolve(kind)
      } else if (after.action === 'abort') {
        const run = clients.get(after.client)
        if (run === undefined) {
          throw new Error(`${name} ${label} has no send to abort`)
        }
        run.controller.abort()
      } else if (after.action === 'idle') {
        if (idleMs === HELD_IDLE_MS) {
          throw new Error(
            `${name} ${label} retires an idle connection. Random traces keep that timer from firing; drive idle with a short timeout.`,
          )
        }
        await Bun.sleep(idleMs + 50)
      } else if (after.action === 'close') {
        const finished = await Promise.race([
          smtp.close().then(() => true),
          Bun.sleep(2_000).then(() => false),
        ])
        if (!finished) {
          throw new Error(`${name} ${label} left a connect in flight`)
        }
      } else if (after.action !== 'init') {
        throw new Error(`${name} has unknown action ${after.action}`)
      }
      await waitUntil(after, label)
      if (after.action === 'close') {
        const closedSend = await smtp.send(messageFor(1, 'ok')).then(
          () => undefined,
          (error: unknown) => error,
        )
        if (!(closedSend instanceof SmtpTransportClosedError)) {
          throw new Error(`${name} ${label} did not reject a send after close`)
        }
      }
    }
  } finally {
    for (const socket of sockets) {
      socket.closing = true
      socket.greeting.reject(new Error('cleanup'))
      socket.decision.reject(new Error('cleanup'))
    }
    await smtp.close().catch(() => {})
    await Promise.allSettled(tasks)
  }
}
