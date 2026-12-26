import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Background, Controls, Handle, MarkerType, Position, ReactFlow, useEdgesState, useNodesState, useReactFlow,
  type Connection, type Edge, type Node, type NodeProps, type OnConnectEnd
} from '@xyflow/react'
import { CircleStop, Clock, GitBranch, Play, Plus, Send, Square, Variable } from 'lucide-react'
import type { Branch, FlowEdge, FlowNode, FlowRun, FlowStep, NodeKind } from '../../shared/types'
import { toCurl } from '../../shared/curl'
import { newId, newNodeData, newRequest } from '../../shared/factory'
import { isUnary, nodeTitle, operatorLabels } from '../../shared/engine'
import { listRequests, locate } from '../../shared/tree'
import { cancelFlow, copyText, edit, editFlow, notify, openTab, startFlow, startRename, useStore } from './store'
import { DRAG_TYPE, startDrag, type Block } from './drag'
import { FlowInspector } from './FlowInspector'
import { runShortcut, showMenu, type MenuItem } from './menu'
import { copyRequestItems } from './menus'
import { VariableScopeContext } from './VariableBox'
import { Method, RenameInput } from './ui'

type CanvasNode = Node<Record<string, never>, 'block'>
const FlowId = createContext('')

/** Copied blocks, with the connections between them. Kept while the app is open, so it works across flows. */
let blockClip: { nodes: FlowNode[]; edges: FlowEdge[] } | null = null

const logic: { kind: NodeKind; label: string; icon: ReactNode }[] = [
  { kind: 'request', label: 'New request', icon: <Plus size={14} /> },
  { kind: 'condition', label: 'Condition', icon: <GitBranch size={14} /> },
  { kind: 'set', label: 'Set variables', icon: <Variable size={14} /> },
  { kind: 'delay', label: 'Delay', icon: <Clock size={14} /> },
  { kind: 'stop', label: 'Stop', icon: <CircleStop size={14} /> }
]

const outputs: Record<NodeKind, [Branch, string][]> = {
  start: [['next', '']], request: [['success', 'Success'], ['failure', 'Failure']],
  condition: [['true', 'True'], ['false', 'False']], set: [['next', '']], delay: [['next', '']], stop: []
}

const edgeColor: Record<Branch, string> = {
  next: 'var(--line-strong)', success: 'var(--ok)', true: 'var(--ok)', failure: 'var(--bad)', false: 'var(--bad)'
}

const styleEdge = (e: { id: string; source: string; sourceHandle: Branch; target: string }): Edge => ({
  ...e, type: 'smoothstep', targetHandle: 'in', style: { stroke: edgeColor[e.sourceHandle], strokeWidth: 2 },
  markerEnd: { type: MarkerType.ArrowClosed, color: edgeColor[e.sourceHandle] }
})

function BlockNode({ id, selected }: NodeProps<CanvasNode>) {
  const flowId = useContext(FlowId)
  const node = useStore((s) => s.workspace.flows.find((f) => f.id === flowId)?.nodes.find((n) => n.id === id))
  const collections = useStore((s) => s.workspace.collections)
  const steps = useStore((s) => s.runs[flowId]?.steps)
  const renaming = useStore((s) => s.renaming?.where === 'canvas' && node?.data.kind === 'request' && s.renaming.id === node.data.requestId && selected)
  if (!node) return null
  const visits = steps?.filter((s) => s.nodeId === id) ?? []
  const step = visits.at(-1)
  const { data } = node
  const request = data.kind === 'request' ? locate(collections, data.requestId)?.item : undefined
  return (
    <div className={`block block-${data.kind} ${selected ? 'selected' : ''} ${step ? `run-${step.status}` : ''}`}>
      {data.kind !== 'start' && <Handle type="target" id="in" position={Position.Left} />}
      <div className="block-head">
        {data.kind === 'start' ? <Play size={14} />
          : request?.type === 'request' ? <Method name={request.method} />
          : data.kind === 'request' ? <Send size={14} /> : logic.find((l) => l.kind === data.kind)?.icon}
        {renaming && request ? <RenameInput id={request.id} name={request.name} /> : <strong>{nodeTitle(node, collections)}</strong>}
        {visits.length > 1 && <span className="visits" title={`Ran ${visits.length} times`}>×{visits.length}</span>}
      </div>
      {data.kind !== 'start' && <div className="block-detail">{detail(node, request?.type === 'request' ? request.url : '')}</div>}
      {step && data.kind !== 'start' && <div className="block-status" title={step.message}>{step.status === 'running' ? 'Running…' : step.message}</div>}
      {outputs[data.kind].map(([branch, label]) => label
        ? <div key={branch} className={`output out-${branch}`}>{label}<Handle type="source" id={branch} position={Position.Right} /></div>
        : <Handle key={branch} type="source" id={branch} position={Position.Right} />)}
    </div>
  )
}

function detail({ data }: FlowNode, url: string): string {
  switch (data.kind) {
    case 'request': return url || (data.requestId ? 'No URL yet' : 'Choose a request')
    case 'condition': return `${data.left || '(empty)'} ${operatorLabels[data.operator]} ${isUnary(data.operator) ? '' : data.right}`
    case 'set': return data.variables.filter((v) => v.key).map((v) => v.key).join(', ') || 'No variables yet'
    case 'delay': return `${data.ms} ms`
    case 'stop': return data.result === 'success' ? 'End as success' : 'End as failed'
    case 'start': return ''
  }
}

const nodeTypes = { block: BlockNode }

export function FlowEditor({ id }: { id: string }) {
  const flow = useStore((s) => s.workspace.flows.find((f) => f.id === id))!
  const run = useStore((s) => s.runs[id])
  const [nodes, setNodes, onNodesChange] = useNodesState<CanvasNode>(flow.nodes.map((n) => toCanvas(n)))
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(flow.edges.map(styleEdge))
  const [picker, setPicker] = useState<{ x: number; y: number; from: { source: string; branch: Branch } } | null>(null)
  const [stepIndex, setStepIndex] = useState<number | null>(null)
  const { screenToFlowPosition, fitView } = useReactFlow()
  const pointer = useRef<{ x: number; y: number } | null>(null)
  const canvas = useRef<HTMLDivElement>(null)
  const scope = useMemo(() => ({ flowId: id }), [id])

  // The canvas owns positions and connections; copy them back once a drag ends.
  useEffect(() => {
    if (nodes.some((n) => n.dragging)) return
    editFlow(id, (f) => {
      f.nodes = f.nodes.filter((n) => nodes.some((c) => c.id === n.id))
      for (const n of f.nodes) n.position = { ...nodes.find((c) => c.id === n.id)!.position }
    })
  }, [id, nodes])
  useEffect(() => {
    editFlow(id, (f) => {
      f.edges = edges.map((e) => ({ id: e.id, source: e.source, sourceHandle: e.sourceHandle as Branch, target: e.target }))
    })
  }, [id, edges])

  const connect = useCallback((source: string, branch: Branch, target: string) => {
    // Each output leads to one block, so a new connection replaces the old one.
    setEdges((current) => [
      ...current.filter((e) => e.source !== source || e.sourceHandle !== branch),
      styleEdge({ id: newId(), source, sourceHandle: branch, target })
    ])
  }, [setEdges])

  const addBlock = (block: Block, screen: { x: number; y: number }, from?: { source: string; branch: Branch }): void => {
    let requestId = block.requestId ?? ''
    if (block.kind === 'request' && !requestId) {
      const request = newRequest()
      requestId = request.id
      edit((ws) => {
        if (!ws.collections.length) ws.collections.push({ id: newId(), name: 'My requests', auth: { type: 'none' }, variables: [], items: [] })
        ws.collections[0]!.items.push(request)
      })
      notify(`Created "New request" in "${useStore.getState().workspace.collections[0]!.name}".`)
    }
    const node: FlowNode = { id: newId(), position: screenToFlowPosition(screen), data: newNodeData(block.kind, requestId) }
    editFlow(id, (f) => { f.nodes.push(node) })
    setNodes((current) => [...current.map((n) => ({ ...n, selected: false })), { ...toCanvas(node), selected: true }])
    if (from) connect(from.source, from.branch, node.id)
    setPicker(null)
  }

  const addToCentre = (block: Block): void => {
    const box = canvas.current!.getBoundingClientRect()
    const offset = (nodes.length % 6) * 24
    addBlock(block, { x: box.left + box.width / 2 - 110 + offset, y: box.top + box.height / 2 - 40 + offset })
  }

  const copyBlocks = (ids: string[]): void => {
    const picked = flow.nodes.filter((n) => ids.includes(n.id) && n.data.kind !== 'start')
    if (picked.length) blockClip = structuredClone({ nodes: picked, edges: flow.edges.filter((e) => ids.includes(e.source) && ids.includes(e.target)) })
  }

  /** Adds copies of blocks. They keep the connections they have to each other. */
  const insertBlocks = (source: typeof blockClip, place: (n: FlowNode, first: FlowNode) => { x: number; y: number }): void => {
    if (!source?.nodes.length) return
    const ids = new Map(source.nodes.map((n) => [n.id, newId()]))
    const first = source.nodes[0]!
    const added = source.nodes.map((n): FlowNode => ({ id: ids.get(n.id)!, position: place(n, first), data: structuredClone(n.data) }))
    editFlow(id, (f) => { f.nodes.push(...added) })
    setNodes((current) => [...current.map((n) => ({ ...n, selected: false })), ...added.map((n) => ({ ...toCanvas(n), selected: true }))])
    setEdges((current) => [...current, ...source.edges.filter((e) => ids.has(e.source) && ids.has(e.target))
      .map((e) => styleEdge({ id: newId(), source: ids.get(e.source)!, sourceHandle: e.sourceHandle, target: ids.get(e.target)! }))])
  }

  const pasteBlocks = (screen: { x: number; y: number } | null): void => {
    const box = canvas.current!.getBoundingClientRect()
    const at = screenToFlowPosition(screen ?? { x: box.left + box.width / 2, y: box.top + box.height / 3 })
    insertBlocks(blockClip, (n, first) => ({ x: at.x + n.position.x - first.position.x, y: at.y + n.position.y - first.position.y }))
  }

  const duplicateBlocks = (ids: string[]): void => {
    const kept = blockClip
    copyBlocks(ids)
    const copied = blockClip
    blockClip = kept
    if (copied !== kept) insertBlocks(copied, (n) => ({ x: n.position.x + 40, y: n.position.y + 60 }))
  }

  const deleteBlocks = (ids: string[]): void => {
    const gone = ids.filter((nodeId) => flow.nodes.find((n) => n.id === nodeId)?.data.kind !== 'start')
    setNodes((current) => current.filter((n) => !gone.includes(n.id)))
    setEdges((current) => current.filter((e) => !gone.includes(e.source) && !gone.includes(e.target)))
  }

  const blockMenu = (ids: string[]): MenuItem[] => {
    const node = ids.length === 1 ? flow.nodes.find((n) => n.id === ids[0]) : undefined
    const requestId = node?.data.kind === 'request' ? node.data.requestId : ''
    const request = requestId ? locate(useStore.getState().workspace.collections, requestId)?.item : undefined
    const response = node && run?.steps.filter((s) => s.nodeId === node.id).at(-1)?.response
    const onlyStart = node?.data.kind === 'start'
    const connected = edges.some((e) => ids.includes(e.source) || ids.includes(e.target))
    return [
      ...(request ? [
        { label: 'Open request', run: () => openTab('request', requestId) },
        { label: 'Rename request', shortcut: 'F2', run: () => startRename('canvas', requestId) },
        ...copyRequestItems(requestId),
        { label: 'Copy last response', disabled: !response?.body, run: () => copyText(response!.body, 'Response body') },
        '-' as const
      ] : []),
      { label: 'Cut', shortcut: 'CmdOrCtrl+X', disabled: onlyStart, run: () => { copyBlocks(ids); deleteBlocks(ids) } },
      { label: 'Copy', shortcut: 'CmdOrCtrl+C', disabled: onlyStart, run: () => copyBlocks(ids) },
      { label: 'Duplicate', shortcut: 'CmdOrCtrl+D', disabled: onlyStart, run: () => duplicateBlocks(ids) },
      '-',
      { label: 'Disconnect', disabled: !connected, run: () => setEdges((current) => current.filter((e) => !ids.includes(e.source) && !ids.includes(e.target))) },
      { label: ids.length > 1 ? `Delete ${ids.length} blocks` : 'Delete', shortcut: 'Delete', disabled: onlyStart, run: () => deleteBlocks(ids) }
    ]
  }

  const canvasMenu = (screen: { x: number; y: number } | null): MenuItem[] => [
    { label: 'Add block', submenu: logic.map((l) => ({ label: l.label, run: () => { if (screen) addBlock({ kind: l.kind }, screen) } })) },
    { label: 'Paste', shortcut: 'CmdOrCtrl+V', disabled: !blockClip, run: () => pasteBlocks(screen) },
    '-',
    { label: 'Select all', shortcut: 'CmdOrCtrl+A', run: () => setNodes((current) => current.map((n) => ({ ...n, selected: true }))) },
    { label: 'Fit to view', run: () => void fitView({ padding: '6%', maxZoom: 1, duration: 200 }) },
    '-',
    { label: 'Run flow', disabled: run?.status === 'running', run: () => void startFlow(id) }
  ]

  const openBlockMenu = (event: React.MouseEvent, nodeId: string): void => {
    let ids = nodes.filter((n) => n.selected).map((n) => n.id)
    if (!ids.includes(nodeId)) { ids = [nodeId]; select(nodeId) }
    void showMenu(event, blockMenu(ids))
  }

  // Shortcuts apply while the canvas, or nothing in particular, has the focus.
  const onKey = useRef<(event: KeyboardEvent) => void>(() => {})
  onKey.current = (event) => {
    const target = event.target as HTMLElement
    if (event.defaultPrevented || target.closest('input, textarea, select, [contenteditable=true]')) return
    if (target !== document.body && !canvas.current?.contains(target)) return
    if (window.getSelection()?.toString()) return
    const ids = nodes.filter((n) => n.selected).map((n) => n.id)
    // React Flow deletes the selection itself, including selected connections.
    if (event.key === 'Delete' || event.key === 'Backspace') return
    if (ids.length && runShortcut(event, blockMenu(ids))) return
    runShortcut(event, canvasMenu(pointer.current))
  }
  useEffect(() => {
    const listener = (event: KeyboardEvent): void => onKey.current(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  const onConnectEnd: OnConnectEnd = (event, state) => {
    if (state.toNode || state.fromHandle?.type !== 'source' || !state.fromNode) return
    const point = 'changedTouches' in event ? event.changedTouches[0]! : event
    setPicker({ x: point.clientX, y: point.clientY, from: { source: state.fromNode.id, branch: state.fromHandle.id as Branch } })
  }

  const selectedIds = nodes.filter((n) => n.selected)
  const selected = selectedIds.length === 1 ? flow.nodes.find((n) => n.id === selectedIds[0]!.id) : undefined
  const running = run?.status === 'running'
  const select = (nodeId: string | null): void => setNodes((current) => current.map((n) => ({ ...n, selected: n.id === nodeId })))
  useEffect(() => setStepIndex(null), [selected?.id])

  return (
    <FlowId.Provider value={id}>
      <div className="flow">
        <div className="flow-head">
          <input className="title" aria-label="Flow name" value={flow.name} onChange={(e) => { const name = e.target.value; editFlow(id, (f) => { f.name = name }) }} />
          {run && <span className={`run-state ${run.status}`}>{run.status === 'running' ? 'Running…' : run.message}</span>}
          {running
            ? <button className="danger" onClick={() => cancelFlow(id)}><Square size={14} /> Stop</button>
            : <button className="primary" onClick={() => { setStepIndex(null); void startFlow(id) }}><Play size={14} /> Run flow</button>}
        </div>
        <div className="flow-main">
          <Palette onAdd={addToCentre} />
          <div className="canvas" ref={canvas}
            onPointerMove={(e) => { pointer.current = { x: e.clientX, y: e.clientY } }} onPointerLeave={() => { pointer.current = null }}
            onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' } }}
            onDrop={(e) => {
              const text = e.dataTransfer.getData(DRAG_TYPE)
              if (!text) return
              e.preventDefault()
              addBlock(JSON.parse(text) as Block, { x: e.clientX, y: e.clientY })
            }}>
            <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange}
              onConnect={(c: Connection) => connect(c.source, c.sourceHandle as Branch, c.target)} onConnectEnd={onConnectEnd}
              onNodeContextMenu={(e, n) => openBlockMenu(e, n.id)} onSelectionContextMenu={(e, list) => void showMenu(e, blockMenu(list.map((n) => n.id)))}
              onPaneContextMenu={(e) => void showMenu(e, canvasMenu({ x: e.clientX, y: e.clientY }))}
              onEdgeContextMenu={(e, edge) => void showMenu(e, [{ label: 'Delete connection', run: () => setEdges((current) => current.filter((x) => x.id !== edge.id)) }])}
              fitView fitViewOptions={{ padding: '6%', maxZoom: 1 }} minZoom={0.2} deleteKeyCode={['Delete', 'Backspace']}>
              <Background gap={20} />
              <Controls showInteractive={false} />
            </ReactFlow>
            {picker && <>
              <div className="backdrop" onClick={() => setPicker(null)} />
              <div className="popover picker" style={{ left: Math.min(picker.x, window.innerWidth - 260), top: Math.min(picker.y, window.innerHeight - 380) }}>
                <strong>Then run…</strong>
                <BlockList onPick={(block) => addBlock(block, picker, picker.from)} />
              </div>
            </>}
          </div>
          <VariableScopeContext.Provider value={scope}><FlowInspector flow={flow} node={selected} run={run} stepIndex={stepIndex} /></VariableScopeContext.Provider>
        </div>
        {run && <RunLog run={run} active={stepIndex} onSelect={(index, nodeId) => { select(nodeId); setTimeout(() => setStepIndex(index)) }} />}
      </div>
    </FlowId.Provider>
  )
}

const toCanvas = (n: FlowNode): CanvasNode => ({
  id: n.id, type: 'block', position: { ...n.position }, data: {}, deletable: n.data.kind !== 'start'
})

function Palette({ onAdd }: { onAdd: (block: Block) => void }) {
  return <div className="palette"><h3>Blocks</h3><p className="hint">Drag onto the canvas, or click to add.</p><BlockList onPick={onAdd} draggable /></div>
}

function BlockList({ onPick, draggable = false }: { onPick: (block: Block) => void; draggable?: boolean }) {
  const collections = useStore((s) => s.workspace.collections)
  const [filter, setFilter] = useState('')
  const requests = useMemo(() => listRequests(collections), [collections])
  const shown = requests.filter((r) => `${r.path} ${r.request.name}`.toLowerCase().includes(filter.trim().toLowerCase()))
  const item = (key: string, block: Block, icon: ReactNode, label: string, title?: string): ReactNode => (
    <button key={key} className="palette-item" title={title} draggable={draggable} onDragStart={startDrag(block)} onClick={() => onPick(block)}>
      {icon}<span className="name">{label}</span>
    </button>
  )
  return (
    <div className="block-list">
      {logic.map((l) => item(l.kind, { kind: l.kind }, l.icon, l.label))}
      <h3>Requests</h3>
      {requests.length > 6 && <input type="search" placeholder="Filter requests" aria-label="Filter requests" value={filter} onChange={(e) => setFilter(e.target.value)} />}
      <div className="palette-requests">
        {shown.map(({ request, path }) => item(request.id, { kind: 'request', requestId: request.id }, <Method name={request.method} />, request.name, `${path} / ${request.name}`))}
        {!requests.length && <p className="hint">Import a collection or create requests to see them here.</p>}
      </div>
    </div>
  )
}

const stepMenu = (step: FlowStep): MenuItem[] => [
  { label: 'Copy message', run: () => copyText(step.message, 'Message') },
  { label: 'Copy response body', disabled: !step.response?.body, run: () => copyText(step.response!.body, 'Response body') },
  { label: 'Copy sent request as cURL (bash)', disabled: !step.request, run: () => copyText(toCurl(step.request!), 'cURL command') }
]

function RunLog({ run, active, onSelect }: { run: FlowRun; active: number | null; onSelect: (index: number, nodeId: string) => void }) {
  return (
    <ol className="run-log" aria-label="Run steps">
      {run.steps.map((s) => (
        <li key={s.index}>
          <button className={`log-row ${active === s.index ? 'active' : ''}`} onClick={() => onSelect(s.index, s.nodeId)} onContextMenu={(e) => void showMenu(e, stepMenu(s))}>
            <span className={`dot ${s.status}`} /><span className="log-title">{s.index + 1}. {s.title}</span>
            <span className="log-message">{s.message}{s.saved.length > 0 && ` · saved ${s.saved.map((v) => v.name).join(', ')}`}</span>
            <span className="meta">{s.timeMs !== undefined && `${s.timeMs} ms`}</span>
          </button>
        </li>
      ))}
    </ol>
  )
}
