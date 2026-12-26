import type { KeyValue } from './types'
import { newId } from './factory'

export type Lookup = (name: string) => string | undefined

const TOKEN = /\{\{\s*([^{}]+?)\s*\}\}/g
const MAX_DEPTH = 10

const dynamic: Record<string, () => string> = {
  $guid: newId,
  $randomUUID: newId,
  $timestamp: () => String(Math.floor(Date.now() / 1000)),
  $isoTimestamp: () => new Date().toISOString(),
  $randomInt: () => String(Math.floor(Math.random() * 1001)),
  $randomEmail: () => `user-${newId().slice(0, 8)}@example.com`
}

export const isDynamic = (name: string): boolean => Object.prototype.hasOwnProperty.call(dynamic, name)

export const toRecord = (rows: KeyValue[]): Record<string, string> =>
  Object.fromEntries(rows.filter((r) => r.enabled && r.key).map((r) => [r.key, r.value]))

/** Looks a name up in each scope in turn, so the first scope wins. */
export const scopedLookup = (...scopes: Record<string, string>[]): Lookup => (name) => {
  for (const scope of scopes) if (Object.prototype.hasOwnProperty.call(scope, name)) return scope[name]
  return dynamic[name]?.()
}

/**
 * Replaces `{{name}}` tokens. Values may themselves contain tokens.
 * Names that cannot be resolved are left in place and added to `missing`.
 */
export function resolveText(text: string, lookup: Lookup, missing: Set<string>, encode?: (v: string) => string): string {
  const expand = (input: string, depth: number): string =>
    input.replace(TOKEN, (token, name: string) => {
      const value = lookup(name)
      if (value === undefined || depth >= MAX_DEPTH) {
        missing.add(name)
        return token
      }
      return expand(value, depth + 1)
    })
  if (!encode) return expand(text, 0)
  return text.replace(TOKEN, (token) => {
    const value = expand(token, 0)
    return value === token ? token : encode(value)
  })
}
