import type { ApiRequest, Auth, PreparedBody, PreparedRequest, RawLanguage } from './types'
import { resolveText, type Lookup } from './variables'
import { escapeQueryValue, PATH_VAR, splitUrl } from './url'

const CONTENT_TYPES: Record<RawLanguage, string> = {
  json: 'application/json', text: 'text/plain', xml: 'application/xml',
  html: 'text/html', javascript: 'application/javascript'
}

const base64 = (text: string): string =>
  btoa(Array.from(new TextEncoder().encode(text), (b) => String.fromCharCode(b)).join(''))

export interface Prepared {
  request: PreparedRequest
  missing: string[]
}

/** `auth` is the effective auth: anything inherited must already be looked up. */
export function prepareRequest(source: ApiRequest, auth: Auth, lookup: Lookup): Prepared {
  const missing = new Set<string>()
  const text = (value: string | undefined): string => resolveText(value ?? '', lookup, missing)

  const { base, query } = splitUrl(source.url.trim())
  const pathTemplate = base.replace(PATH_VAR, (segment, name: string) => {
    const value = source.pathVars.find((v) => v.key === name)?.value
    return value ? `/${encodeURIComponent(text(value)).replace(/%7B%7B|%7D%7D/g, decodeURIComponent)}` : segment
  })
  let url = text(pathTemplate)
  if (query) url += (url.includes('?') ? '&' : '?') + resolveText(query, lookup, missing, escapeQueryValue)
  if (url && !/^[a-z][a-z\d+.-]*:\/\//i.test(url)) url = `http://${url}`

  const headers: [string, string][] = source.headers
    .filter((h) => h.enabled && h.key.trim())
    .map((h) => [text(h.key).trim(), text(h.value)])
  const addDefault = (name: string, value: string): void => {
    if (!headers.some(([key]) => key.toLowerCase() === name.toLowerCase())) headers.push([name, value])
  }

  if (auth.type === 'bearer') addDefault('Authorization', `Bearer ${text(auth.token)}`)
  if (auth.type === 'basic') addDefault('Authorization', `Basic ${base64(`${text(auth.username)}:${text(auth.password)}`)}`)
  if (auth.type === 'apikey' && auth.key) {
    if (auth.addTo === 'query') {
      url += `${url.includes('?') ? '&' : '?'}${encodeURIComponent(text(auth.key))}=${encodeURIComponent(text(auth.value))}`
    } else addDefault(text(auth.key), text(auth.value))
  }

  const { body } = source
  const fields = body.fields.filter((f) => f.enabled && f.key)
  let prepared: PreparedBody = { kind: 'none' }
  if (body.mode === 'raw' && body.text) {
    prepared = { kind: 'text', text: text(body.text) }
    addDefault('Content-Type', CONTENT_TYPES[body.language])
  } else if (body.mode === 'urlencoded') {
    prepared = { kind: 'text', text: new URLSearchParams(fields.map((f) => [text(f.key), text(f.value)])).toString() }
    addDefault('Content-Type', 'application/x-www-form-urlencoded')
  } else if (body.mode === 'graphql') {
    const variables = text(body.graphqlVariables).trim()
    let parsed: unknown = {}
    try { parsed = variables ? JSON.parse(variables) : {} } catch { throw new Error('GraphQL variables are not valid JSON') }
    prepared = { kind: 'text', text: JSON.stringify({ query: text(body.text), variables: parsed }) }
    addDefault('Content-Type', 'application/json')
  } else if (body.mode === 'form') {
    prepared = { kind: 'form', fields: fields.map((f) => ({ key: text(f.key), value: text(f.value), type: f.type ?? 'text' })) }
  } else if (body.mode === 'binary' && body.filePath) {
    prepared = { kind: 'file', path: text(body.filePath) }
    addDefault('Content-Type', 'application/octet-stream')
  }

  addDefault('Accept', '*/*')
  addDefault('User-Agent', 'ApiFlow')
  return { request: { method: source.method.toUpperCase(), url, headers, body: prepared }, missing: [...missing] }
}
