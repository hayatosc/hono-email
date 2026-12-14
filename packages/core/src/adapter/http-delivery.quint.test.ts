import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { FallbackAdapter } from './fallback'
import type { EmailMessage, SendEmailReceipt } from './index'
import { ResendAdapter, type ResendFetch, type ResendFetchInit } from './resend'

const repoRoot = join(import.meta.dir, '../../../..')
const specPath = join(repoRoot, 'tools/formal/http-delivery/delivery.qnt')
const quintBin = join(repoRoot, 'node_modules/.bin/quint')
const QUINT_TIMEOUT_MS = 60_000

const message: EmailMessage = {
  from: 'sender@example.com',
  to: 'recipient@example.com',
  subject: 'Hi',
  html: '<p>Hi</p>',
  text: 'Hi',
}

type Kind =
  | 'ok'
  | 'rate'
  | 'server'
  | 'client'
  | 'status408'
  | 'drop'
  | 'timeout'
  | 'unconfirmed'
  | 'explicit2xx'
  | 'abort'

type Trace = {
  kinds: Kind[]
  attempts: number
  fallbackSends: number
  permanent: boolean
  last: string
  phase: string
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

const asKind = (value: unknown): Kind => {
  if (
    value === 'ok' ||
    value === 'rate' ||
    value === 'server' ||
    value === 'client' ||
    value === 'status408' ||
    value === 'drop' ||
    value === 'timeout' ||
    value === 'unconfirmed' ||
    value === 'explicit2xx' ||
    value === 'abort'
  ) {
    return value
  }
  throw new Error(`unexpected outcome ${String(value)}`)
}

const readTraces = (directory: string): Trace[] => {
  const traces: Trace[] = []
  for (const name of readdirSync(directory).filter((entry) => entry.endsWith('.itf.json'))) {
    const parsed: unknown = JSON.parse(readFileSync(join(directory, name), 'utf8'))
    if (!isRecord(parsed) || !Array.isArray(parsed.states)) {
      throw new Error(`${name} has no states`)
    }
    const kinds: Kind[] = []
    let lastState: Record<string, unknown> | undefined
    for (const state of parsed.states) {
      if (!isRecord(state)) {
        throw new Error(`${name} has a state that is not an object`)
      }
      lastState = state
      if (field(state, 'actionTaken') === 'attempt') {
        kinds.push(asKind(field(state, 'last')))
      }
    }
    if (lastState === undefined) {
      throw new Error(`${name} is empty`)
    }
    traces.push({
      kinds,
      attempts: asInt(field(lastState, 'attempts')),
      fallbackSends: asInt(field(lastState, 'fallbackSends')),
      permanent: field(lastState, 'permanent') === true,
      last: String(field(lastState, 'last')),
      phase: String(field(lastState, 'phase')),
    })
  }
  return traces
}

const responseFor = (kind: Kind): Response => {
  if (kind === 'ok') {
    return new Response(JSON.stringify({ id: 'email-id' }), { status: 200 })
  }
  if (kind === 'rate') {
    return new Response(JSON.stringify({ message: 'slow down' }), { status: 429 })
  }
  if (kind === 'server') {
    return new Response(JSON.stringify({ message: 'down' }), { status: 500 })
  }
  if (kind === 'client') {
    return new Response(JSON.stringify({ message: 'bad' }), { status: 422 })
  }
  if (kind === 'status408') {
    return new Response(JSON.stringify({ message: 'waited' }), { status: 408 })
  }
  if (kind === 'explicit2xx') {
    return new Response(JSON.stringify({ name: 'invalid', message: 'bad' }), { status: 200 })
  }
  return new Response('', { status: 200 })
}

const replay = async (
  trace: Trace,
): Promise<{ fetchCalls: number; fallbackSends: number; receipt: SendEmailReceipt }> => {
  let cursor = 0
  const controller = new AbortController()
  const fetchImplementation: ResendFetch = async (_input: string, init: ResendFetchInit) => {
    const kind = trace.kinds[cursor]
    cursor += 1
    if (kind === undefined) {
      throw new Error(`fetch ran past the trace (${trace.kinds.join(',')})`)
    }
    if (kind === 'abort') {
      controller.abort()
      throw new DOMException('The operation was aborted.', 'AbortError')
    }
    if (kind === 'drop') {
      throw new TypeError('fetch failed')
    }
    if (kind === 'timeout') {
      await new Promise<never>((_resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error('the scripted timeout did not abort the request'))
        }, 1000)
        const abort = () => {
          clearTimeout(timer)
          reject(new DOMException('The operation was aborted.', 'AbortError'))
        }
        if (init.signal?.aborted) {
          abort()
          return
        }
        init.signal?.addEventListener('abort', abort, { once: true })
      })
    }
    return responseFor(kind)
  }

  let fallbackSends = 0
  const receipt = await FallbackAdapter([
    ResendAdapter({
      apiKey: 'test',
      fetch: fetchImplementation,
      retry: { maxAttempts: 3, initialInterval: 0, maxInterval: 0 },
      timeout: 20,
    }),
    {
      async send(): Promise<SendEmailReceipt> {
        fallbackSends += 1
        return {
          successful: true,
          accepted: ['recipient@example.com'],
          messageId: 'backup',
          rejected: [],
          response: 'backup',
        }
      },
    },
  ]).send(message, { signal: controller.signal })

  return { fetchCalls: cursor, fallbackSends, receipt }
}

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

describe('HTTP delivery Quint model', () => {
  test('the fixed model passes, and the old unconfirmed and timeout handling resent', () => {
    const tests = runQuint(['test', specPath, '--main', 'delivery'])
    expect(tests.status, tests.output).toBe(0)

    const fixed = runQuint([
      'run',
      specPath,
      '--main',
      'delivery',
      '--backend',
      'rust',
      '--max-samples',
      '80',
      '--max-steps',
      '12',
      '--seed',
      '1',
    ])
    expect(fixed.status, fixed.output).toBe(0)

    const historical = runQuint([
      'run',
      specPath,
      '--main',
      'delivery_historical',
      '--backend',
      'rust',
      '--max-samples',
      '200',
      '--max-steps',
      '12',
      '--seed',
      '1',
      '--invariant',
      'unconfirmedDoesNotFallBack',
    ])
    expect(historical.status, historical.output).toBe(1)
    expect(historical.output).toContain('unconfirmedDoesNotFallBack')

    const timeoutHistorical = runQuint([
      'run',
      specPath,
      '--main',
      'delivery_timeout_historical',
      '--backend',
      'rust',
      '--max-samples',
      '200',
      '--max-steps',
      '12',
      '--seed',
      '1',
      '--invariant',
      'timeoutIsNotResent',
    ])
    expect(timeoutHistorical.status, timeoutHistorical.output).toBe(1)
    expect(timeoutHistorical.output).toContain('timeoutIsNotResent')
  }, 120_000)

  test('replays finished Quint traces on Resend and FallbackAdapter', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'http-delivery-'))
    const generated = runQuint([
      'run',
      specPath,
      '--main',
      'delivery',
      '--backend',
      'rust',
      '--mbt',
      '--max-samples',
      '20',
      '--max-steps',
      '12',
      '--n-traces',
      '4',
      '--seed',
      '1',
      '--out-itf',
      join(directory, 'trace{seq}.itf.json'),
    ])
    expect(generated.status, generated.output).toBe(0)

    const finished = readTraces(directory).filter((trace) => trace.phase === 'done')
    expect(finished.length).toBeGreaterThan(0)

    for (const trace of finished) {
      const result = await replay(trace)
      const label = trace.kinds.join(',')
      const fallbackExpected =
        trace.fallbackSends === 1 ||
        (trace.last !== 'ok' && trace.last !== 'abort' && trace.last !== 'none' && !trace.permanent)
      expect(result.fetchCalls, label).toBe(trace.attempts)
      expect(result.fallbackSends, label).toBe(fallbackExpected ? 1 : 0)
      if (trace.last === 'ok' || fallbackExpected) {
        expect(result.receipt.successful, label).toBe(true)
        continue
      }
      expect(result.receipt.successful, label).toBe(false)
      if (!result.receipt.successful) {
        expect(result.receipt.permanent === true, label).toBe(trace.permanent)
      }
    }
  }, 120_000)
})
