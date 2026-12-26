import type { ApiRequest, KeyValue } from './types'
import { kv } from './factory'

function splitUrl(url: string): { base: string; query: string | null; hash: string } {
  const hashAt = url.indexOf('#')
  const hash = hashAt < 0 ? '' : url.slice(hashAt)
  const rest = hashAt < 0 ? url : url.slice(0, hashAt)
  const queryAt = rest.indexOf('?')
  return queryAt < 0
    ? { base: rest, query: null, hash }
    : { base: rest.slice(0, queryAt), query: rest.slice(queryAt + 1), hash }
}

const PATH_VAR = /\/:([A-Za-z_][\w-]*)/g

/** Applies an edit of the URL text and brings the parameter tables into line. */
export function withUrl(request: ApiRequest, url: string): ApiRequest {
  const { base, query } = splitUrl(url)
  const pairs = query ? query.split('&') : []
  const enabled = request.params.filter((p) => p.enabled)
  const disabled = request.params.filter((p) => !p.enabled)
  const params = pairs.map((pair, i): KeyValue => {
    const eq = pair.indexOf('=')
    const row = kv(eq < 0 ? pair : pair.slice(0, eq), eq < 0 ? '' : pair.slice(eq + 1))
    return { ...row, id: enabled[i]?.id ?? row.id }
  })
  const names = [...new Set([...base.matchAll(PATH_VAR)].map((m) => m[1]!))]
  const pathVars = names.map((name) => request.pathVars.find((v) => v.key === name) ?? kv(name))
  return { ...request, url, params: [...params, ...disabled], pathVars }
}

/** Applies an edit of the parameter table and rebuilds the URL's query string. */
export function withParams(request: ApiRequest, params: KeyValue[]): ApiRequest {
  const { base, hash } = splitUrl(request.url)
  const query = params
    .filter((p) => p.enabled && (p.key || p.value))
    .map((p) => {
      const key = escapeQuery(p.key)
      return p.value ? `${key}=${escapeQuery(p.value)}` : key
    })
    .join('&')
  return { ...request, params, url: base + (query ? `?${query}` : '') + hash }
}

/** Escapes only what would otherwise change the shape of the query string. */
export const escapeQuery = (value: string): string =>
  value.replace(/[&#]/g, encodeURIComponent)

export const escapeQueryValue = (value: string): string =>
  value.replace(/[&#+\s]/g, encodeURIComponent)

export { splitUrl, PATH_VAR }
