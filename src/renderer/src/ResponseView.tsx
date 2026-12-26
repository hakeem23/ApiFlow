import { useMemo, useState, type ReactNode } from 'react'
import type { HttpResponse, HttpResult } from '../../shared/types'
import { formatPath, toText, type PathSegment } from '../../shared/jsonPath'
import { copyText } from './store'
import { showMenu, type MenuItem } from './menu'
import { Code, Tabs } from './ui'

const DISPLAY_LIMIT = 2_000_000
const formatSize = (n: number): string => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`)

/** A value the user clicked in a response. */
export interface Pick { source: 'body' | 'header'; path: string; name: string; value: string; action?: 'save' | 'check' }

const variableName = (text: string): string => text.replace(/[^\w-]/g, '_')

const pickMenu = (pick: Pick, onPick: (pick: Pick) => void): MenuItem[] => [
  { label: 'Copy value', run: () => copyText(pick.value, 'Value') },
  { label: pick.source === 'header' ? 'Copy header name' : 'Copy path', run: () => copyText(pick.path, pick.source === 'header' ? 'Header name' : 'Path') },
  { label: 'Copy as variable', run: () => copyText(`{{$response.${pick.source === 'header' ? 'headers' : 'body'}.${pick.path}}}`, 'Variable') },
  '-',
  { label: `Save as {{${pick.name}}}`, run: () => onPick({ ...pick, action: 'save' }) },
  { label: 'Add a success rule', run: () => onPick({ ...pick, action: 'check' }) }
]

/** With `onPick`, body values and headers can be clicked. */
export function ResponseView({ result, empty, onPick }: {
  result: HttpResult | undefined; empty: string; onPick?: (pick: Pick) => void
}) {
  if (!result) return <p className="empty">{empty}</p>
  if (!result.ok) return <div className="empty error"><strong>{result.cancelled ? 'Cancelled' : 'The request failed'}</strong><p>{result.error}</p></div>
  return <Loaded response={result.response} {...(onPick ? { onPick } : {})} />
}

function Loaded({ response, onPick }: { response: HttpResponse; onPick?: (pick: Pick) => void }) {
  const [tab, setTab] = useState<'body' | 'headers'>('body')
  const parsed = useMemo(() => {
    if (response.body.length > DISPLAY_LIMIT) return undefined
    try { return { value: JSON.parse(response.body) as unknown } } catch { return undefined }
  }, [response])
  // Formatting parsed JSON would round very large integers, so those bodies stay as they were sent.
  const text = useMemo(() => {
    if (!parsed || /\d{16,}/.test(response.body)) return response.body.slice(0, DISPLAY_LIMIT)
    return JSON.stringify(parsed.value, null, 2)
  }, [response, parsed])

  const save = (): void => {
    const type = response.headers.find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? ''
    const extension = parsed ? 'json' : /^[a-z]+\/([a-z\d]+)/i.exec(type)?.[1] ?? 'txt'
    const bytes = response.binaryBase64 ?? btoa(Array.from(new TextEncoder().encode(response.body), (b) => String.fromCharCode(b)).join(''))
    void window.api.saveFile(`response.${extension}`, bytes)
  }
  return (
    <div className="response">
      <div className="response-head">
        <Tabs value={tab} onChange={setTab} items={[['body', 'Body'], ['headers', `Headers (${response.headers.length})`]]} />
        <span className={`status s${String(response.status)[0]}`}>{response.status} {response.statusText}</span>
        <span className="meta">{response.timeMs} ms</span><span className="meta">{formatSize(response.size)}</span>
        {response.body && <button className="ghost" onClick={() => copyText(response.body, 'Response body')}>Copy</button>}
        <button className="ghost" onClick={save}>Save</button>
      </div>
      {tab === 'headers'
        ? <dl className="headers">{response.headers.map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{onPick
          ? <PickButton title="Use this header" pick={{ source: 'header', path: k, name: variableName(k), value: v }} onPick={onPick}>{v}</PickButton> : v}</dd></div>)}</dl>
        : response.binaryBase64 !== undefined ? <p className="empty">Binary response. Use Save to write it to a file.</p>
        : !response.body ? <p className="empty">The response has no body.</p>
        : onPick && parsed && typeof parsed.value === 'object' && parsed.value !== null
          ? <div className="json-tree"><JsonNode value={parsed.value} path={[]} onPick={onPick} /></div>
          : <>
            {response.body.length > DISPLAY_LIMIT && <p className="hint warn">Showing the first 2 MB. Use Save for the whole body.</p>}
            <Code label="Response body" language={parsed ? 'json' : /^\s*</.test(text) ? 'xml' : 'text'} value={text} />
          </>}
    </div>
  )
}

function PickButton({ pick, onPick, title, children }: { pick: Pick; onPick: (pick: Pick) => void; title: string; children: ReactNode }) {
  return <button className="json-leaf" title={title} onClick={() => onPick(pick)} onContextMenu={(e) => void showMenu(e, pickMenu(pick, onPick))}>{children}</button>
}

const TREE_LIMIT = 100

function JsonNode({ value, path, onPick }: { value: unknown; path: PathSegment[]; onPick: (pick: Pick) => void }) {
  const key = path.at(-1)
  const label = key !== undefined && <span className="json-key">{key}: </span>
  if (value !== null && typeof value === 'object') {
    const entries: [PathSegment, unknown][] = Array.isArray(value) ? value.map((v, i) => [i, v]) : Object.entries(value)
    return (
      <details open={path.length < 3}>
        <summary>{label}<span className="meta">{Array.isArray(value) ? `[${entries.length}]` : `{${entries.length}}`}</span></summary>
        {entries.slice(0, TREE_LIMIT).map(([k, v]) => <JsonNode key={k} value={v} path={[...path, k]} onPick={onPick} />)}
        {entries.length > TREE_LIMIT && <p className="hint">{entries.length - TREE_LIMIT} more not shown</p>}
      </details>
    )
  }
  const name = variableName(String([...path].reverse().find((s) => typeof s === 'string') ?? 'value'))
  return (
    <PickButton title="Use this value" pick={{ source: 'body', path: formatPath(path), name, value: toText(value) }} onPick={onPick}>
      {label}<span className={`json-${value === null ? 'null' : typeof value}`}>{JSON.stringify(value)}</span>
    </PickButton>
  )
}
