import type { KeyboardEvent, MouseEvent } from 'react'
import type { MenuEntry } from '../../shared/types'

export interface MenuAction {
  label: string
  run?: () => void
  /** Electron accelerator, such as `F2` or `CmdOrCtrl+D`. */
  shortcut?: string
  disabled?: boolean
  submenu?: MenuItem[]
}
export type MenuItem = MenuAction | '-'

/** Shows the system's own context menu and runs the item that was chosen. */
export async function showMenu(event: MouseEvent | globalThis.MouseEvent, items: MenuItem[]): Promise<void> {
  event.preventDefault()
  event.stopPropagation()
  const actions: MenuAction[] = []
  const toEntries = (list: MenuItem[]): MenuEntry[] => list.map((item) => {
    if (item === '-') return { type: 'separator' }
    const id = actions.push(item) - 1
    return {
      type: 'item', id, label: item.label, enabled: !item.disabled,
      ...(item.shortcut ? { shortcut: item.shortcut } : {}), ...(item.submenu ? { submenu: toEntries(item.submenu) } : {})
    }
  })
  const chosen = await window.api.showMenu(toEntries(items))
  if (chosen !== null) actions[chosen]?.run?.()
}

type Keys = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>

const isMac = (): boolean => /mac/i.test(navigator.platform)

/** Whether a key press is the given shortcut. The delete key on a Mac keyboard reports itself as Backspace. */
export function matchesShortcut(event: Keys, shortcut: string, mac: boolean): boolean {
  const keys = shortcut.split('+')
  const wanted = keys.at(-1)!
  const pressed = mac && wanted === 'Delete' && event.key === 'Backspace' ? 'Delete' : event.key
  return pressed.toLowerCase() === wanted.toLowerCase() && !event.shiftKey &&
    keys.includes('CmdOrCtrl') === (event.ctrlKey || event.metaKey) && keys.includes('Alt') === event.altKey
}

/** Runs the menu item whose shortcut was pressed. Returns whether there was one. */
export function runShortcut(event: Keys & Pick<KeyboardEvent, 'preventDefault'>, items: MenuItem[]): boolean {
  const item = items.find((i): i is MenuAction => i !== '-' && !i.disabled && Boolean(i.shortcut) && matchesShortcut(event, i.shortcut!, isMac()))
  if (!item) return false
  event.preventDefault()
  item.run?.()
  return true
}
