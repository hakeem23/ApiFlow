import { useContext, createContext, useLayoutEffect, useMemo, useRef, useState, useEffect, type InputHTMLAttributes } from 'react'
import { create } from 'zustand'
import { X } from 'lucide-react'
import { describeVariable, hasValue, setVariable, VARIABLE_TOKEN, type VariablePlace, type VariableScope } from '../../shared/variableInfo'
import { copyText, edit, openTab, useStore } from './store'

export const VariableScopeContext = createContext<VariableScope>({})

interface Anchor { left: number; top: number; bottom: number }
interface Box { name: string; scope: VariableScope; anchor: Anchor }

const useBox = create<{ box: Box | null }>(() => ({ box: null }))

let timer: ReturnType<typeof setTimeout> | undefined
let pending = ''
const cancelTimer = (): void => { clearTimeout(timer); pending = '' }

export function openVariable(name: string, scope: VariableScope, anchor: Anchor): void {
  cancelTimer()
  useBox.setState({ box: { name, scope, anchor: { left: anchor.left, top: anchor.top, bottom: anchor.bottom } } })
}
export function closeVariable(): void {
  cancelTimer()
  useBox.setState({ box: null })
}

/** The pointer rests on a variable: open its box after a short pause. */
export function hoverVariable(name: string, scope: VariableScope, anchor: Anchor): void {
  if (useBox.getState().box?.name === name) return cancelTimer()
  if (pending === name) return
  cancelTimer()
  pending = name
  timer = setTimeout(() => openVariable(name, scope, anchor), 200)
}
/** The pointer left the variable or the box. The pause leaves time to move into the box. */
export function leaveVariable(): void {
  cancelTimer()
  timer = setTimeout(() => { if (!document.querySelector('.variable-box')?.contains(document.activeElement)) closeVariable() }, 300)
}

const PLACE = { flow: 'Flow input', environment: 'Environment', collection: 'Collection' }
const placeLabel = (p: VariablePlace): string => `${PLACE[p.type]}: ${p.name}`

/** Rendered once for the whole app. */
export function VariableBox() {
  const box = useBox((s) => s.box)
  return box && <Card key={`${box.name}|${box.anchor.left}|${box.anchor.top}`} box={box} />
}

function Card({ box: { name, scope, anchor } }: { box: Box }) {
  const ws = useStore((s) => s.workspace)
  const run = useStore((s) => (scope.flowId ? s.runs[scope.flowId] : undefined))
  const info = describeVariable(name, scope, ws, run)
  const ref = useRef<HTMLDivElement>(null)
  const [top, setTop] = useState(anchor.bottom + 6)
  const [draft, setDraft] = useState('')
  const [target, setTarget] = useState('')

  useLayoutEffect(() => {
    const height = ref.current!.offsetHeight
    const below = anchor.bottom + 6
    setTop(below + height < window.innerHeight - 8 ? below : Math.max(8, anchor.top - height - 6))
  }, [anchor, info.kind, info.value])
  useEffect(() => {
    const outside = (e: Event): void => { if (!ref.current?.contains(e.target as Node)) closeVariable() }
    const escape = (e: KeyboardEvent): void => { if (e.key === 'Escape') closeVariable() }
    document.addEventListener('mousedown', outside, true)
    document.addEventListener('wheel', outside, true)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('mousedown', outside, true)
      document.removeEventListener('wheel', outside, true)
      document.removeEventListener('keydown', escape)
    }
  }, [])

  const { place } = info
  const addTo = info.places.find((p) => p.id === target) ?? info.places[0]
  const add = (): void => { if (addTo) edit((w) => setVariable(w, addTo, name, draft)) }
  const current = info.lastRun ?? info.resolved ?? info.value

  return (
    <div ref={ref} className="variable-box" role="dialog" aria-label={`Variable ${name}`}
      style={{ top, left: Math.max(8, Math.min(anchor.left, window.innerWidth - 348)) }} onPointerEnter={cancelTimer} onPointerLeave={leaveVariable}>
      <div className="variable-head">
        <strong>{name}</strong>
        <button className="icon" aria-label="Close" onClick={closeVariable}><X size={14} /></button>
      </div>
      {info.kind === 'saved' && place && <>
        <label>{placeLabel(place)}
          <textarea aria-label="Variable value" value={info.value} spellCheck={false} rows={1}
            onChange={(e) => { const value = e.target.value; edit((w) => setVariable(w, place, name, value)) }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); closeVariable() } }} />
        </label>
        {info.resolved !== undefined && <Value label="Resolves to" value={info.resolved} />}
      </>}
      {info.kind === 'builtin' && <p className="hint">Built in. ApiFlow makes a new value each time it is used.</p>}
      {info.kind === 'response' && <p className="hint">Read from the last response while the flow runs.</p>}
      {info.setBy.length > 0 && <p className="hint">Set while the flow runs by {info.setBy.join(', ')}.</p>}
      {info.lastRun !== undefined && <Value label="After the last run" value={info.lastRun} />}
      {info.flows.length > 0 && <p className="hint">Has a value when run in {info.flows.map((f) => `"${f}"`).join(', ')}, but not here.</p>}
      {info.kind === 'missing' && !info.setBy.length && !name.startsWith('$response.') && (addTo
        ? <form onSubmit={(e) => { e.preventDefault(); add() }}>
          <label>No value yet<input aria-label="New variable value" placeholder="Value" value={draft} spellCheck={false} onChange={(e) => setDraft(e.target.value)} /></label>
          <label>Save in<select value={addTo.id} onChange={(e) => setTarget(e.target.value)}>
            {info.places.map((p) => <option key={p.id} value={p.id}>{placeLabel(p)}</option>)}
          </select></label>
          <button type="submit" className="primary">Add variable</button>
        </form>
        : <p className="hint">No value yet. Select an environment to add it.</p>)}
      {(place || info.lastRun !== undefined) && <div className="row">
        <button className="ghost" onClick={() => copyText(current, 'Value')}>Copy value</button>
        {place && place.id !== scope.flowId && <button className="ghost" onClick={() => { openTab(place.type as 'collection' | 'environment', place.id); closeVariable() }}>Open {place.type}</button>}
      </div>}
    </div>
  )
}

const Value = ({ label, value }: { label: string; value: string }) => <div className="variable-value"><span className="hint">{label}</span><code>{value || '(empty)'}</code></div>

/** Says which of the variables in a text have a value. Re-renders only when that changes. */
export function useKnownVariables(text: string, scope: VariableScope): Set<string> {
  const names = useMemo(() => [...new Set([...text.matchAll(VARIABLE_TOKEN)].map((m) => m[1]!))], [text])
  const known = useStore((s) => names.filter((n) => hasValue(n, scope, s.workspace)).join('\n'))
  return useMemo(() => new Set(known.split('\n')), [known])
}

/** A text field that highlights its variables. Hover over or select one to see and edit its value. */
export function VarInput({ value, className = '', ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'value'> & { value: string }) {
  const scope = useContext(VariableScopeContext)
  const known = useKnownVariables(value, scope)
  const layer = useRef<HTMLSpanElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const tokens = [...value.matchAll(VARIABLE_TOKEN)]

  // The highlight sits behind the field and has to follow its horizontal scrolling.
  const sync = (): void => { if (layer.current && input.current) layer.current.style.transform = `translateX(${-input.current.scrollLeft}px)` }
  useLayoutEffect(sync)
  const rectOf = (index: number): DOMRect | undefined => layer.current?.querySelectorAll('mark')[index]?.getBoundingClientRect()

  let end = 0
  return (
    <span className={`var-input ${className}`}>
      <span className="var-layer" aria-hidden><span ref={layer}>
        {tokens.map((t, i) => {
          const before = value.slice(end, t.index)
          end = t.index + t[0].length
          return <span key={i}>{before}<mark className={known.has(t[1]!) ? '' : 'unknown'}>{t[0]}</mark></span>
        })}
      </span></span>
      <input ref={input} value={value} spellCheck={false} {...props} onScroll={sync}
        onMouseMove={(e) => {
          if (!tokens.length || e.buttons) return
          sync()
          const index = tokens.findIndex((_, i) => { const r = rectOf(i); return r && e.clientX >= r.left && e.clientX <= r.right })
          if (index < 0) leaveVariable()
          else hoverVariable(tokens[index]![1]!, scope, rectOf(index)!)
        }}
        onMouseLeave={() => { if (tokens.length) leaveVariable() }}
        onKeyDown={closeVariable}
        onSelect={(e) => {
          const { selectionStart: from, selectionEnd: to } = e.currentTarget
          if (from === null || to === null || from === to) return
          const index = tokens.findIndex((t) => from >= t.index && to <= t.index + t[0].length)
          sync()
          const rect = index >= 0 && rectOf(index)
          if (rect) openVariable(tokens[index]![1]!, scope, rect)
        }} />
    </span>
  )
}

/** A variable shown in running text, which opens its box when clicked or hovered over. */
export function VariableLink({ name }: { name: string }) {
  const scope = useContext(VariableScopeContext)
  return (
    <button type="button" className="variable-link" onMouseEnter={(e) => hoverVariable(name, scope, e.currentTarget.getBoundingClientRect())}
      onMouseLeave={leaveVariable} onClick={(e) => openVariable(name, scope, e.currentTarget.getBoundingClientRect())}>{`{{${name}}}`}</button>
  )
}
