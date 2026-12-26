import type { ApiRequest, Collection, Flow, FlowNodeData, Folder, KeyValue, NodeKind, RequestBody, Workspace } from './types'

export const newId = (): string => globalThis.crypto.randomUUID()

export const kv = (key = '', value = '', enabled = true): KeyValue => ({ id: newId(), key, value, enabled })

export const emptyBody = (): RequestBody => ({
  mode: 'none', language: 'json', text: '', graphqlVariables: '', fields: [], filePath: ''
})

export const newRequest = (init: Partial<ApiRequest> = {}): ApiRequest => ({
  type: 'request', id: newId(), name: 'New request', method: 'GET', url: '',
  params: [], pathVars: [], headers: [], auth: { type: 'inherit' }, body: emptyBody(), ...init
})

export const newFolder = (init: Partial<Folder> = {}): Folder => ({
  type: 'folder', id: newId(), name: 'New folder', auth: { type: 'inherit' }, items: [], ...init
})

export const newCollection = (init: Partial<Collection> = {}): Collection => ({
  id: newId(), name: 'New collection', auth: { type: 'none' }, variables: [], items: [], ...init
})

export const newFlow = (init: Partial<Flow> = {}): Flow => ({
  id: newId(), name: 'New flow', inputs: [],
  nodes: [{ id: newId(), position: { x: 0, y: 0 }, data: { kind: 'start' } }],
  edges: [], ...init
})

export function newNodeData(kind: NodeKind, requestId = ''): FlowNodeData {
  switch (kind) {
    case 'start': return { kind }
    case 'request': return { kind, requestId, successStatus: '2xx', checks: [], checkMode: 'all', extractions: [], maxRuns: 3 }
    case 'condition': return { kind, left: '{{$response.status}}', operator: 'equals', right: '200' }
    case 'set': return { kind, variables: [kv()] }
    case 'delay': return { kind, ms: 1000 }
    case 'stop': return { kind, result: 'failed', message: '' }
  }
}

export const emptyWorkspace = (): Workspace => ({
  version: 1, collections: [], environments: [], activeEnvironmentId: null, flows: [],
  settings: { verifyTls: true, timeoutMs: 30000 }
})
