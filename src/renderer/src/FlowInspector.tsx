import { useMemo, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import type { Check, CheckOperator, ConditionOperator, Extraction, Flow, FlowNode, FlowNodeData, FlowRun, HttpResult } from '../../shared/types'
import { newId } from '../../shared/factory'
import { isUnary, operatorLabels } from '../../shared/engine'
import { listRequests } from '../../shared/tree'
import { editFlow, openTab, useStore } from './store'
import { KeyValueTable, Tabs } from './ui'
import { VarInput } from './VariableBox'
import { ResponseView, type Pick } from './ResponseView'

const conditionOperators = (Object.keys(operatorLabels) as CheckOperator[]).filter((o): o is ConditionOperator => o !== 'exists' && o !== 'notExists')

const sources: Record<Check['source'], { label: string; path?: string }> = {
  body: { label: 'Body value', path: 'data.status or items.length' },
  bodyText: { label: 'Body text' },
  header: { label: 'Header', path: 'Header name' },
  status: { label: 'Status code' },
  time: { label: 'Response time (ms)' },
  value: { label: 'Any value', path: '{{variable}} or text' }
}

type DataOf<K extends FlowNodeData['kind']> = Extract<FlowNodeData, { kind: K }>

export function FlowInspector({ flow, node, run, stepIndex }: {
  flow: Flow; node: FlowNode | undefined; run: FlowRun | undefined; stepIndex: number | null
}) {
  const update = (change: Partial<Omit<DataOf<'request'>, 'kind'>> | Partial<Omit<DataOf<'condition'>, 'kind'>> | Partial<Omit<DataOf<'set'>, 'kind'>> | Partial<Omit<DataOf<'delay'>, 'kind'>> | Partial<Omit<DataOf<'stop'>, 'kind'>>): void =>
    editFlow(flow.id, (f) => { const target = f.nodes.find((n) => n.id === node?.id); if (target) Object.assign(target.data, change) })

  const [pickMode, setPickMode] = useState<'save' | 'check'>('save')

  if (!node || node.data.kind === 'start') {
    const values = Object.entries(run?.variables ?? {})
    return (
      <aside className="inspector">
        <h3>Flow inputs</h3>
        <p className="hint">Every request in this flow can use these as {'{{name}}'}. They override the environment.</p>
        <KeyValueTable rows={flow.inputs} addLabel="Add input" onChange={(inputs) => editFlow(flow.id, (f) => { f.inputs = inputs })} />
        {values.length > 0 && <><h3>Variables after the last run</h3>
          <dl className="headers">{values.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></>}
      </aside>
    )
  }

  const { data } = node
  const pick = ({ source, path, name, value, action = pickMode }: Pick): void => {
    if (data.kind !== 'request') return
    if (action === 'check') update({ checks: [...data.checks, { id: newId(), source, path, operator: 'equals', expected: value }] })
    else update({ extractions: [...data.extractions.filter((x) => x.variable !== name), { id: newId(), variable: name, source, path }] })
  }
  const steps = run?.steps.filter((s) => s.nodeId === node.id) ?? []
  const step = steps.find((s) => s.index === stepIndex) ?? steps.at(-1)
  return (
    <aside className="inspector" key={node.id}>
      {data.kind === 'request' && <RequestSettings data={data} update={update} />}
      {data.kind === 'condition' && <>
        <h3>Condition</h3>
        <div className="form">
          <label>Value<VarInput value={data.left} onChange={(e) => update({ left: e.target.value })} /></label>
          <label>Test<select value={data.operator} onChange={(e) => update({ operator: e.target.value as ConditionOperator })}>
            {conditionOperators.map((o) => <option key={o} value={o}>{operatorLabels[o]}</option>)}
          </select></label>
          {!isUnary(data.operator) && <label>Compare with<VarInput value={data.right} onChange={(e) => update({ right: e.target.value })} /></label>}
        </div>
        <p className="hint">Use any variable, or the last response: {'{{$response.status}}'}, {'{{$response.body.data.id}}'}, {'{{$response.headers.location}}'}.</p>
      </>}
      {data.kind === 'set' && <>
        <h3>Set variables</h3>
        <KeyValueTable rows={data.variables} addLabel="Add variable" onChange={(variables) => update({ variables })} />
        <p className="hint">Values can use {'{{variables}}'}, {'{{$randomEmail}}'}, {'{{$guid}}'}, {'{{$timestamp}}'} and {'{{$response.body.path}}'}.</p>
      </>}
      {data.kind === 'delay' && <><h3>Delay</h3><div className="form"><label>Milliseconds
        <input type="number" min={0} value={data.ms} onChange={(e) => update({ ms: Math.max(0, Number(e.target.value)) })} /></label></div></>}
      {data.kind === 'stop' && <><h3>Stop</h3><div className="form">
        <label>End the flow as<select value={data.result} onChange={(e) => update({ result: e.target.value as 'success' | 'failed' })}>
          <option value="failed">Failed</option><option value="success">Success</option></select></label>
        <label>Message<VarInput value={data.message} onChange={(e) => update({ message: e.target.value })} /></label></div></>}

      {step && step.status !== 'running' && <>
        <h3>Last result{steps.length > 1 && ` (step ${step.index + 1})`}</h3>
        <p className={step.status === 'success' ? 'hint' : 'hint warn'}>{step.message}</p>
        {step.checks && <ul className="check-results" aria-label="Rule results">
          {step.checks.map((c, i) => <li key={i} className={c.passed ? 'passed' : 'failed'}>{c.label}{!c.passed && <span className="meta"> got {c.actual}</span>}</li>)}
        </ul>}
        {step.request && <details className="sent"><summary>Sent request</summary>
          <pre>{`${step.request.method} ${step.request.url}\n${step.request.headers.map(([k, v]) => `${k}: ${v}`).join('\n')}${step.request.body.kind === 'text' ? `\n\n${step.request.body.text}` : ''}`}</pre></details>}
        {step.response && data.kind === 'request' && <>
          <h3>When I click a value below</h3>
          <Tabs value={pickMode} onChange={setPickMode} items={[['save', 'Save it'], ['check', 'Add a success rule']]} />
          <ResponseView key={step.index} result={{ ok: true, response: step.response } satisfies HttpResult} empty="" onPick={pick} />
        </>}
      </>}
    </aside>
  )
}

function RequestSettings({ data, update }: { data: DataOf<'request'>; update: (change: Partial<Omit<DataOf<'request'>, 'kind'>>) => void }) {
  const collections = useStore((s) => s.workspace.collections)
  const requests = useMemo(() => listRequests(collections), [collections])
  const exists = requests.some((r) => r.request.id === data.requestId)
  const patch = (id: string, change: Partial<Extraction>): void => update({ extractions: data.extractions.map((x) => (x.id === id ? { ...x, ...change } : x)) })
  return (
    <>
      <h3>Request</h3>
      <div className="form">
        <div className="row">
          <select className="grow" aria-label="Request" value={exists ? data.requestId : ''} onChange={(e) => update({ requestId: e.target.value })}>
            {!exists && <option value="">Choose a request</option>}
            {requests.map(({ request, path }) => <option key={request.id} value={request.id}>{path} / {request.name}</option>)}
          </select>
          <button disabled={!exists} onClick={() => openTab('request', data.requestId)}>Edit</button>
        </div>
        <label>Most times this block can run<input type="number" min={1} value={data.maxRuns} onChange={(e) => update({ maxRuns: Math.max(1, Math.floor(Number(e.target.value)) || 1) })} /></label>
      </div>
      <h3>Success rules</h3>
      <div className="form">
        <label>Status must be<input value={data.successStatus} placeholder="2xx" onChange={(e) => update({ successStatus: e.target.value })} /></label>
        <p className="hint">For example 2xx, 304 or 200-204. Use any to ignore the status.</p>
        {data.checks.length > 1 && <label>And the response must meet<select value={data.checkMode} onChange={(e) => update({ checkMode: e.target.value as 'all' | 'any' })}>
          <option value="all">All of these rules</option><option value="any">Any of these rules</option></select></label>}
      </div>
      <div className="kv checks">
        {data.checks.map((c) => <CheckRow key={c.id} check={c}
          onChange={(change) => update({ checks: data.checks.map((o) => (o.id === c.id ? { ...o, ...change } : o)) })}
          onRemove={() => update({ checks: data.checks.filter((o) => o.id !== c.id) })} />)}
        <button className="ghost" onClick={() => update({ checks: [...data.checks, { id: newId(), source: 'body', path: '', operator: 'equals', expected: '' }] })}><Plus size={14} /> Add rule</button>
      </div>
      <p className="hint">Otherwise the block takes its Failure output. If nothing is connected there, the flow stops.</p>
      <h3>Save from response</h3>
      <p className="hint">Later blocks use the value as {'{{variable}}'}. If it is missing, the block fails.</p>
      <div className="kv">
        {data.extractions.map((x) => (
          <div className="extraction" key={x.id}>
            <input aria-label="Variable name" placeholder="variable" value={x.variable} spellCheck={false} onChange={(e) => patch(x.id, { variable: e.target.value.trim() })} />
            <select aria-label="Source" value={x.source} onChange={(e) => patch(x.id, { source: e.target.value as Extraction['source'] })}>
              <option value="body">Body</option><option value="header">Header</option><option value="status">Status</option>
            </select>
            <button className="icon" aria-label="Remove" onClick={() => update({ extractions: data.extractions.filter((o) => o.id !== x.id) })}><Trash2 size={14} /></button>
            {x.source !== 'status' && <input className="wide" aria-label="Path" placeholder={x.source === 'body' ? 'data.token (empty for the whole body)' : 'Header name'} value={x.path} spellCheck={false} onChange={(e) => patch(x.id, { path: e.target.value })} />}
          </div>
        ))}
        <button className="ghost" onClick={() => update({ extractions: [...data.extractions, { id: newId(), variable: '', source: 'body', path: '' }] })}><Plus size={14} /> Add value</button>
      </div>
    </>
  )
}

function CheckRow({ check, onChange, onRemove }: { check: Check; onChange: (change: Partial<Check>) => void; onRemove: () => void }) {
  const { path } = sources[check.source]
  return (
    <div className="extraction">
      <select className="span" aria-label="Rule applies to" value={check.source} onChange={(e) => onChange({ source: e.target.value as Check['source'], path: '' })}>
        {Object.entries(sources).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <button className="icon" aria-label="Remove rule" onClick={onRemove}><Trash2 size={14} /></button>
      {path && <VarInput className="wide" aria-label="Rule path" placeholder={path} value={check.path} onChange={(e) => onChange({ path: e.target.value })} />}
      <select className="wide" aria-label="Rule test" value={check.operator} onChange={(e) => onChange({ operator: e.target.value as CheckOperator })}>
        {Object.entries(operatorLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      {!isUnary(check.operator) && <VarInput className="wide" aria-label="Expected value" placeholder="Expected value or {{variable}}" value={check.expected} onChange={(e) => onChange({ expected: e.target.value })} />}
    </div>
  )
}
