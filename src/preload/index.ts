import { contextBridge, ipcRenderer } from 'electron'
import type { HttpResult, MenuEntry, PreparedRequest, SendOptions, Workspace } from '../shared/types'

const api = {
  load: (): Promise<{ workspace: Workspace | null; warning?: string }> => ipcRenderer.invoke('workspace:load'),
  save: (workspace: Workspace): Promise<void> => ipcRenderer.invoke('workspace:save', workspace),
  saveSync: (workspace: Workspace): void => void ipcRenderer.sendSync('workspace:saveSync', workspace),
  send: (request: PreparedRequest, options: SendOptions): Promise<HttpResult> => ipcRenderer.invoke('http:send', request, options),
  cancel: (id: string): void => ipcRenderer.send('http:cancel', id),
  clearJar: (jar: string): void => ipcRenderer.send('http:clearJar', jar),
  copyText: (text: string): void => ipcRenderer.send('clipboard:write', text),
  showMenu: (entries: MenuEntry[]): Promise<number | null> => ipcRenderer.invoke('menu:show', entries),
  openJson: (): Promise<{ path: string; text: string }[]> => ipcRenderer.invoke('dialog:openJson'),
  pickFile: (): Promise<string | null> => ipcRenderer.invoke('dialog:pickFile'),
  saveFile: (name: string, base64: string): Promise<void> => ipcRenderer.invoke('dialog:saveFile', name, base64),
  confirm: (message: string, action: string): Promise<boolean> => ipcRenderer.invoke('dialog:confirm', message, action)
}

export type Api = typeof api
contextBridge.exposeInMainWorld('api', api)
