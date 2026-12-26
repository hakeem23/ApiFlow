import type { Collection, Flow, FlowRun, KeyValue, Workspace } from './types'
import { kv } from './factory'
import { nodeTitle } from './engine'
import { locate } from './tree'
import { isDynamic, resolveText, scopedLookup, toRecord } from './variables'

/** Where a piece of text is used, which decides what its variables mean. */
export interface VariableScope {
  flowId?: string
  collectionId?: string
  requestId?: string
  /** Set while editing an environment, which may not be the active one. */
  environmentId?: string
}

/** A list of variables that can hold a value. */
export interface VariablePlace { type: 'flow' | 'environment' | 'collection'; id: string; name: string }

export interface VariableInfo {
  /** `builtin` values are generated, `response` values come from the last call, `missing` has no saved value. */
  kind: 'saved' | 'builtin' | 'response' | 'missing'
  /** Where the value in use is saved. */
  place?: VariablePlace
  value: string
  /** The value with its own variables filled in, when it has any. */
  resolved?: string
  /** Where a value can be saved, best choice first. */
  places: VariablePlace[]
  /** Blocks of this flow that set the variable while it runs. */
  setBy: string[]
  /** Flows that use this request and give the variable a value there. */
  flows: string[]
  /** The value after the flow's last run, when that differs. */
  lastRun?: string
}

export const VARIABLE_TOKEN = /\{\{\s*([^{}]+?)\s*\}\}/g

const rowsOf = (ws: Workspace, place: VariablePlace): KeyValue[] | undefined =>
  place.type === 'flow' ? ws.flows.find((f) => f.id === place.id)?.inputs
    : place.type === 'environment' ? ws.environments.find((e) => e.id === place.id)?.variables
    : ws.collections.find((c) => c.id === place.id)?.variables

// When a name is listed twice, the last enabled row is the one in use.
const findRow = (rows: KeyValue[] | undefined, name: string): KeyValue | undefined => rows?.findLast((r) => r.enabled && r.key === name)

function flowCollections(ws: Workspace, flow: Flow): Collection[] {
  const found = flow.nodes.flatMap((n) => (n.data.kind === 'request' ? locate(ws.collections, n.data.requestId)?.collection ?? [] : []))
  return [...new Set(found)]
}

/** Places in the order they are searched. */
function placesFor(ws: Workspace, scope: VariableScope): VariablePlace[] {
  const flow = ws.flows.find((f) => f.id === scope.flowId)
  const environment = ws.environments.find((e) => e.id === (scope.environmentId ?? ws.activeEnvironmentId))
  const collections = flow ? flowCollections(ws, flow) : ws.collections.filter((c) => c.id === scope.collectionId)
  return [
    ...(flow ? [{ type: 'flow' as const, id: flow.id, name: flow.name }] : []),
    ...(environment ? [{ type: 'environment' as const, id: environment.id, name: environment.name }] : []),
    ...collections.map((c) => ({ type: 'collection' as const, id: c.id, name: c.name }))
  ]
}

const setters = (ws: Workspace, flow: Flow, name: string): string[] => flow.nodes
  .filter(({ data }) => (data.kind === 'request' && data.extractions.some((x) => x.variable === name)) ||
    (data.kind === 'set' && data.variables.some((v) => v.enabled && v.key === name)))
  .map((n) => nodeTitle(n, ws.collections))

export function describeVariable(name: string, scope: VariableScope, ws: Workspace, run?: FlowRun): VariableInfo {
  const places = placesFor(ws, scope)
  const flow = ws.flows.find((f) => f.id === scope.flowId)
  const info: VariableInfo = { kind: 'missing', value: '', places, setBy: flow ? setters(ws, flow, name) : [], flows: [] }
  if (name.startsWith('$response.')) return { ...info, kind: flow ? 'response' : 'missing' }

  const place = places.find((p) => findRow(rowsOf(ws, p), name))
  const lastRun = flow ? run?.variables[name] : undefined
  if (place) {
    const value = findRow(rowsOf(ws, place), name)!.value
    const lookup = scopedLookup(...places.map((p) => toRecord(rowsOf(ws, p) ?? [])))
    const resolved = resolveText(value, lookup, new Set())
    return {
      ...info, kind: 'saved', place, value, ...(resolved !== value ? { resolved } : {}),
      ...(lastRun !== undefined && lastRun !== resolved ? { lastRun } : {})
    }
  }
  if (isDynamic(name)) return { ...info, kind: 'builtin' }
  const flows = scope.requestId ? ws.flows.filter((f) =>
    f.nodes.some((n) => n.data.kind === 'request' && n.data.requestId === scope.requestId) &&
    (findRow(f.inputs, name) || setters(ws, f, name).length > 0)).map((f) => f.name) : []
  return { ...info, flows, ...(lastRun !== undefined ? { lastRun } : {}) }
}

/** Whether the variable will have a value when this text is used. */
export function hasValue(name: string, scope: VariableScope, ws: Workspace): boolean {
  const info = describeVariable(name, scope, ws)
  return info.kind !== 'missing' || info.setBy.length > 0
}

/** Changes the value in use at a place, or adds the variable there. Edits `ws` directly. */
export function setVariable(ws: Workspace, place: VariablePlace, name: string, value: string): void {
  const rows = rowsOf(ws, place)
  const row = findRow(rows, name)
  if (row) row.value = value
  else rows?.push(kv(name, value))
}
