import type {
  Branch, Check, CheckOperator, CheckResult, ConditionOperator, Extraction, Flow, FlowNode, FlowRun, FlowStep, HttpResponse, HttpResult, PreparedRequest, Collection
} from './types'
import { getPath, toText } from './jsonPath'
import { prepareRequest } from './prepare'
import { effectiveAuth, locate } from './tree'
import { resolveText, scopedLookup, toRecord, type Lookup } from './variables'

const MAX_STEPS = 1000

export interface EngineOptions {
  collections: Collection[]
  environment: Record<string, string>
  send: (request: PreparedRequest) => Promise<HttpResult>
  signal: AbortSignal
  onUpdate?: (run: FlowRun) => void
}

/** A mistake in the flow itself. It ends the run instead of taking the failure branch. */
class FlowError extends Error {}

interface Outcome {
  branch: Branch | null
  status: 'success' | 'failed'
  message: string
}

/** Matches `any`, `200`, `2xx` and `200-204`, separated by commas. Empty means 2xx. */
export function statusMatches(status: number, pattern: string): boolean {
  return (pattern.trim() || '2xx').split(',').map((p) => p.trim().toLowerCase()).filter(Boolean).some((part) => {
    if (part === 'any') return true
    const range = /^(\d{3})\s*-\s*(\d{3})$/.exec(part)
    if (range) return status >= Number(range[1]) && status <= Number(range[2])
    return /^[\dx]{3}$/.test(part) && [...part].every((c, i) => c === 'x' || c === String(status)[i])
  })
}

const toNumber = (text: string): number => (text.trim() ? Number(text) : NaN)

export function compare(left: string, operator: ConditionOperator, right: string): boolean {
  switch (operator) {
    case 'equals': return left === right
    case 'notEquals': return left !== right
    case 'contains': return left.includes(right)
    case 'notContains': return !left.includes(right)
    case 'greaterThan': return toNumber(left) > toNumber(right)
    case 'lessThan': return toNumber(left) < toNumber(right)
    case 'isEmpty': return left === ''
    case 'isNotEmpty': return left !== ''
    case 'matches':
      try { return new RegExp(right).test(left) } catch { throw new FlowError(`"${right}" is not a valid regular expression`) }
  }
}

export const operatorLabels: Record<CheckOperator, string> = {
  equals: 'equals', notEquals: 'does not equal', contains: 'contains', notContains: 'does not contain',
  greaterThan: 'is greater than', lessThan: 'is less than', isEmpty: 'is empty', isNotEmpty: 'is not empty',
  matches: 'matches regex', exists: 'exists', notExists: 'does not exist'
}

/** Operators that test a value on its own, without a second value to compare it with. */
export const isUnary = (operator: CheckOperator): boolean => ['isEmpty', 'isNotEmpty', 'exists', 'notExists'].includes(operator)

/** Tests one success rule. `resolve` fills in variables. */
export function runCheck(check: Check, response: HttpResponse, resolve: (text: string) => string): CheckResult {
  const { source, operator } = check
  let value: unknown
  let subject = ''
  switch (source) {
    case 'status': value = response.status; subject = 'Status'; break
    case 'time': value = response.timeMs; subject = 'Response time'; break
    case 'bodyText': value = response.body; subject = 'Body text'; break
    case 'value': value = resolve(check.path); subject = check.path || '(empty)'; break
    case 'header':
      subject = `Header ${check.path}`
      value = response.headers.filter(([k]) => k.toLowerCase() === check.path.trim().toLowerCase()).map(([, v]) => v).join(', ') || undefined
      break
    case 'body':
      subject = `Body ${check.path || '(whole)'}`
      try { value = getPath(JSON.parse(response.body), check.path) } catch { /* not JSON, so there is no value */ }
  }
  const expected = isUnary(operator) ? '' : resolve(check.expected)
  const blank = value === undefined || value === null || value === '' || (typeof value === 'object' && Object.keys(value).length === 0)
  const passed = operator === 'exists' ? value !== undefined
    : operator === 'notExists' ? value === undefined
    : operator === 'isEmpty' ? blank
    : operator === 'isNotEmpty' ? !blank
    : compare(toText(value), operator, expected)
  return {
    label: `${subject} ${operatorLabels[operator]}${isUnary(operator) ? '' : ` "${expected}"`}`,
    actual: value === undefined ? 'nothing' : `"${toText(value).slice(0, 200)}"`,
    passed
  }
}

export function extract(response: HttpResponse, rule: Extraction): string | undefined {
  if (rule.source === 'status') return String(response.status)
  if (rule.source === 'header') {
    return response.headers.find(([k]) => k.toLowerCase() === rule.path.trim().toLowerCase())?.[1]
  }
  if (!rule.path.trim()) return response.body
  try {
    const value = getPath(JSON.parse(response.body), rule.path)
    return value === undefined || value === null ? undefined : toText(value)
  } catch { return undefined }
}

/** `$response.status`, `$response.body.some.path` and `$response.headers.name`. */
function responseValue(name: string, response: HttpResponse | undefined): string | undefined {
  const match = /^\$response\.(status|body|headers)(?:\.?(.*))$/.exec(name)
  if (!match || !response) return undefined
  const source = match[1] === 'headers' ? 'header' : (match[1] as 'status' | 'body')
  // A missing field reads as empty so that conditions can test for it.
  return extract(response, { id: '', variable: '', source, path: match[2] ?? '' }) ?? ''
}

export async function runFlow(flow: Flow, options: EngineOptions): Promise<FlowRun> {
  const { signal, collections } = options
  const variables: Record<string, string> = { ...toRecord(flow.inputs) }
  const run: FlowRun = { status: 'running', message: '', steps: [], variables }
  const runs = new Map<string, number>()
  let collectionVars: Record<string, string> = {}
  let last: HttpResponse | undefined

  const publish = (): void => options.onUpdate?.({ ...run, steps: run.steps.map((s) => ({ ...s })), variables: { ...variables } })
  const finish = (status: FlowRun['status'], message: string): FlowRun => {
    run.status = status
    run.message = message
    publish()
    return run
  }

  const lookup: Lookup = (name) =>
    responseValue(name, last) ?? scopedLookup(variables, options.environment, collectionVars)(name)
  const requireResolved = (missing: Iterable<string>): void => {
    const names = [...missing]
    if (names.length) throw new FlowError(`Unknown variable: ${names.map((n) => `{{${n}}}`).join(', ')}`)
  }
  const resolve = (text: string): string => {
    const missing = new Set<string>()
    const value = resolveText(text, lookup, missing)
    requireResolved(missing)
    return value
  }

  const execute = async (node: FlowNode, step: FlowStep): Promise<Outcome> => {
    const { data } = node
    switch (data.kind) {
      case 'start': return { branch: 'next', status: 'success', message: 'Flow started' }
      case 'stop': return { branch: null, status: data.result, message: data.message ? resolve(data.message) : `Stopped as ${data.result}` }
      case 'delay':
        await sleep(data.ms, signal)
        return { branch: 'next', status: 'success', message: `Waited ${data.ms} ms` }
      case 'set': {
        for (const row of data.variables.filter((v) => v.enabled && v.key)) {
          variables[row.key] = resolve(row.value)
          step.saved.push({ name: row.key, value: variables[row.key]! })
        }
        return { branch: 'next', status: 'success', message: `Set ${step.saved.length} variable(s)` }
      }
      case 'condition': {
        const left = resolve(data.left)
        const right = isUnary(data.operator) ? '' : resolve(data.right)
        const result = compare(left, data.operator, right)
        return { branch: result ? 'true' : 'false', status: 'success', message: `"${left.slice(0, 80)}" ${operatorLabels[data.operator]}${isUnary(data.operator) ? '' : ` "${right.slice(0, 80)}"`}: ${result}` }
      }
      case 'request': {
        const located = locate(collections, data.requestId)
        if (located?.item.type !== 'request') throw new FlowError('No request is selected, or it was deleted')
        const count = (runs.get(node.id) ?? 0) + 1
        runs.set(node.id, count)
        if (count > data.maxRuns) throw new FlowError(`Stopped a loop: this block already ran ${data.maxRuns} time(s)`)

        collectionVars = toRecord(located.collection.variables)
        const prepared = prepareRequest(located.item, effectiveAuth(located), lookup)
        requireResolved(prepared.missing)
        step.request = prepared.request
        publish()

        const result = await options.send(prepared.request)
        if (!result.ok) {
          last = undefined
          return { branch: 'failure', status: 'failed', message: result.error }
        }
        last = step.response = result.response
        const label = `${last.status} ${last.statusText}`.trim()
        if (!statusMatches(last.status, data.successStatus)) return { branch: 'failure', status: 'failed', message: label }

        if (data.checks.length) {
          const response = last
          step.checks = data.checks.map((check) => runCheck(check, response, resolve))
          const failed = step.checks.filter((c) => !c.passed)
          if (data.checkMode === 'any' ? failed.length === step.checks.length : failed.length > 0) {
            const [first] = failed
            const more = failed.length > 1 ? ` (and ${failed.length - 1} more)` : ''
            return { branch: 'failure', status: 'failed', message: `${label}, but a rule failed: ${first!.label}, got ${first!.actual}${more}` }
          }
        }

        for (const rule of data.extractions.filter((r) => r.variable)) {
          const value = extract(last, rule)
          if (value === undefined) {
            return { branch: 'failure', status: 'failed', message: `${label}, but ${rule.source} "${rule.path}" was not found for {{${rule.variable}}}` }
          }
          variables[rule.variable] = value
          step.saved.push({ name: rule.variable, value })
        }
        return { branch: 'success', status: 'success', message: label }
      }
    }
  }

  let node = flow.nodes.find((n) => n.data.kind === 'start')
  if (!node) return finish('failed', 'The flow has no Start block')

  while (node) {
    if (signal.aborted) return finish('cancelled', 'Run cancelled')
    if (run.steps.length >= MAX_STEPS) return finish('failed', `Stopped after ${MAX_STEPS} steps`)
    const step: FlowStep = {
      index: run.steps.length, nodeId: node.id, kind: node.data.kind, title: nodeTitle(node, collections),
      status: 'running', message: '', saved: []
    }
    run.steps.push(step)
    publish()

    const started = performance.now()
    let outcome: Outcome
    try {
      outcome = await execute(node, step)
    } catch (error) {
      if (!signal.aborted) {
        step.status = 'error'
        step.message = error instanceof Error ? error.message : String(error)
        return finish('failed', `${step.title}: ${step.message}`)
      }
      outcome = { branch: null, status: 'failed', message: 'Cancelled' }
    }
    step.timeMs = Math.round(performance.now() - started)
    step.status = outcome.status
    step.message = outcome.message
    if (signal.aborted) {
      step.status = 'failed'
      step.message = 'Cancelled'
      return finish('cancelled', 'Run cancelled')
    }
    if (outcome.branch) step.branch = outcome.branch
    publish()

    const current: FlowNode = node
    const edge = outcome.branch && flow.edges.find((e) => e.source === current.id && e.sourceHandle === outcome.branch)
    node = edge ? flow.nodes.find((n) => n.id === edge.target) : undefined
    if (!node) {
      return outcome.status === 'success'
        ? finish('success', data(current) === 'stop' ? outcome.message : 'Flow completed')
        : finish('failed', `${step.title}: ${outcome.message}`)
    }
  }
  return finish('success', 'Flow completed')
}

const data = (node: FlowNode): string => node.data.kind

export function nodeTitle(node: FlowNode, collections: Collection[]): string {
  switch (node.data.kind) {
    case 'start': return 'Start'
    case 'request': return locate(collections, node.data.requestId)?.item.name ?? 'Missing request'
    case 'condition': return 'Condition'
    case 'set': return 'Set variables'
    case 'delay': return 'Delay'
    case 'stop': return 'Stop'
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const onAbort = (): void => { clearTimeout(timer); reject(new Error('Cancelled')) }
    const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve() }, Math.max(0, ms))
    signal.addEventListener('abort', onAbort, { once: true })
  })
}
