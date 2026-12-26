import { create } from 'zustand'
import { produce } from 'immer'
import type { Collection, CollectionItem, Environment, Flow, FlowNodeData, FlowRun, HttpResult, Workspace } from '../../shared/types'
import { emptyWorkspace, newId, newNodeData } from '../../shared/factory'
import { runFlow } from '../../shared/engine'
import { importPostman } from '../../shared/postman'
import { prepareRequest } from '../../shared/prepare'
import { effectiveAuth, locate } from '../../shared/tree'
import { scopedLookup, toRecord } from '../../shared/variables'
import { createExample, createFullExample } from '../../shared/example'

export type TabKind = 'request' | 'folder' | 'collection' | 'environment' | 'flow'
export interface Tab { kind: TabKind; id: string }
export type Section = 'collections' | 'flows' | 'environments'
export interface Notice { id: string; tone: 'info' | 'error'; text: string }

export type RenamePlace = 'tree' | 'tab' | 'canvas'

interface State {
  ready: boolean
  workspace: Workspace
  tabs: Tab[]
  activeTab: string | null
  section: Section
  sidebarOpen: boolean
  notices: Notice[]
  /** What is being renamed in place, and where. */
  renaming: { where: RenamePlace; id: string } | null
  clip: { mode: 'copy' | 'cut'; item: CollectionItem } | null
  responses: Record<string, HttpResult>
  /** Request id to in-flight send id. */
  sending: Record<string, string>
  runs: Record<string, FlowRun>
}

export const useStore = create<State>(() => ({
  ready: false, workspace: emptyWorkspace(), tabs: [], activeTab: null, section: 'collections', sidebarOpen: true,
  notices: [], renaming: null, clip: null, responses: {}, sending: {}, runs: {}
}))

const { getState: get, setState: set } = useStore

/** Edits the workspace. Changes are saved automatically. */
export const edit = (recipe: (workspace: Workspace) => void): void =>
  set((s) => ({ workspace: produce(s.workspace, (draft) => { recipe(draft) }) }))

export const editItem = (id: string, recipe: (item: CollectionItem) => void): void =>
  edit((ws) => { const found = locate(ws.collections, id); if (found) recipe(found.item) })

export const editFlow = (id: string, recipe: (flow: Flow) => void): void =>
  edit((ws) => { const flow = ws.flows.find((f) => f.id === id); if (flow) recipe(flow) })

// --- Saving -----------------------------------------------------------------

let saveTimer: ReturnType<typeof setTimeout> | undefined
let savedWorkspace: Workspace | null = null

export async function init(): Promise<void> {
  const { workspace, warning } = await window.api.load()
  const loaded = workspace ? { ...emptyWorkspace(), ...workspace } : emptyWorkspace()
  // Flows saved by an earlier version may lack newer block settings.
  for (const node of loaded.flows.flatMap((f) => f.nodes)) node.data = { ...newNodeData(node.data.kind), ...node.data } as FlowNodeData
  savedWorkspace = loaded
  set({ workspace: loaded, ready: true })
  if (warning) notify(warning, 'error')

  useStore.subscribe((state) => {
    if (state.workspace === savedWorkspace) return
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      const current = get().workspace
      window.api.save(current).then(
        () => { savedWorkspace = current },
        (error) => notify(`Could not save your workspace: ${error.message}`, 'error')
      )
    }, 400)
  })
  window.addEventListener('beforeunload', () => {
    if (get().workspace !== savedWorkspace) window.api.saveSync(get().workspace)
  })
}

// --- Notices and tabs -------------------------------------------------------

export function notify(text: string, tone: Notice['tone'] = 'info'): void {
  const id = newId()
  set((s) => ({ notices: [...s.notices, { id, tone, text }] }))
  if (tone === 'info') setTimeout(() => dismiss(id), 8000)
}
export const dismiss = (id: string): void => set((s) => ({ notices: s.notices.filter((n) => n.id !== id) }))

export const openTab = (kind: TabKind, id: string): void => set((s) => ({
  activeTab: id, tabs: s.tabs.some((t) => t.id === id) ? s.tabs : [...s.tabs, { kind, id }]
}))

export function closeTab(id: string): void {
  set((s) => {
    const index = s.tabs.findIndex((t) => t.id === id)
    const tabs = s.tabs.filter((t) => t.id !== id)
    return { tabs, activeTab: s.activeTab === id ? tabs[Math.min(index, tabs.length - 1)]?.id ?? null : s.activeTab }
  })
}

/** Closes tabs whose item no longer exists. */
function pruneTabs(): void {
  const { workspace: ws, tabs } = get()
  for (const { kind, id } of tabs) {
    const exists = kind === 'flow' ? ws.flows.some((f) => f.id === id)
      : kind === 'environment' ? ws.environments.some((e) => e.id === id)
      : kind === 'collection' ? ws.collections.some((c) => c.id === id)
      : Boolean(locate(ws.collections, id))
    if (!exists) closeTab(id)
  }
}

// --- Items ------------------------------------------------------------------

export function addItem(parentId: string, item: CollectionItem): void {
  edit((ws) => {
    const collection = ws.collections.find((c) => c.id === parentId)
    const parent = collection ?? locate(ws.collections, parentId)?.item
    if (parent && 'items' in parent) parent.items.push(item)
  })
  openTab(item.type, item.id)
}

/** Copies an object tree with new ids throughout. */
function withNewIds<T>(value: T): T {
  const ids = new Map<string, string>()
  JSON.stringify(value, (key, v) => { if (key === 'id' && typeof v === 'string') ids.set(v, newId()); return v })
  return JSON.parse(JSON.stringify(value), (_key, v) => (typeof v === 'string' ? ids.get(v) ?? v : v)) as T
}

export function duplicateItem(id: string): void {
  const found = locate(get().workspace.collections, id)
  if (!found) return
  const copy = withNewIds(found.item)
  copy.name += ' copy'
  edit((ws) => {
    const { siblings } = locate(ws.collections, id)!
    siblings.splice(siblings.findIndex((i) => i.id === id) + 1, 0, copy)
  })
  openTab(copy.type, copy.id)
}

export function duplicateCollection(collection: Collection): void {
  const copy = { ...withNewIds(collection), name: `${collection.name} copy` }
  edit((ws) => { ws.collections.push(copy) })
  openTab('collection', copy.id)
}

export function duplicateEnvironment(environment: Environment): void {
  const copy = { ...withNewIds(environment), name: `${environment.name} copy` }
  edit((ws) => { ws.environments.push(copy) })
  openTab('environment', copy.id)
}

let copiedNotice: ReturnType<typeof setTimeout> | undefined
export function copyText(text: string, what: string): void {
  window.api.copyText(text)
  // Repeated copies replace the message instead of piling up.
  clearTimeout(copiedNotice)
  set((s) => ({ notices: [...s.notices.filter((n) => n.id !== 'copied'), { id: 'copied', tone: 'info', text: `${what} copied.` }] }))
  copiedNotice = setTimeout(() => dismiss('copied'), 1800)
}

export const startRename = (where: RenamePlace, id: string): void => set({ renaming: { where, id } })

/** Ends an in-place rename. Without a name, nothing changes. */
export function finishRename(id: string, name?: string): void {
  set({ renaming: null })
  const next = name?.trim()
  if (!next) return
  edit((ws) => {
    const target = [...ws.collections, ...ws.flows, ...ws.environments].find((x) => x.id === id) ?? locate(ws.collections, id)?.item
    if (target) target.name = next
  })
}

/** Moves something up or down among its neighbours. */
export function move(kind: TabKind, id: string, by: 1 | -1): void {
  edit((ws) => {
    const list: { id: string }[] | undefined = kind === 'collection' ? ws.collections : kind === 'flow' ? ws.flows
      : kind === 'environment' ? ws.environments : locate(ws.collections, id)?.siblings
    const from = list?.findIndex((x) => x.id === id) ?? -1
    if (!list || from < 0 || !list[from + by]) return
    list.splice(from + by, 0, ...list.splice(from, 1))
  })
}

export function copyItem(id: string, mode: 'copy' | 'cut'): void {
  const item = locate(get().workspace.collections, id)?.item
  if (item) set({ clip: { mode, item } })
}

/** A cut folder cannot be pasted into itself or anything inside it. */
export function canPaste(targetId: string): boolean {
  const { clip, workspace } = get()
  if (!clip) return false
  if (clip.mode === 'copy') return true
  const target = locate(workspace.collections, targetId)
  return Boolean(locate(workspace.collections, clip.item.id)) && targetId !== clip.item.id && !target?.parents.some((p) => p.id === clip.item.id)
}

/** Pastes into a collection or folder, or just after a request. */
export function pasteItem(targetId: string): void {
  const { clip } = get()
  if (!clip || !canPaste(targetId)) return
  const copy = clip.mode === 'copy' ? withNewIds(clip.item) : null
  edit((ws) => {
    let item = copy
    if (!item) {
      const { siblings } = locate(ws.collections, clip.item.id)!
      item = siblings.splice(siblings.findIndex((i) => i.id === clip.item.id), 1)[0]!
    }
    const collection = ws.collections.find((c) => c.id === targetId)
    if (collection) return void collection.items.push(item)
    const target = locate(ws.collections, targetId)!
    if (target.item.type === 'folder') target.item.items.push(item)
    else target.siblings.splice(target.siblings.findIndex((i) => i.id === targetId) + 1, 0, item)
  })
  if (clip.mode === 'cut') set({ clip: null })
}

export function duplicateFlow(flow: Flow): void {
  const copy = { ...withNewIds(flow), name: `${flow.name} copy` }
  edit((ws) => { ws.flows.push(copy) })
  openTab('flow', copy.id)
}

export async function remove(kind: TabKind, id: string, name: string): Promise<void> {
  if (!(await window.api.confirm(`Delete "${name}"? This cannot be undone.`, 'Delete'))) return
  if (kind === 'flow') cancelFlow(id)
  edit((ws) => {
    if (kind === 'collection') ws.collections = ws.collections.filter((c) => c.id !== id)
    else if (kind === 'flow') ws.flows = ws.flows.filter((f) => f.id !== id)
    else if (kind === 'environment') {
      ws.environments = ws.environments.filter((e) => e.id !== id)
      if (ws.activeEnvironmentId === id) ws.activeEnvironmentId = null
    } else {
      const siblings = locate(ws.collections, id)?.siblings
      siblings?.splice(siblings.findIndex((i) => i.id === id), 1)
    }
  })
  pruneTabs()
}

export async function importFiles(): Promise<void> {
  let files: { path: string; text: string }[]
  try { files = await window.api.openJson() } catch (error) { return notify((error as Error).message, 'error') }
  for (const file of files) {
    const name = file.path.split(/[\\/]/).pop()
    try {
      const result = importPostman(file.text)
      if (result.kind === 'collection') {
        edit((ws) => { ws.collections.push(result.collection) })
        set({ section: 'collections', sidebarOpen: true })
        notify([`Imported "${result.collection.name}" with ${result.requests} request(s).`, ...result.warnings].join(' '))
      } else {
        edit((ws) => {
          ws.environments.push(result.environment)
          ws.activeEnvironmentId ??= result.environment.id
        })
        set({ section: 'environments', sidebarOpen: true })
        notify(`Imported environment "${result.environment.name}".`)
      }
    } catch (error) {
      notify(`${name}: ${(error as Error).message}`, 'error')
    }
  }
}

export function loadExample(full = false): void {
  const { collection, flow } = full ? createFullExample() : createExample()
  edit((ws) => { ws.collections.push(collection); ws.flows.push(flow) })
  set({ section: 'flows', sidebarOpen: true })
  openTab('flow', flow.id)
}

// --- Sending ----------------------------------------------------------------

export const activeEnvironment = (ws: Workspace): Record<string, string> =>
  toRecord(ws.environments.find((e) => e.id === ws.activeEnvironmentId)?.variables ?? [])

export const collectionLookup = (ws: Workspace, collection: Collection) =>
  scopedLookup(activeEnvironment(ws), toRecord(collection.variables))

export async function sendRequest(id: string): Promise<void> {
  const ws = get().workspace
  const located = locate(ws.collections, id)
  if (located?.item.type !== 'request' || get().sending[id]) return
  const sendId = newId()
  set((s) => ({ sending: { ...s.sending, [id]: sendId } }))
  let result: HttpResult
  try {
    const { request, missing } = prepareRequest(located.item, effectiveAuth(located), collectionLookup(ws, located.collection))
    result = missing.length
      ? { ok: false, error: `Unknown variable: ${missing.map((m) => `{{${m}}}`).join(', ')}. Add it to the collection or the active environment.` }
      : await window.api.send(request, { id: sendId, jar: 'default', ...ws.settings })
  } catch (error) {
    result = { ok: false, error: (error as Error).message }
  }
  set((s) => {
    const { [id]: _done, ...sending } = s.sending
    return { sending, responses: { ...s.responses, [id]: result } }
  })
}

export function cancelRequest(id: string): void {
  const sendId = get().sending[id]
  if (sendId) window.api.cancel(sendId)
}

const flowControllers = new Map<string, AbortController>()
export const cancelFlow = (id: string): void => flowControllers.get(id)?.abort()

export async function startFlow(id: string): Promise<void> {
  const ws = get().workspace
  const flow = ws.flows.find((f) => f.id === id)
  if (!flow || flowControllers.has(id)) return
  const controller = new AbortController()
  flowControllers.set(id, controller)
  // Each run gets its own cookies, so an earlier login cannot affect the result.
  const jar = newId()
  try {
    await runFlow(flow, {
      collections: ws.collections, environment: activeEnvironment(ws), signal: controller.signal,
      onUpdate: (run) => set((s) => ({ runs: { ...s.runs, [id]: run } })),
      send: async (request) => {
        const sendId = newId()
        const abort = (): void => window.api.cancel(sendId)
        controller.signal.addEventListener('abort', abort, { once: true })
        try { return await window.api.send(request, { id: sendId, jar, ...ws.settings }) }
        finally { controller.signal.removeEventListener('abort', abort) }
      }
    })
  } finally {
    flowControllers.delete(id)
    window.api.clearJar(jar)
  }
}
