export type PathSegment = string | number

const SEGMENT = /\[(\d+)\]|\["((?:[^"\\]|\\.)*)"\]|\['((?:[^'\\]|\\.)*)'\]|([^.[\]]+)/g

/** Parses `data.items[0]["odd.key"]`, with an optional leading `$`. */
export function parsePath(path: string): PathSegment[] {
  const text = path.trim().replace(/^\$(?=\.|\[|$)/, '')
  return [...text.matchAll(SEGMENT)].map((m) =>
    m[1] !== undefined ? Number(m[1]) : (m[2] ?? m[3])?.replace(/\\(.)/g, '$1') ?? m[4]!
  )
}

export function formatPath(segments: PathSegment[]): string {
  return segments.reduce<string>((out, s) => {
    if (typeof s === 'number') return `${out}[${s}]`
    if (/^[^.[\]"'\s]+$/.test(s) && !(out === '' && s === '$')) return out ? `${out}.${s}` : s
    return `${out}[${JSON.stringify(s)}]`
  }, '')
}

export function getPath(root: unknown, path: string): unknown {
  let current: unknown = root
  for (const segment of parsePath(path)) {
    if (current === null || typeof current !== 'object') return undefined
    if (!Object.prototype.hasOwnProperty.call(current, segment)) return undefined
    current = (current as Record<PathSegment, unknown>)[segment]
  }
  return current
}

export const toText = (value: unknown): string =>
  typeof value === 'string' ? value : value === undefined ? '' : JSON.stringify(value)
