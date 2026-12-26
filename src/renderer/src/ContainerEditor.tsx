import { useMemo, useState } from 'react'
import { locate } from '../../shared/tree'
import type { Auth, KeyValue } from '../../shared/types'
import { edit, useStore } from './store'
import { VariableScopeContext } from './VariableBox'
import { AuthEditor, count, KeyValueTable, Tabs } from './ui'

/** Edits a collection or a folder. */
export function ContainerEditor({ id }: { id: string }) {
  const ws = useStore((s) => s.workspace)
  const [tab, setTab] = useState<'variables' | 'auth'>('variables')
  const collection = ws.collections.find((c) => c.id === id)
  const located = locate(ws.collections, id)
  const folder = located?.item
  const collectionId = collection?.id ?? located?.collection.id
  const scope = useMemo(() => (collectionId ? { collectionId } : {}), [collectionId])
  const node = collection ?? folder
  if (!node) return null
  const patch = (change: { name?: string; auth?: Auth; variables?: KeyValue[] }): void => edit((w) => {
    Object.assign(w.collections.find((c) => c.id === id) ?? locate(w.collections, id)!.item, change)
  })
  const auth = <AuthEditor auth={node.auth} canInherit={!collection} onChange={(a) => patch({ auth: a })} />
  return (
    <VariableScopeContext.Provider value={scope}>
    <div className="page">
      <input className="title" aria-label="Name" value={node.name} onChange={(e) => patch({ name: e.target.value })} />
      {collection ? <>
        <Tabs value={tab} onChange={setTab} items={[['variables', count('Variables', collection.variables)], ['auth', 'Auth']]} />
        {tab === 'auth' ? auth : <>
          <p className="hint">Use a variable in any request as {'{{name}}'}. The active environment overrides these values.</p>
          <KeyValueTable rows={collection.variables} addLabel="Add variable" onChange={(variables) => patch({ variables })} />
        </>}
      </> : <><h3>Auth</h3>{auth}</>}
    </div>
    </VariableScopeContext.Provider>
  )
}

export function EnvironmentEditor({ id }: { id: string }) {
  const scope = useMemo(() => ({ environmentId: id }), [id])
  const environment = useStore((s) => s.workspace.environments.find((e) => e.id === id))
  if (!environment) return null
  const patch = (change: { name?: string; variables?: KeyValue[] }): void =>
    edit((w) => { Object.assign(w.environments.find((e) => e.id === id)!, change) })
  return (
    <VariableScopeContext.Provider value={scope}>
    <div className="page">
      <input className="title" aria-label="Name" value={environment.name} onChange={(e) => patch({ name: e.target.value })} />
      <p className="hint">Select this environment in the top bar to use its variables as {'{{name}}'}.</p>
      <KeyValueTable rows={environment.variables} addLabel="Add variable" onChange={(variables) => patch({ variables })} />
    </div>
    </VariableScopeContext.Provider>
  )
}
