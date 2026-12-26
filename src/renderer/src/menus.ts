import type { Collection, Environment, Flow } from '../../shared/types'
import { newFolder, newRequest } from '../../shared/factory'
import { toCurl } from '../../shared/curl'
import { prepareRequest } from '../../shared/prepare'
import { effectiveAuth, locate } from '../../shared/tree'
import type { MenuItem } from './menu'
import {
  addItem, canPaste, closeTab, collectionLookup, copyItem, copyText, duplicateCollection, duplicateEnvironment, duplicateFlow, duplicateItem,
  edit, move, notify, openTab, pasteItem, remove, sendRequest, startFlow, startRename, useStore, type Tab, type TabKind
} from './store'

const { getState: get } = useStore

const moveItems = (kind: TabKind, id: string): MenuItem[] => [
  { label: 'Move up', shortcut: 'Alt+ArrowUp', run: () => move(kind, id, -1) },
  { label: 'Move down', shortcut: 'Alt+ArrowDown', run: () => move(kind, id, 1) }
]
const renameItem = (id: string): MenuItem => ({ label: 'Rename', shortcut: 'F2', run: () => startRename('tree', id) })
const deleteItem = (kind: TabKind, id: string, name: string): MenuItem => ({ label: 'Delete', shortcut: 'Delete', run: () => void remove(kind, id, name) })

/** Copies a request's URL or a ready-to-run command, with variables filled in where they are known. */
export function copyRequestItems(id: string): MenuItem[] {
  const prepared = () => {
    const ws = get().workspace
    const located = locate(ws.collections, id)
    if (located?.item.type !== 'request') return undefined
    try { return prepareRequest(located.item, effectiveAuth(located), collectionLookup(ws, located.collection)).request }
    catch (error) { notify((error as Error).message, 'error'); return undefined }
  }
  return [
    { label: 'Copy URL', run: () => { const r = prepared(); if (r) copyText(r.url, 'URL') } },
    { label: 'Copy as cURL (bash)', run: () => { const r = prepared(); if (r) copyText(toCurl(r), 'cURL command') } }
  ]
}

export const requestMenu = (id: string, name: string): MenuItem[] => [
  { label: 'Open', run: () => openTab('request', id) },
  { label: 'Send', run: () => { openTab('request', id); void sendRequest(id) } },
  '-',
  renameItem(id),
  { label: 'Duplicate', shortcut: 'CmdOrCtrl+D', run: () => duplicateItem(id) },
  '-',
  ...clipboardItems(id),
  ...copyRequestItems(id),
  '-',
  ...moveItems('request', id),
  '-',
  deleteItem('request', id, name)
]

const clipboardItems = (id: string): MenuItem[] => [
  { label: 'Cut', shortcut: 'CmdOrCtrl+X', run: () => copyItem(id, 'cut') },
  { label: 'Copy', shortcut: 'CmdOrCtrl+C', run: () => copyItem(id, 'copy') },
  { label: 'Paste', shortcut: 'CmdOrCtrl+V', disabled: !canPaste(id), run: () => pasteItem(id) }
]

const addItems = (id: string): MenuItem[] => [
  { label: 'New request', run: () => addItem(id, newRequest()) },
  { label: 'New folder', run: () => addItem(id, newFolder()) }
]

export const folderMenu = (id: string, name: string): MenuItem[] => [
  ...addItems(id), '-', renameItem(id),
  { label: 'Duplicate', shortcut: 'CmdOrCtrl+D', run: () => duplicateItem(id) },
  '-', ...clipboardItems(id), '-', ...moveItems('folder', id), '-', deleteItem('folder', id, name)
]

export const collectionMenu = (c: Collection): MenuItem[] => [
  ...addItems(c.id),
  { label: 'Paste', shortcut: 'CmdOrCtrl+V', disabled: !canPaste(c.id), run: () => pasteItem(c.id) },
  '-', renameItem(c.id),
  { label: 'Duplicate', shortcut: 'CmdOrCtrl+D', run: () => duplicateCollection(c) },
  { label: 'Edit variables and auth', run: () => openTab('collection', c.id) },
  '-', ...moveItems('collection', c.id), '-', deleteItem('collection', c.id, c.name)
]

export const flowMenu = (f: Flow): MenuItem[] => [
  { label: 'Open', run: () => openTab('flow', f.id) },
  { label: 'Run', disabled: get().runs[f.id]?.status === 'running', run: () => { openTab('flow', f.id); void startFlow(f.id) } },
  '-', renameItem(f.id),
  { label: 'Duplicate', shortcut: 'CmdOrCtrl+D', run: () => duplicateFlow(f) },
  '-', ...moveItems('flow', f.id), '-', deleteItem('flow', f.id, f.name)
]

export function environmentMenu(e: Environment): MenuItem[] {
  const active = get().workspace.activeEnvironmentId === e.id
  return [
    { label: 'Open', run: () => openTab('environment', e.id) },
    { label: active ? 'Stop using this environment' : 'Use this environment', run: () => edit((ws) => { ws.activeEnvironmentId = active ? null : e.id }) },
    '-', renameItem(e.id),
    { label: 'Duplicate', shortcut: 'CmdOrCtrl+D', run: () => duplicateEnvironment(e) },
    '-', ...moveItems('environment', e.id), '-', deleteItem('environment', e.id, e.name)
  ]
}

export function tabMenu(tab: Tab): MenuItem[] {
  const { tabs } = get()
  const index = tabs.findIndex((t) => t.id === tab.id)
  const close = (list: Tab[]): void => list.forEach((t) => closeTab(t.id))
  return [
    { label: 'Rename', run: () => startRename('tab', tab.id) },
    ...(tab.kind === 'request' ? copyRequestItems(tab.id) : []),
    '-',
    { label: 'Close', run: () => closeTab(tab.id) },
    { label: 'Close others', disabled: tabs.length < 2, run: () => { close(tabs.filter((t) => t.id !== tab.id)); openTab(tab.kind, tab.id) } },
    { label: 'Close to the right', disabled: index === tabs.length - 1, run: () => close(tabs.slice(index + 1)) },
    { label: 'Close all', run: () => close(tabs) }
  ]
}
