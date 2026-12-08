import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { FallbackAdapter } from './fallback'
import type { EmailMessage, SendEmailReceipt } from './index'
import { ResendAdapter, type ResendFetch } from './resend'

const repoRoot = join(import.meta.dir, '../../../..')
const specPath = join(repoRoot, 'tools/formal/one-shot-stream/stream.qnt')
const quintBin = join(repoRoot, 'node_modules/.bin/quint')
const QUINT_TIMEOUT_MS = 60_000

const baseMessage: EmailMessage = {
  from: 'sender@example.com',
  to: 'recipient@example.com',
  subject: 'Hi',
  html: '<p>Hi</p>',
  text: 'Hi',
}

type Outcome = 'ok' | 'transient' | 'permanent' | 'abort' | 'none'

type Trace = {
  read: boolean
  outcome: Outcome
  permanent: boolean
  fallback: number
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

const asOutcome = (value: unknown): Outcome => {
  if (
    value === 'ok' ||
    value === 'transient' ||
    value === 'permanent' ||
    value === 'abort' ||
    value === 'none'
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
    let last: Record<string, unknown> | undefined
    for (const state of parsed.states) {
      if (!isRecord(state)) {
        throw new Error(`${name} has a state that is not an object`)
      }
      last = state
    }
    if (last === undefined) {
      throw new Error(`${name} has no final state`)
    }
    traces.push({
      read: field(last, 'read') === true,
      outcome: asOutcome(field(last, 'outcome')),
      permanent: field(last, 'permanent') === true,
      fallback: asInt(field(last, 'fallbackSends')),
      phase: String(field(last, 'phase')),
    })
  }
  return traces
}

const stream = (): ReadableStream<Uint8Array> =>
  new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array([1, 2, 3]))
      controller.close()
    },
  })

const replay = async (
  trace: Trace,
): Promise<{ fallbackSends: number; receipt: SendEmailReceipt }> => {
  const controller = new AbortController()
  const fetchImplementation: ResendFetch = async (_input, _init) => {
    if (trace.outcome === 'abort') {
      controller.abort()
      throw new DOMException('The operation was aborted.', 'AbortError')
    }
    if (trace.outcome === 'ok') {
      return new Response(JSON.stringify({ id: 'email-id' }), { status: 200 })
    }
    if (trace.outcome === 'permanent') {
      return new Response(JSON.stringify({ message: 'bad' }), { status: 422 })
    }
    return new Response('no', { status: 500 })
  }

  let fallbackSends = 0
  const receipt = await FallbackAdapter([
    ResendAdapter({
      apiKey: 'test',
      fetch: fetchImplementation,
      retry: { maxAttempts: 1, initialInterval: 0, maxInterval: 0 },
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
  ]).send(
    {
      ...baseMessage,
      ...(trace.read ? { attachments: [{ filename: 'file.bin', content: stream() }] } : {}),
    },
    { signal: controller.signal },
  )

  return { fallbackSends, receipt }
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

describe('one-shot stream Quint model', () => {
  test('the fixed model passes and an unsealed stream used to fall back', () => {
    const tests = runQuint(['test', specPath, '--main', 'stream_fallback'])
    expect(tests.status, tests.output).toBe(0)

    const fixed = runQuint([
      'run',
      specPath,
      '--main',
      'stream_fallback',
      '--backend',
      'rust',
      '--max-samples',
      '80',
      '--max-steps',
      '6',
      '--seed',
      '1',
    ])
    expect(fixed.status, fixed.output).toBe(0)

    const historical = runQuint([
      'run',
      specPath,
      '--main',
      'stream_fallback_historical',
      '--backend',
      'rust',
      '--max-samples',
      '80',
      '--max-steps',
      '6',
      '--seed',
      '1',
      '--invariant',
      'consumedTransientDoesNotFallBack',
    ])
    expect(historical.status, historical.output).toBe(1)
    expect(historical.output).toContain('consumedTransientDoesNotFallBack')
  }, 120_000)

  test('replays finished Quint traces on Resend and FallbackAdapter', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'one-shot-stream-'))
    const generated = runQuint([
      'run',
      specPath,
      '--main',
      'stream_fallback',
      '--backend',
      'rust',
      '--mbt',
      '--max-samples',
      '20',
      '--max-steps',
      '6',
      '--n-traces',
      '8',
      '--seed',
      '1',
      '--out-itf',
      join(directory, 'trace{seq}.itf.json'),
    ])
    expect(generated.status, generated.output).toBe(0)

    const finished = readTraces(directory).filter(
      (trace) => trace.phase === 'done' && trace.outcome !== 'none',
    )
    expect(finished.length).toBeGreaterThan(0)

    for (const trace of finished) {
      const result = await replay(trace)
      const label = `${trace.read ? 'read' : 'unread'} ${trace.outcome}`
      const fallbackExpected =
        trace.fallback === 1 || (trace.outcome === 'transient' && !trace.read)
      expect(result.fallbackSends, label).toBe(fallbackExpected ? 1 : 0)
      if (trace.outcome === 'ok' || fallbackExpected) {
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
