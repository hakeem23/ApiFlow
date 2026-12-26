import { useContext, useMemo, useRef, type ReactNode } from 'react'
import CodeMirror from '@uiw/react-codemirror'
import { EditorView } from '@codemirror/view'
import { json } from '@codemirror/lang-json'
import { xml } from '@codemirror/lang-xml'
import { Plus, Trash2 } from 'lucide-react'
import type { Auth, KeyValue } from '../../shared/types'
import { kv } from '../../shared/factory'
import { finishRename } from './store'
import { codeVariables } from './codeVariables'
import { useKnownVariables, VariableScopeContext, VarInput } from './VariableBox'

export const Method = ({ name }: { name: string }) => <span className={`method m-${name.toLowerCase()}`}>{name === 'DELETE' ? 'DEL' : name === 'OPTIONS' ? 'OPT' : name}</span>

/** Edits a name in place. Enter or clicking away saves it, Escape cancels. */
export function RenameInput({ id, name }: { id: string; name: string }) {
  const done = useRef(false)
  const finish = (value?: string): void => { if (!done.current) { done.current = true; finishRename(id, value) } }
  return (
    <input className="rename nodrag" aria-label="New name" defaultValue={name} spellCheck={false}
      ref={(el) => { if (el && document.activeElement !== el) { el.focus(); el.select() } }}
      onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onBlur={(e) => finish(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') finish(e.currentTarget.value)
        if (e.key === 'Escape') finish()
      }} />
  )
}

const dark = window.matchMedia('(prefers-color-scheme: dark)')

export function Code({ value, onChange, language, label, wrap = true }: {
  value: string; onChange?: (value: string) => void; language: string; label: string; wrap?: boolean
}) {
  const scope = useContext(VariableScopeContext)
  const editable = Boolean(onChange)
  // Responses are shown as they are: braces in them are not variables.
  const known = useKnownVariables(editable ? value : '', scope)
  const extensions = useMemo(() => [
    ...(editable ? [codeVariables(known, scope)] : []),
    ...(language === 'json' ? [json()] : language === 'xml' || language === 'html' ? [xml()] : []),
    ...(wrap ? [EditorView.lineWrapping] : []),
    EditorView.contentAttributes.of({ 'aria-label': label })
  ], [language, wrap, label, editable, known, scope])
  return (
    <CodeMirror className="code" value={value} height="100%" theme={dark.matches ? 'dark' : 'light'} extensions={extensions}
      readOnly={!onChange} basicSetup={{ highlightActiveLine: Boolean(onChange), highlightActiveLineGutter: false }}
      {...(onChange ? { onChange } : {})} />
  )
}

export function KeyValueTable({ rows, onChange, files, fixedKeys, addLabel = 'Add row', keyLabel = 'Name', valueLabel = 'Value' }: {
  rows: KeyValue[]; onChange: (rows: KeyValue[]) => void; files?: boolean; fixedKeys?: boolean
  addLabel?: string; keyLabel?: string; valueLabel?: string
}) {
  const patch = (id: string, change: Partial<KeyValue>): void => onChange(rows.map((r) => (r.id === id ? { ...r, ...change } : r)))
  return (
    <div className="kv">
      {rows.map((row) => (
        <div className="kv-row" key={row.id}>
          {!fixedKeys && <input type="checkbox" aria-label="Enabled" checked={row.enabled} onChange={(e) => patch(row.id, { enabled: e.target.checked })} />}
          <VarInput placeholder={keyLabel} aria-label={keyLabel} value={row.key} readOnly={fixedKeys} onChange={(e) => patch(row.id, { key: e.target.value })} />
          {files && (
            <select aria-label="Field type" value={row.type ?? 'text'} onChange={(e) => patch(row.id, { type: e.target.value as 'text' | 'file', value: '' })}>
              <option value="text">Text</option><option value="file">File</option>
            </select>
          )}
          <VarInput className="value" placeholder={row.type === 'file' ? 'File path' : valueLabel} aria-label={valueLabel} value={row.value} onChange={(e) => patch(row.id, { value: e.target.value })} />
          {files && row.type === 'file' && <button onClick={() => void window.api.pickFile().then((p) => p && patch(row.id, { value: p }))}>Browse</button>}
          {!fixedKeys && <button className="icon" aria-label="Remove row" onClick={() => onChange(rows.filter((r) => r.id !== row.id))}><Trash2 size={14} /></button>}
        </div>
      ))}
      {!fixedKeys && <button className="ghost" onClick={() => onChange([...rows, kv()])}><Plus size={14} /> {addLabel}</button>}
    </div>
  )
}

export function AuthEditor({ auth, onChange, canInherit }: { auth: Auth; onChange: (auth: Auth) => void; canInherit: boolean }) {
  const field = (label: string, key: 'token' | 'username' | 'password' | 'key' | 'value'): ReactNode => (
    <label>{label}<VarInput value={auth[key] ?? ''} onChange={(e) => onChange({ ...auth, [key]: e.target.value })} /></label>
  )
  return (
    <div className="form">
      <label>Type
        <select value={auth.type} onChange={(e) => onChange({ ...auth, type: e.target.value as Auth['type'] })}>
          {canInherit && <option value="inherit">Inherit from parent</option>}
          <option value="none">No auth</option>
          <option value="bearer">Bearer token</option>
          <option value="basic">Basic auth</option>
          <option value="apikey">API key</option>
        </select>
      </label>
      {auth.type === 'bearer' && field('Token', 'token')}
      {auth.type === 'basic' && <>{field('Username', 'username')}{field('Password', 'password')}</>}
      {auth.type === 'apikey' && <>
        {field('Key', 'key')}{field('Value', 'value')}
        <label>Add to
          <select value={auth.addTo ?? 'header'} onChange={(e) => onChange({ ...auth, addTo: e.target.value as 'header' | 'query' })}>
            <option value="header">Header</option><option value="query">Query string</option>
          </select>
        </label>
      </>}
      {auth.type === 'inherit' && <p className="hint">Uses the auth set on the folder or collection that holds this item.</p>}
    </div>
  )
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (value: T) => void; items: [T, string][] }) {
  return (
    <div className="subtabs" role="tablist">
      {items.map(([id, label]) => <button key={id} role="tab" aria-selected={id === value} onClick={() => onChange(id)}>{label}</button>)}
    </div>
  )
}

export const count = (label: string, rows: KeyValue[]): string => {
  const n = rows.filter((r) => r.enabled && r.key).length
  return n ? `${label} (${n})` : label
}
