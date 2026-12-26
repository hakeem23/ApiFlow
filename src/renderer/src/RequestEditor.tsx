import { useMemo, useState } from 'react'
import type { ApiRequest, BodyMode, RawLanguage } from '../../shared/types'
import { prepareRequest } from '../../shared/prepare'
import { effectiveAuth, locate } from '../../shared/tree'
import { withParams, withUrl } from '../../shared/url'
import { cancelRequest, collectionLookup, editItem, sendRequest, useStore } from './store'
import { AuthEditor, Code, count, KeyValueTable, Tabs } from './ui'
import { VariableLink, VariableScopeContext, VarInput } from './VariableBox'
import { ResponseView } from './ResponseView'

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
type Section = 'params' | 'headers' | 'auth' | 'body'

export function RequestEditor({ id }: { id: string }) {
  const ws = useStore((s) => s.workspace)
  const result = useStore((s) => s.responses[id])
  const sending = useStore((s) => Boolean(s.sending[id]))
  const located = locate(ws.collections, id)
  const request = located?.item.type === 'request' ? located.item : undefined
  const [section, setSection] = useState<Section>(request && request.body.mode !== 'none' ? 'body' : 'params')

  const preview = useMemo(() => {
    if (!located || !request) return null
    try { return prepareRequest(request, effectiveAuth(located), collectionLookup(ws, located.collection)) } catch { return null }
  }, [ws, request])

  const collectionId = located?.collection.id
  const scope = useMemo(() => ({ requestId: id, ...(collectionId ? { collectionId } : {}) }), [id, collectionId])
  if (!located || !request) return null
  const patch = (change: Partial<ApiRequest>): void => editItem(id, (item) => { Object.assign(item, change) })
  const patchBody = (change: Partial<ApiRequest['body']>): void => patch({ body: { ...request.body, ...change } })
  const methods = METHODS.includes(request.method) ? METHODS : [request.method, ...METHODS]

  return (
    <VariableScopeContext.Provider value={scope}>
    <div className="request" onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void sendRequest(id) } }}>
      <div className="request-head">
        <input className="title" aria-label="Request name" value={request.name} onChange={(e) => patch({ name: e.target.value })} />
        <form className="urlbar" onSubmit={(e) => { e.preventDefault(); void sendRequest(id) }}>
          <select aria-label="Method" className={`method m-${request.method.toLowerCase()}`} value={request.method} onChange={(e) => patch({ method: e.target.value })}>
            {methods.map((m) => <option key={m}>{m}</option>)}
          </select>
          <VarInput aria-label="URL" placeholder="https://api.example.com/cars or {{baseUrl}}/cars" value={request.url}
            onChange={(e) => patch(withUrl(request, e.target.value))} />
          {sending
            ? <button type="button" className="danger" onClick={() => cancelRequest(id)}>Cancel</button>
            : <button type="submit" className="primary" title="Ctrl/Cmd + Enter">Send</button>}
        </form>
        {preview && preview.missing.length > 0
          ? <p className="hint warn">No value yet for {preview.missing.map((m, i) => <span key={m}>{i > 0 && ', '}<VariableLink name={m} /></span>)}</p>
          : preview && request.url.includes('{{') && <p className="hint">{preview.request.url}</p>}
        <Tabs value={section} onChange={setSection} items={[
          ['params', count('Params', request.params)], ['headers', count('Headers', request.headers)],
          ['auth', 'Auth'], ['body', request.body.mode === 'none' ? 'Body' : 'Body •']
        ]} />
      </div>
      <div className="request-body">
        {section === 'params' && <>
          <KeyValueTable rows={request.params} addLabel="Add parameter" onChange={(rows) => patch(withParams(request, rows))} />
          {request.pathVars.length > 0 && <><h3>Path variables</h3>
            <KeyValueTable fixedKeys rows={request.pathVars} onChange={(pathVars) => patch({ pathVars })} /></>}
        </>}
        {section === 'headers' && <KeyValueTable rows={request.headers} addLabel="Add header" onChange={(headers) => patch({ headers })} />}
        {section === 'auth' && <AuthEditor canInherit auth={request.auth} onChange={(auth) => patch({ auth })} />}
        {section === 'body' && <BodyEditor body={request.body} onChange={patchBody} />}
      </div>
      <div className="response-pane">
        {sending ? <p className="empty">Sending…</p> : <ResponseView result={result} empty="Send the request to see its response." />}
      </div>
    </div>
    </VariableScopeContext.Provider>
  )
}

function BodyEditor({ body, onChange }: { body: ApiRequest['body']; onChange: (change: Partial<ApiRequest['body']>) => void }) {
  const format = (): void => { try { onChange({ text: JSON.stringify(JSON.parse(body.text), null, 2) }) } catch { /* not plain JSON yet */ } }
  return (
    <div className="body-editor">
      <div className="row">
        <select aria-label="Body type" value={body.mode} onChange={(e) => onChange({ mode: e.target.value as BodyMode })}>
          <option value="none">No body</option><option value="raw">Raw</option><option value="urlencoded">URL-encoded form</option>
          <option value="form">Multipart form</option><option value="graphql">GraphQL</option><option value="binary">File</option>
        </select>
        {body.mode === 'raw' && <select aria-label="Language" value={body.language} onChange={(e) => onChange({ language: e.target.value as RawLanguage })}>
          <option value="json">JSON</option><option value="text">Text</option><option value="xml">XML</option><option value="html">HTML</option><option value="javascript">JavaScript</option>
        </select>}
        {body.mode === 'raw' && body.language === 'json' && <button onClick={format}>Format</button>}
      </div>
      {body.mode === 'raw' && <Code label="Request body" language={body.language} value={body.text} onChange={(text) => onChange({ text })} />}
      {body.mode === 'graphql' && <>
        <Code label="GraphQL query" language="text" value={body.text} onChange={(text) => onChange({ text })} />
        <h3>Variables (JSON)</h3>
        <Code label="GraphQL variables" language="json" value={body.graphqlVariables} onChange={(graphqlVariables) => onChange({ graphqlVariables })} />
      </>}
      {(body.mode === 'urlencoded' || body.mode === 'form') && <KeyValueTable files={body.mode === 'form'} rows={body.fields} addLabel="Add field" onChange={(fields) => onChange({ fields })} />}
      {body.mode === 'binary' && <div className="row">
        <VarInput className="grow" aria-label="File path" placeholder="File path" value={body.filePath} onChange={(e) => onChange({ filePath: e.target.value })} />
        <button onClick={() => void window.api.pickFile().then((p) => p && onChange({ filePath: p }))}>Browse</button>
      </div>}
    </div>
  )
}
