import { useState } from 'react'
import { ReactFlowProvider } from '@xyflow/react'
import { Box, Globe, Folder as FolderIcon, Settings as SettingsIcon, Workflow, X } from 'lucide-react'
import type { Workspace } from '../../shared/types'
import { newCollection, newFlow } from '../../shared/factory'
import { locate } from '../../shared/tree'
import { closeTab, dismiss, edit, importFiles, loadExample, notify, openTab, useStore, type Tab } from './store'
import { Sidebar } from './Sidebar'
import { RequestEditor } from './RequestEditor'
import { ContainerEditor, EnvironmentEditor } from './ContainerEditor'
import { FlowEditor } from './FlowEditor'
import { VariableBox } from './VariableBox'
import { showMenu } from './menu'
import { tabMenu } from './menus'
import { Method, RenameInput } from './ui'

export function App() {
  const { workspace, tabs, activeTab, notices, renaming } = useStore()
  const active = tabs.find((t) => t.id === activeTab)
  return (
    <div className="app">
      <Sidebar />
      <main>
        <header className="topbar">
          <div className="tabs" role="tablist">
            {tabs.map((tab) => (
              <div key={tab.id} role="tab" aria-selected={tab.id === activeTab} className="tab"
                onClick={() => openTab(tab.kind, tab.id)} onAuxClick={(e) => e.button === 1 && closeTab(tab.id)}
                onContextMenu={(e) => void showMenu(e, tabMenu(tab))}>
                <TabLabel tab={tab} workspace={workspace} renaming={renaming?.where === 'tab' && renaming.id === tab.id} />
                <button className="icon" aria-label="Close tab" onClick={(e) => { e.stopPropagation(); closeTab(tab.id) }}><X size={13} /></button>
              </div>
            ))}
          </div>
          <select aria-label="Active environment" value={workspace.activeEnvironmentId ?? ''}
            onChange={(e) => { const id = e.target.value || null; edit((ws) => { ws.activeEnvironmentId = id }) }}>
            <option value="">No environment</option>
            {workspace.environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
          <SettingsMenu />
        </header>
        <section className="content">{active ? <Editor key={active.id} tab={active} /> : <Welcome />}</section>
      </main>
      <VariableBox />
      <div className="notices" role="status">
        {notices.map((n) => (
          <div key={n.id} className={`notice ${n.tone}`}>
            <span>{n.text}</span>
            <button className="icon" aria-label="Dismiss" onClick={() => dismiss(n.id)}><X size={14} /></button>
          </div>
        ))}
      </div>
    </div>
  )
}

function Editor({ tab }: { tab: Tab }) {
  switch (tab.kind) {
    case 'request': return <RequestEditor id={tab.id} />
    case 'environment': return <EnvironmentEditor id={tab.id} />
    case 'flow': return <ReactFlowProvider><FlowEditor id={tab.id} /></ReactFlowProvider>
    default: return <ContainerEditor id={tab.id} />
  }
}

function TabLabel({ tab, workspace, renaming }: { tab: Tab; workspace: Workspace; renaming: boolean }) {
  const item = tab.kind === 'flow' ? workspace.flows.find((f) => f.id === tab.id)
    : tab.kind === 'environment' ? workspace.environments.find((e) => e.id === tab.id)
    : tab.kind === 'collection' ? workspace.collections.find((c) => c.id === tab.id)
    : locate(workspace.collections, tab.id)?.item
  if (!item) return null
  const icon = tab.kind === 'flow' ? <Workflow size={14} /> : tab.kind === 'environment' ? <Globe size={14} />
    : tab.kind === 'collection' ? <Box size={14} /> : 'method' in item ? <Method name={item.method} /> : <FolderIcon size={14} />
  return <>{icon}{renaming ? <RenameInput id={tab.id} name={item.name} /> : <span>{item.name}</span>}</>
}

function SettingsMenu() {
  const [open, setOpen] = useState(false)
  const settings = useStore((s) => s.workspace.settings)
  return (
    <div className="menu-anchor">
      <button className="icon" aria-label="Settings" aria-expanded={open} onClick={() => setOpen(!open)}><SettingsIcon size={16} /></button>
      {open && <>
        <div className="backdrop" onClick={() => setOpen(false)} />
        <div className="popover">
          <label className="check"><input type="checkbox" checked={settings.verifyTls}
            onChange={(e) => { const on = e.target.checked; edit((ws) => { ws.settings.verifyTls = on }) }} /> Verify TLS certificates</label>
          <label>Timeout in ms (0 for none)
            <input type="number" min={0} value={settings.timeoutMs}
              onChange={(e) => { const ms = Math.max(0, Number(e.target.value)); edit((ws) => { ws.settings.timeoutMs = ms }) }} /></label>
          <button onClick={() => { window.api.clearJar('default'); setOpen(false); notify('Cookies cleared.') }}>Clear cookies</button>
        </div>
      </>}
    </div>
  )
}

function Welcome() {
  return (
    <div className="welcome">
      <Workflow size={36} />
      <h1>Call an API, then chain it</h1>
      <p>Import your Postman collection or create requests here. Then drag them into a flow and connect what happens on success and on failure.</p>
      <div className="row">
        <button className="primary" onClick={() => void importFiles()}>Import from Postman</button>
        <button onClick={() => { const c = newCollection(); edit((ws) => { ws.collections.push(c) }); openTab('collection', c.id) }}>New collection</button>
        <button onClick={() => { const f = newFlow(); edit((ws) => { ws.flows.push(f) }); openTab('flow', f.id) }}>New flow</button>
        <button onClick={() => loadExample()}>Load the car API example</button>
        <button onClick={() => loadExample(true)}>Load the full example flow</button>
      </div>
    </div>
  )
}
