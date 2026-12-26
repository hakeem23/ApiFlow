import type { ApiRequest, Auth, Collection, CollectionItem, Environment, KeyValue, RawLanguage, RequestBody } from './types'
import { emptyBody, kv, newCollection, newFolder, newId, newRequest } from './factory'
import { withUrl } from './url'

type Json = Record<string, any>

export type ImportResult =
  | { kind: 'collection'; collection: Collection; requests: number; warnings: string[] }
  | { kind: 'environment'; environment: Environment; warnings: string[] }

const str = (value: unknown): string =>
  value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value)
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.filter((v) => v && typeof v === 'object') : [])

const rows = (value: unknown): KeyValue[] =>
  list(value).map((r) => kv(str(r.key ?? r.id), str(r.value), r.disabled !== true && r.enabled !== false))

/** Reads a Postman collection (v2.0 or v2.1) or a Postman environment. */
export function importPostman(text: string): ImportResult {
  let json: Json
  try { json = JSON.parse(text.replace(/^\uFEFF/, '')) } catch { throw new Error('This file is not valid JSON.') }
  // The Postman API wraps exports in { collection } or { environment }.
  json = json?.collection ?? json?.environment ?? json

  if (Array.isArray(json?.values) && !json.item) {
    return {
      kind: 'environment', warnings: [],
      environment: { id: newId(), name: str(json.name) || 'Imported environment', variables: rows(json.values) }
    }
  }
  if (Array.isArray(json?.requests) && !json.item) {
    throw new Error('This is a Postman v1 collection. Export it from Postman again as Collection v2.1.')
  }
  if (!Array.isArray(json?.item)) throw new Error('This file is not a Postman collection or environment.')

  const stats = { requests: 0, scripts: 0, unsupportedAuth: new Set<string>() }
  const countScripts = (node: Json): void => {
    stats.scripts += list(node.event).filter((e) => {
      const exec = e.script?.exec
      return (Array.isArray(exec) ? exec.join('') : str(exec)).trim() !== ''
    }).length
  }

  const convertAuth = (auth: Json | null | undefined, fallback: Auth['type']): Auth => {
    if (!auth) return { type: fallback }
    const raw = auth[auth.type]
    const get = (key: string): string =>
      str(Array.isArray(raw) ? raw.find((r: Json) => r?.key === key)?.value : raw?.[key])
    switch (auth.type) {
      case 'noauth': return { type: 'none' }
      case 'bearer': return { type: 'bearer', token: get('token') }
      case 'basic': return { type: 'basic', username: get('username'), password: get('password') }
      case 'apikey': return { type: 'apikey', key: get('key'), value: get('value'), addTo: get('in') === 'query' ? 'query' : 'header' }
      default:
        stats.unsupportedAuth.add(str(auth.type))
        return { type: 'none' }
    }
  }

  const convertItem = (item: Json): CollectionItem => {
    countScripts(item)
    if (Array.isArray(item.item)) {
      return newFolder({ name: str(item.name) || 'Folder', auth: convertAuth(item.auth, 'inherit'), items: list(item.item).map(convertItem) })
    }
    stats.requests++
    const source: Json = typeof item.request === 'string' ? { url: item.request } : item.request ?? {}
    return convertRequest(str(item.name), source, convertAuth(source.auth, 'inherit'))
  }

  countScripts(json)
  const collection = newCollection({
    name: str(json.info?.name) || 'Imported collection',
    auth: convertAuth(json.auth, 'none'),
    variables: rows(json.variable),
    items: list(json.item).map(convertItem)
  })
  const warnings: string[] = []
  if (stats.scripts) warnings.push(`${stats.scripts} Postman script(s) were skipped. Use flow blocks to save values and branch instead.`)
  if (stats.unsupportedAuth.size) warnings.push(`Unsupported auth was set to "No auth": ${[...stats.unsupportedAuth].join(', ')}.`)
  return { kind: 'collection', collection, requests: stats.requests, warnings }
}

function urlText(url: unknown): string {
  if (!url || typeof url !== 'object') return str(url)
  const u = url as Json
  if (typeof u.raw === 'string' && u.raw) return u.raw
  const host = Array.isArray(u.host) ? u.host.join('.') : str(u.host)
  const path = Array.isArray(u.path) ? u.path.map((p: unknown) => (typeof p === 'object' ? str((p as Json)?.value) : str(p))).join('/') : str(u.path)
  const query = list(u.query).filter((q) => !q.disabled).map((q) => (q.value == null ? str(q.key) : `${str(q.key)}=${str(q.value)}`)).join('&')
  return (u.protocol ? `${str(u.protocol)}://` : '') + host + (u.port ? `:${str(u.port)}` : '') +
    (path ? `/${path.replace(/^\//, '')}` : '') + (query ? `?${query}` : '')
}

function convertRequest(name: string, source: Json, auth: Auth): ApiRequest {
  const urlObject: Json = source.url && typeof source.url === 'object' ? source.url : {}
  const headers = typeof source.header === 'string'
    ? source.header.split(/\r?\n/).filter((l: string) => l.includes(':')).map((l: string) => kv(l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()))
    : rows(source.header)
  const base = newRequest({
    name: name || 'Request',
    method: str(source.method).toUpperCase() || 'GET',
    headers, auth,
    params: rows(urlObject.query).filter((p) => !p.enabled),
    pathVars: rows(urlObject.variable),
    body: convertBody(source.body)
  })
  return withUrl(base, urlText(source.url))
}

function convertBody(source: Json | null | undefined): RequestBody {
  const body = emptyBody()
  if (!source || source.disabled) return body
  switch (source.mode) {
    case 'raw': {
      const text = str(source.raw)
      const declared = source.options?.raw?.language as RawLanguage | undefined
      const known = declared && ['json', 'text', 'xml', 'html', 'javascript'].includes(declared)
      const language = known ? declared : /^\s*[[{]/.test(text) ? 'json' : 'text'
      return { ...body, mode: text ? 'raw' : 'none', text, language }
    }
    case 'urlencoded': return { ...body, mode: 'urlencoded', fields: rows(source.urlencoded) }
    case 'formdata':
      return {
        ...body, mode: 'form',
        fields: list(source.formdata).map((f) => ({
          ...kv(str(f.key), f.type === 'file' ? str(Array.isArray(f.src) ? f.src[0] : f.src) : str(f.value), !f.disabled),
          type: f.type === 'file' ? 'file' : 'text'
        }))
      }
    case 'graphql':
      return { ...body, mode: 'graphql', text: str(source.graphql?.query), graphqlVariables: str(source.graphql?.variables) }
    case 'file': return { ...body, mode: 'binary', filePath: str(source.file?.src) }
    default: return body
  }
}
