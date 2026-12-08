import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import VoidEmailAdapter, { type EmailMessage, type VoidEmailSendResult } from '.'
import { FallbackAdapter } from '../fallback'
import type { SendEmailReceipt } from '../index'

const repoRoot = join(import.meta.dir, '../../../../..')
const specPath = join(repoRoot, 'tools/formal/void-receipt/receipt.qnt')
const quintBin = join(repoRoot, 'node_modules/.bin/quint')
const QUINT_TIMEOUT_MS = 60_000

const leftAddress = 'a@example.com'
const rightAddress = 'b@example.com'

const message: EmailMessage = {
  from: 'sender@example.com',
  to: leftAddress,
  cc: rightAddress,
  subject: 'Hi',
  html: '<p>Hi</p>',
  text: 'Hi',
}

type Trace = {
  left: string
  right: string
  shape: string
  accepted: number
  rejected: number
  permanent: boolean
  fallback: number
  classified: boolean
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
      left: String(field(last, 'left')),
      right: String(field(last, 'right')),
      shape: String(field(last, 'shape')),
      accepted: asInt(field(last, 'accepted')),
      rejected: asInt(field(last, 'rejected')),
      permanent: field(last, 'permanent') === true,
      fallback: asInt(field(last, 'fallback')),
      classified: field(last, 'classified') === true,
    })
  }
  return traces
}

type Delivery =
  | { ok: true; recipient: string; messageId: string }
  | {
      ok: false
      recipient: string
      error: { code: string; message: string }
      state: string
    }

const deliveryFor = (recipient: string, tag: string): Delivery | undefined => {
  if (tag === 'missing') {
    return undefined
  }
  if (tag === 'ok') {
    return { ok: true, recipient, messageId: `id-${recipient}` }
  }
  if (tag === 'transient') {
    return {
      ok: false,
      recipient,
      error: { code: 'QUOTA_EXCEEDED', message: 'quota' },
      state: 'failed',
    }
  }
  if (tag === 'permanent') {
    return {
      ok: false,
      recipient,
      error: { code: 'INVALID_TO', message: 'bad' },
      state: 'rejected',
    }
  }
  if (tag === 'uncertain') {
    return {
      ok: false,
      recipient,
      error: { code: 'UPSTREAM_ERROR', message: 'unconfirmed' },
      state: 'attempt_started',
    }
  }
  throw new Error(`unexpected delivery tag ${tag}`)
}

const resultFor = (trace: Trace): VoidEmailSendResult | undefined => {
  if (trace.shape === 'throw') {
    return undefined
  }
  if (trace.shape === 'deliveries') {
    const deliveries = [
      deliveryFor(leftAddress, trace.left),
      deliveryFor(rightAddress, trace.right),
    ].filter((delivery): delivery is Delivery => delivery !== undefined)
    return { ok: false, deliveries }
  }
  if (trace.shape === 'success') {
    return {
      ok: true,
      ids: [
        { recipient: leftAddress, messageId: 'm1' },
        { recipient: rightAddress, messageId: 'm2' },
      ],
    }
  }
  if (trace.shape === 'success_bad') {
    return {
      ok: true,
      ids: [
        { recipient: leftAddress, messageId: ' ' },
        { recipient: rightAddress, messageId: 'm2' },
      ],
    }
  }
  if (trace.shape === 'request_permanent') {
    return { ok: false, error: { code: 'INVALID_FROM', message: 'bad from' } }
  }
  if (trace.shape === 'request_transient') {
    return { ok: false, error: { code: 'UPSTREAM_ERROR', message: 'down' } }
  }
  if (trace.shape === 'request_unknown') {
    return { ok: false, error: { code: 'OUTCOME_UNKNOWN', message: 'unknown' } }
  }
  throw new Error(`unexpected shape ${trace.shape}`)
}

const replay = async (
  trace: Trace,
): Promise<{ fallbackSends: number; receipt: SendEmailReceipt }> => {
  const result = resultFor(trace)
  let fallbackSends = 0
  const receipt = await FallbackAdapter([
    VoidEmailAdapter({
      sendEmail: async () => {
        if (result === undefined) {
          throw new Error('sdk threw')
        }
        return result
      },
    }),
    {
      async send(): Promise<SendEmailReceipt> {
        fallbackSends += 1
        return {
          successful: true,
          accepted: [leftAddress, rightAddress],
          messageId: 'backup',
          rejected: [],
          response: 'backup',
        }
      },
    },
  ]).send(message)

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

describe('Void receipt Quint model', () => {
  test('the receipt model holds', () => {
    const tests = runQuint(['test', specPath, '--main', 'void_receipt'])
    expect(tests.status, tests.output).toBe(0)

    const explored = runQuint([
      'run',
      specPath,
      '--main',
      'void_receipt',
      '--backend',
      'rust',
      '--max-samples',
      '200',
      '--max-steps',
      '4',
      '--seed',
      '1',
    ])
    expect(explored.status, explored.output).toBe(0)
  }, 120_000)

  test('replays Quint traces on VoidEmailAdapter and FallbackAdapter', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'void-receipt-'))
    const generated = runQuint([
      'run',
      specPath,
      '--main',
      'void_receipt',
      '--backend',
      'rust',
      '--mbt',
      '--max-samples',
      '40',
      '--max-steps',
      '4',
      '--n-traces',
      '20',
      '--seed',
      '1',
      '--out-itf',
      join(directory, 'trace{seq}.itf.json'),
    ])
    expect(generated.status, generated.output).toBe(0)

    const traces = readTraces(directory).filter((trace) => trace.classified)
    expect(traces.length).toBeGreaterThan(0)

    for (const trace of traces) {
      const result = await replay(trace)
      const label = `${trace.shape} ${trace.left}/${trace.right}`
      expect(result.fallbackSends, label).toBe(trace.fallback)
      if (trace.shape === 'success' || trace.fallback === 1) {
        expect(result.receipt.successful, label).toBe(true)
        continue
      }
      expect(result.receipt.successful, label).toBe(false)
      if (!result.receipt.successful) {
        expect(result.receipt.permanent === true, label).toBe(trace.permanent)
        expect(result.receipt.accepted, label).toHaveLength(trace.accepted)
        expect(result.receipt.rejected, label).toHaveLength(trace.rejected)
      }
    }
  }, 120_000)
})
