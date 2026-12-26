export interface KeyValue {
  id: string
  key: string
  value: string
  enabled: boolean
  /** Only used by multipart form fields. For files, `value` is the file path. */
  type?: 'text' | 'file'
}

export interface Auth {
  type: 'inherit' | 'none' | 'bearer' | 'basic' | 'apikey'
  token?: string
  username?: string
  password?: string
  key?: string
  value?: string
  addTo?: 'header' | 'query'
}

export type BodyMode = 'none' | 'raw' | 'urlencoded' | 'form' | 'graphql' | 'binary'
export type RawLanguage = 'json' | 'text' | 'xml' | 'html' | 'javascript'

export interface RequestBody {
  mode: BodyMode
  language: RawLanguage
  /** Raw text, or the GraphQL query. */
  text: string
  graphqlVariables: string
  fields: KeyValue[]
  filePath: string
}

export interface ApiRequest {
  type: 'request'
  id: string
  name: string
  method: string
  /** Includes the enabled query parameters. */
  url: string
  /** Mirrors the query string, plus the parameters that are switched off. */
  params: KeyValue[]
  /** Values for `:name` path segments. */
  pathVars: KeyValue[]
  headers: KeyValue[]
  auth: Auth
  body: RequestBody
}

export interface Folder {
  type: 'folder'
  id: string
  name: string
  auth: Auth
  items: CollectionItem[]
}

export type CollectionItem = Folder | ApiRequest

export interface Collection {
  id: string
  name: string
  auth: Auth
  variables: KeyValue[]
  items: CollectionItem[]
}

export interface Environment {
  id: string
  name: string
  variables: KeyValue[]
}

/** Saves a value from a response into a flow variable. */
export interface Extraction {
  id: string
  variable: string
  source: 'body' | 'header' | 'status'
  /** JSON path for `body`, header name for `header`. */
  path: string
}

export type ConditionOperator =
  | 'equals' | 'notEquals' | 'contains' | 'notContains'
  | 'greaterThan' | 'lessThan' | 'isEmpty' | 'isNotEmpty' | 'matches'

export type CheckOperator = ConditionOperator | 'exists' | 'notExists'

/** One rule that a response must meet for its request block to succeed. */
export interface Check {
  id: string
  /** `value` tests any text, which can hold variables. */
  source: 'body' | 'bodyText' | 'header' | 'status' | 'time' | 'value'
  /** JSON path for `body`, header name for `header`, the text to test for `value`. */
  path: string
  operator: CheckOperator
  expected: string
}

export interface CheckResult {
  label: string
  actual: string
  passed: boolean
}

export type FlowNodeData =
  | { kind: 'start' }
  | { kind: 'request'; requestId: string; successStatus: string; checks: Check[]; checkMode: 'all' | 'any'; extractions: Extraction[]; maxRuns: number }
  | { kind: 'condition'; left: string; operator: ConditionOperator; right: string }
  | { kind: 'set'; variables: KeyValue[] }
  | { kind: 'delay'; ms: number }
  | { kind: 'stop'; result: 'success' | 'failed'; message: string }

export type NodeKind = FlowNodeData['kind']

export interface FlowNode {
  id: string
  position: { x: number; y: number }
  data: FlowNodeData
}

/** `next` for single-output blocks; the others name the branch taken. */
export type Branch = 'next' | 'success' | 'failure' | 'true' | 'false'

export interface FlowEdge {
  id: string
  source: string
  sourceHandle: Branch
  target: string
}

export interface Flow {
  id: string
  name: string
  inputs: KeyValue[]
  nodes: FlowNode[]
  edges: FlowEdge[]
}

export interface Settings {
  verifyTls: boolean
  timeoutMs: number
}

export interface Workspace {
  version: 1
  collections: Collection[]
  environments: Environment[]
  activeEnvironmentId: string | null
  flows: Flow[]
  settings: Settings
}

export type PreparedBody =
  | { kind: 'none' }
  | { kind: 'text'; text: string }
  | { kind: 'form'; fields: { key: string; value: string; type: 'text' | 'file' }[] }
  | { kind: 'file'; path: string }

/** A request with every variable resolved, ready for the network. */
export interface PreparedRequest {
  method: string
  url: string
  headers: [string, string][]
  body: PreparedBody
}

export interface HttpResponse {
  status: number
  statusText: string
  headers: [string, string][]
  /** Decoded text; empty when the body is binary. */
  body: string
  binaryBase64?: string
  size: number
  timeMs: number
  url: string
}

export type HttpResult =
  | { ok: true; response: HttpResponse }
  | { ok: false; error: string; cancelled?: boolean }

export interface SendOptions {
  id: string
  /** Requests that share a jar share cookies. */
  jar: string
  verifyTls: boolean
  timeoutMs: number
}

export interface FlowStep {
  index: number
  nodeId: string
  kind: NodeKind
  title: string
  status: 'running' | 'success' | 'failed' | 'error'
  message: string
  branch?: Branch
  timeMs?: number
  request?: PreparedRequest
  response?: HttpResponse
  /** Results of the block's own success rules, when they were reached. */
  checks?: CheckResult[]
  saved: { name: string; value: string }[]
}

export interface FlowRun {
  status: 'running' | 'success' | 'failed' | 'cancelled'
  message: string
  steps: FlowStep[]
  variables: Record<string, string>
}

/** A context menu entry as sent to the main process. */
export type MenuEntry =
  | { type: 'separator' }
  | { type: 'item'; id: number; label: string; enabled: boolean; shortcut?: string; submenu?: MenuEntry[] }
