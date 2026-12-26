import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, shell, type MenuItemConstructorOptions } from 'electron'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { MenuEntry, PreparedRequest, SendOptions, Workspace } from '../shared/types'
import { cancel, clearJar, send } from './http'
import { loadWorkspace, saveWorkspace } from './storage'

if (process.env.APIFLOW_USER_DATA) app.setPath('userData', process.env.APIFLOW_USER_DATA)

let window: BrowserWindow | null = null
const workspaceFile = (): string => join(app.getPath('userData'), 'workspace.json')

function createWindow(): void {
  window = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600, show: false,
    title: 'ApiFlow', backgroundColor: '#14171c',
    webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: true, contextIsolation: true }
  })
  window.once('ready-to-show', () => window?.show())
  window.on('closed', () => { window = null })
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  // Text fields and selected text get the usual editing menu. Elsewhere the page shows its own.
  window.webContents.on('context-menu', (_event, { isEditable, selectionText, editFlags }) => {
    if (!isEditable && !selectionText.trim()) return
    Menu.buildFromTemplate([
      ...(isEditable ? [
        { role: 'undo' as const, enabled: editFlags.canUndo }, { role: 'redo' as const, enabled: editFlags.canRedo },
        { type: 'separator' as const }, { role: 'cut' as const, enabled: editFlags.canCut }
      ] : []),
      { role: 'copy', enabled: editFlags.canCopy },
      ...(isEditable ? [{ role: 'paste' as const, enabled: editFlags.canPaste }] : []),
      { type: 'separator' }, { role: 'selectAll' }
    ]).popup({ window: window! })
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())

  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) void window.loadURL(devUrl)
  else void window.loadFile(join(__dirname, '../renderer/index.html'))
}

// A Mac shows its delete key as Backspace.
const accelerator = (shortcut: string): string =>
  shortcut.replace('Arrow', '').replace('Delete', process.platform === 'darwin' ? 'Backspace' : 'Delete')

function registerIpc(): void {
  ipcMain.handle('workspace:load', () => loadWorkspace(workspaceFile()))
  ipcMain.handle('workspace:save', (_e, workspace: Workspace) => saveWorkspace(workspaceFile(), workspace))
  // Used while the window closes, when an asynchronous save could be cut off.
  ipcMain.on('workspace:saveSync', (event, workspace: Workspace) => {
    try { saveWorkspace(workspaceFile(), workspace) } finally { event.returnValue = null }
  })
  ipcMain.handle('http:send', (_e, request: PreparedRequest, options: SendOptions) => send(request, options))
  ipcMain.on('http:cancel', (_e, id: string) => cancel(id))
  ipcMain.on('http:clearJar', (_e, jar: string) => clearJar(jar))

  ipcMain.on('clipboard:write', (_e, text: string) => clipboard.writeText(text))
  ipcMain.handle('menu:show', (_e, entries: MenuEntry[]) => new Promise<number | null>((resolve) => {
    const build = (list: MenuEntry[]): MenuItemConstructorOptions[] => list.map((entry) => entry.type === 'separator' ? { type: 'separator' } : {
      label: entry.label, enabled: entry.enabled,
      // The page handles the keys itself; the menu only shows them.
      ...(entry.shortcut ? { accelerator: accelerator(entry.shortcut), registerAccelerator: false } : {}),
      ...(entry.submenu ? { submenu: build(entry.submenu) } : { click: () => resolve(entry.id) })
    })
    // The click can arrive just after the menu reports that it closed.
    Menu.buildFromTemplate(build(entries)).popup({ window: window!, callback: () => setTimeout(() => resolve(null), 200) })
  }))

  ipcMain.handle('dialog:openJson', async () => {
    const result = await dialog.showOpenDialog(window!, {
      title: 'Import from Postman', properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Postman export', extensions: ['json'] }, { name: 'All files', extensions: ['*'] }]
    })
    return Promise.all(result.filePaths.map(async (path) => ({ path, text: await readFile(path, 'utf8') })))
  })
  ipcMain.handle('dialog:pickFile', async () => {
    const result = await dialog.showOpenDialog(window!, { properties: ['openFile'] })
    return result.filePaths[0] ?? null
  })
  ipcMain.handle('dialog:saveFile', async (_e, name: string, base64: string) => {
    const result = await dialog.showSaveDialog(window!, { defaultPath: name })
    if (result.filePath) await writeFile(result.filePath, Buffer.from(base64, 'base64'))
  })
  ipcMain.handle('dialog:confirm', async (_e, message: string, action: string) => {
    const result = await dialog.showMessageBox(window!, {
      type: 'warning', message, buttons: [action, 'Cancel'], defaultId: 1, cancelId: 1
    })
    return result.response === 0
  })
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore()
    window?.focus()
  })
  void app.whenReady().then(() => {
    // macOS needs the menu for copy and paste; elsewhere the default shortcuts still work through it.
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
      { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }
    ]))
    registerIpc()
    createWindow()
    app.on('activate', () => { if (!window) createWindow() })
  })
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
}
