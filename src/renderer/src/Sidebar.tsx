import { useState, type ReactNode } from 'react'
import { Box, ChevronDown, ChevronRight, Copy, FilePlus, Folder as FolderIcon, FolderPlus, Globe, Import, Plus, Trash2, Workflow } from 'lucide-react'
import type { Collection, CollectionItem, Folder } from '../../shared/types'
import { newCollection, newFlow, newFolder, newId, newRequest } from '../../shared/factory'
import { addItem, duplicateFlow, duplicateItem, edit, importFiles, loadExample, openTab, remove, useStore, type Section } from './store'
import { startDrag } from './drag'
import { runShortcut, showMenu, type MenuItem } from './menu'
import { collectionMenu, environmentMenu, flowMenu, folderMenu, requestMenu } from './menus'
import { Method, RenameInput } from './ui'

const sections: [Section, string, ReactNode][] = [
  ['collections', 'Collections', <Box size={18} />],
  ['flows', 'Flows', <Workflow size={18} />],
  ['environments', 'Environments', <Globe size={18} />]
]

export function Sidebar() {
  const { workspace: ws, section, sidebarOpen, activeTab } = useStore()
  const [filter, setFilter] = useState('')
  const matches = (name: string): boolean => name.toLowerCase().includes(filter.trim().toLowerCase())

  const create = (): void => {
    if (section === 'collections') {
      const c = newCollection()
      edit((w) => { w.collections.push(c) })
      openTab('collection', c.id)
    } else if (section === 'flows') {
      const f = newFlow()
      edit((w) => { w.flows.push(f) })
      openTab('flow', f.id)
    } else {
      const id = newId()
      edit((w) => { w.environments.push({ id, name: 'New environment', variables: [] }); w.activeEnvironmentId ??= id })
      openTab('environment', id)
    }
  }

  const emptyMenu = (): MenuItem[] => [
    { label: `New ${section.slice(0, -1)}`, run: create },
    ...(section === 'flows' ? [{ label: 'Add the full example flow', run: () => loadExample(true) }] : [{ label: 'Import from Postman', run: () => void importFiles() }])
  ]

  return (
    <aside className="sidebar">
      <nav className="rail">
        {sections.map(([id, label, icon]) => (
          <button key={id} aria-pressed={sidebarOpen && section === id} title={sidebarOpen && section === id ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
            onClick={() => useStore.setState({ section: id, sidebarOpen: !(sidebarOpen && section === id) })}>{icon}<span>{label}</span></button>
        ))}
      </nav>
      {sidebarOpen && <div className="panel">
        <div className="panel-head">
          <h2>{sections.find(([id]) => id === section)![1]}</h2>
          {section !== 'flows' && <button className="icon" title="Import from Postman" aria-label="Import from Postman" onClick={() => void importFiles()}><Import size={16} /></button>}
          <button className="icon" title="New" aria-label={`New in ${section}`} onClick={create}><Plus size={16} /></button>
        </div>
        <input className="filter" type="search" placeholder="Filter" aria-label="Filter" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <div className="tree" onContextMenu={(e) => void showMenu(e, emptyMenu())}>
          {section === 'collections' && ws.collections.map((c) => <CollectionRow key={c.id} collection={c} filter={filter.trim()} matches={matches} />)}
          {section === 'flows' && ws.flows.filter((f) => matches(f.name)).map((f) => (
            <Row key={f.id} id={f.id} menu={() => flowMenu(f)} depth={0} active={activeTab === f.id} icon={<Workflow size={14} />} name={f.name} onOpen={() => openTab('flow', f.id)}>
              <Action label="Duplicate" icon={<Copy size={13} />} run={() => duplicateFlow(f)} />
              <Action label="Delete" icon={<Trash2 size={13} />} run={() => void remove('flow', f.id, f.name)} />
            </Row>
          ))}
          {section === 'environments' && ws.environments.filter((e) => matches(e.name)).map((e) => (
            <Row key={e.id} id={e.id} menu={() => environmentMenu(e)} depth={0} active={activeTab === e.id} icon={<Globe size={14} />} name={e.name} onOpen={() => openTab('environment', e.id)}>
              <Action label="Delete" icon={<Trash2 size={13} />} run={() => void remove('environment', e.id, e.name)} />
            </Row>
          ))}
          {section === 'flows' && <button className="ghost" onClick={() => loadExample(true)}><Plus size={14} /> Add the full example flow</button>}
          {ws[section].length === 0 && <p className="hint">Nothing here yet. Use + to create one{section !== 'flows' && ', or import from Postman'}.</p>}
        </div>
      </div>}
    </aside>
  )
}

function Action({ label, icon, run }: { label: string; icon: ReactNode; run: () => void }) {
  return <button className="icon" title={label} aria-label={label} onClick={(e) => { e.stopPropagation(); run() }}>{icon}</button>
}

function Row({ id, menu, depth, active, icon, name, onOpen, onDragStart, children }: {
  id: string; menu: () => MenuItem[]; depth: number; active: boolean; icon: ReactNode; name: string; onOpen: () => void
  onDragStart?: React.DragEventHandler; children: ReactNode
}) {
  const renaming = useStore((s) => s.renaming?.where === 'tree' && s.renaming.id === id)
  const cut = useStore((s) => s.clip?.mode === 'cut' && s.clip.item.id === id)
  return (
    <div className={`tree-row ${active ? 'active' : ''} ${cut ? 'cut' : ''}`} style={{ paddingLeft: 8 + depth * 14 }} role="button" tabIndex={0}
      draggable={Boolean(onDragStart) && !renaming} onDragStart={onDragStart} onClick={onOpen} onContextMenu={(e) => void showMenu(e, menu())}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return
        if (e.key === 'Enter') onOpen()
        else runShortcut(e, menu())
      }}>
      {icon}{renaming ? <RenameInput id={id} name={name} /> : <><span className="name" title={name}>{name}</span><span className="actions">{children}</span></>}
    </div>
  )
}

interface TreeProps { filter: string; matches: (name: string) => boolean }

const containsMatch = (item: CollectionItem, matches: TreeProps['matches']): boolean =>
  matches(item.name) || (item.type === 'folder' && item.items.some((i) => containsMatch(i, matches)))

function CollectionRow({ collection, ...props }: { collection: Collection } & TreeProps) {
  return <Branch node={collection} kind="collection" depth={0} {...props} />
}

function Branch({ node, kind, depth, filter, matches }: { node: Collection | Folder; kind: 'collection' | 'folder'; depth: number } & TreeProps) {
  const [open, setOpen] = useState(true)
  const activeTab = useStore((s) => s.activeTab)
  const items = !filter || matches(node.name) ? node.items : node.items.filter((i) => containsMatch(i, matches))
  if (filter && !items.length && !matches(node.name)) return null
  const Chevron = open ? ChevronDown : ChevronRight
  return (
    <>
      <Row id={node.id} menu={() => ('variables' in node ? collectionMenu(node) : folderMenu(node.id, node.name))} depth={depth} active={activeTab === node.id} name={node.name} onOpen={() => openTab(kind, node.id)}
        icon={<><button className="icon chevron" aria-label={open ? 'Collapse' : 'Expand'} onClick={(e) => { e.stopPropagation(); setOpen(!open) }}><Chevron size={14} /></button>
          {kind === 'collection' ? <Box size={14} /> : <FolderIcon size={14} />}</>}>
        <Action label="Add request" icon={<FilePlus size={13} />} run={() => { setOpen(true); addItem(node.id, newRequest()) }} />
        <Action label="Add folder" icon={<FolderPlus size={13} />} run={() => { setOpen(true); addItem(node.id, newFolder()) }} />
        <Action label="Delete" icon={<Trash2 size={13} />} run={() => void remove(kind, node.id, node.name)} />
      </Row>
      {open && items.map((item) => item.type === 'folder'
        ? <Branch key={item.id} node={item} kind="folder" depth={depth + 1} filter={filter} matches={matches} />
        : (
          <Row key={item.id} id={item.id} menu={() => requestMenu(item.id, item.name)} depth={depth + 1} active={activeTab === item.id} name={item.name} icon={<Method name={item.method} />}
            onOpen={() => openTab('request', item.id)} onDragStart={startDrag({ kind: 'request', requestId: item.id })}>
            <Action label="Duplicate" icon={<Copy size={13} />} run={() => duplicateItem(item.id)} />
            <Action label="Delete" icon={<Trash2 size={13} />} run={() => void remove('request', item.id, item.name)} />
          </Row>
        ))}
    </>
  )
}
