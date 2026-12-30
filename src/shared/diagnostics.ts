import {ROOT_CONTEXT, SpanStatusCode, trace, type SpanContext} from '@opentelemetry/api'
import {
  BasicTracerProvider,
  SimpleSpanProcessor,
  type ReadableSpan,
} from '@opentelemetry/sdk-trace-base'
import {sanitizeDiagnostic} from './sanitize-diagnostic'

export const DIAGNOSTICS_AVAILABLE =
  typeof __FVM_DIAGNOSTICS__ !== 'undefined' && __FVM_DIAGNOSTICS__
export type DiagnosticDetails = Record<string, unknown>
export type DiagnosticTrace = Pick<SpanContext, 'traceId' | 'spanId' | 'traceFlags'>
export type DiagnosticRecord = {
  name: string
  traceId: string
  spanId: string
  parentSpanId?: string
  startTime: number
  durationMs: number
  context: string
  instanceId: string
  status: number
  attributes: Record<string, unknown>
  events: unknown[]
}
let scope = 'unknown'
const instanceId = DIAGNOSTICS_AVAILABLE ? crypto.randomUUID() : ''
const parents = new Map<string, DiagnosticTrace>()
let sink: ((records: DiagnosticRecord[]) => void) | null = null
const provider = DIAGNOSTICS_AVAILABLE
  ? new BasicTracerProvider({
      spanProcessors: [
        new SimpleSpanProcessor({
          export(spans, done) {
            const records = spans.map(serialize)
            if (sink) sink(records)
            else if (typeof chrome !== 'undefined' && chrome.runtime?.id) {
              try {
                chrome.runtime.sendMessage(
                  {type: 'diagnostics.append', records},
                  () => void chrome.runtime.lastError
                )
              } catch {
                /* Context was unloaded. */
              }
            }
            done({code: 0})
          },
          async shutdown() {},
        }),
      ],
    })
  : null

function serialize(span: ReadableSpan): DiagnosticRecord {
  return {
    name: span.name,
    ...span.spanContext(),
    parentSpanId: span.parentSpanContext?.spanId,
    startTime: span.startTime[0] * 1000 + span.startTime[1] / 1e6,
    durationMs: span.duration[0] * 1000 + span.duration[1] / 1e6,
    context: scope,
    instanceId,
    status: span.status.code,
    attributes: span.attributes,
    events: span.events,
  }
}
export function initializeDiagnostics(context: string, receiver?: typeof sink) {
  if (!DIAGNOSTICS_AVAILABLE) return
  scope = context
  if (receiver) sink = receiver
  diagnosticInfo('context.started', {version: chrome.runtime.getManifest().version})
}
export function adoptDiagnosticTrace(key: string, parent: DiagnosticTrace | undefined) {
  if (
    !DIAGNOSTICS_AVAILABLE ||
    !parent ||
    !/^[a-f0-9]{32}$/.test(parent.traceId) ||
    !/^[a-f0-9]{16}$/.test(parent.spanId)
  )
    return
  if (parents.size > 200) parents.delete(parents.keys().next().value!)
  parents.set(key, parent)
}
export function getDiagnosticTrace(key: string) {
  return DIAGNOSTICS_AVAILABLE ? parents.get(key) : undefined
}
export function startDiagnosticSpan(name: string, details: DiagnosticDetails = {}, root = false) {
  if (!DIAGNOSTICS_AVAILABLE) return {trace: undefined, end() {}, fail(_error: unknown) {}}
  const key = typeof details.playerId === 'string' ? details.playerId : 'runtime'
  const parent = root ? undefined : parents.get(key)
  const context = parent ? trace.setSpanContext(ROOT_CONTEXT, parent) : ROOT_CONTEXT
  const span = provider?.getTracer('fvm.local-diagnostics').startSpan(name, {}, context)
  const safe = sanitizeDiagnostic(details) as DiagnosticDetails
  if (span)
    for (const [key, value] of Object.entries(safe)) {
      if (value !== undefined)
        span.setAttribute(
          key,
          typeof value === 'object' ? JSON.stringify(value) : (value as string | number | boolean)
        )
    }
  return {
    trace: span?.spanContext(),
    end() {
      span?.end()
    },
    fail(error: unknown) {
      span?.setStatus({code: SpanStatusCode.ERROR})
      span?.setAttribute('error', JSON.stringify(sanitizeDiagnostic(describeError(error))))
      span?.end()
    },
  }
}
export function diagnosticInfo(event: string, details: DiagnosticDetails = {}) {
  if (!DIAGNOSTICS_AVAILABLE) return
  startDiagnosticSpan(event, details).end()
}
export function diagnosticError(event: string, error: unknown, details: DiagnosticDetails = {}) {
  if (!DIAGNOSTICS_AVAILABLE) return
  startDiagnosticSpan(event, details).fail(error)
}
export function describeError(error: unknown) {
  return error instanceof Error
    ? {name: error.name, message: error.message, stack: error.stack}
    : {message: String(error)}
}
