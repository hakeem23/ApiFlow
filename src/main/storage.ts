import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Workspace } from '../shared/types'

export interface LoadResult { workspace: Workspace | null; warning?: string }

export function loadWorkspace(file: string): LoadResult {
  if (!existsSync(file)) return { workspace: null }
  try {
    const workspace = JSON.parse(readFileSync(file, 'utf8')) as Workspace
    if (!Array.isArray(workspace.collections) || !Array.isArray(workspace.flows)) throw new Error('unexpected format')
    return { workspace }
  } catch {
    // Keep the unreadable file so that nothing is lost when a new one is saved.
    const backup = `${file}.unreadable-${Date.now()}`
    renameSync(file, backup)
    return { workspace: null, warning: `Your workspace file could not be read. It was kept as ${backup}` }
  }
}

/** Writes to a temporary file first, so a crash cannot leave half a workspace. */
export function saveWorkspace(file: string, workspace: Workspace): void {
  mkdirSync(dirname(file), { recursive: true })
  const temporary = `${file}.tmp`
  writeFileSync(temporary, JSON.stringify(workspace, null, 2), { mode: 0o600 })
  renameSync(temporary, file)
}
