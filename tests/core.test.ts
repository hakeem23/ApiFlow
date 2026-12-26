import { describe, expect, it } from 'vitest'
import { emptyWorkspace, kv, newRequest } from '../src/shared/factory'
import { toCurl } from '../src/shared/curl'
import { formatPath, getPath, parsePath } from '../src/shared/jsonPath'
import { importPostman } from '../src/shared/postman'
import { prepareRequest } from '../src/shared/prepare'
import { effectiveAuth, locate } from '../src/shared/tree'
import { withParams, withUrl } from '../src/shared/url'
import { createFullExample } from '../src/shared/example'
import { describeVariable, hasValue, setVariable } from '../src/shared/variableInfo'
import { matchesShortcut } from '../src/renderer/src/menu'
import { scopedLookup } from '../src/shared/variables'
import { statusMatches } from '../src/shared/engine'
import type { ApiRequest } from '../src/shared/types'

const prepare = (request: ApiRequest, vars: Record<string, string> = {}) =>
  prepareRequest(request, request.auth, scopedLookup(vars))

describe('json paths', () => {
  it('reads and round-trips paths', () => {
    const value = { data: { 'odd.key': [{ token: 'abc' }] } }
    const path = formatPath(['data', 'odd.key', 0, 'token'])
    expect(path).toBe('data["odd.key"][0].token')
    expect(parsePath(path)).toEqual(['data', 'odd.key', 0, 'token'])
    expect(getPath(value, path)).toBe('abc')
    expect(getPath(value, `$.${path}`)).toBe('abc')
    expect(getPath([5], '[0]')).toBe(5)
    expect(getPath(value, 'data.nope.token')).toBeUndefined()
  })
})

describe('url and params', () => {
  it('keeps the URL and the table in step', () => {
    let r = withUrl(newRequest({ params: [kv('off', '1', false)] }), '{{base}}/cars/:id?a=1&b')
    expect(r.params.map((p) => [p.key, p.value, p.enabled])).toEqual([['a', '1', true], ['b', '', true], ['off', '1', false]])
    expect(r.pathVars.map((p) => p.key)).toEqual(['id'])
    r = withParams(r, r.params.map((p) => ({ ...p, enabled: true })))
    expect(r.url).toBe('{{base}}/cars/:id?a=1&b&off=1')
  })
  it('does not mistake a port for a path variable', () => {
    expect(withUrl(newRequest(), 'http://localhost:4010/x').pathVars).toEqual([])
  })
})

describe('prepareRequest', () => {
  it('resolves nested variables and escapes query and path values', () => {
    let r = withUrl(newRequest(), '{{base}}/cars/:id?q={{q}}')
    r = { ...r, pathVars: [kv('id', '{{id}}')] }
    const { request, missing } = prepare(r, { base: 'http://{{host}}', host: 'h', id: 'a/b', q: 'x & y' })
    expect(request.url).toBe('http://h/cars/a%2Fb?q=x%20%26%20y')
    expect(missing).toEqual([])
  })
  it('reports unknown and self-referencing variables', () => {
    expect(prepare(newRequest({ url: '{{nope}}/{{loop}}' }), { loop: '{{loop}}' }).missing.sort()).toEqual(['loop', 'nope'])
  })
  it('adds auth but lets a typed header win', () => {
    const auth = { type: 'basic', username: 'ü', password: 'p' } as const
    const find = (r: ApiRequest) => prepare(r).request.headers.filter(([k]) => k.toLowerCase() === 'authorization')
    expect(find(newRequest({ url: 'h', auth }))[0]![1]).toBe(`Basic ${Buffer.from('ü:p').toString('base64')}`)
    expect(find(newRequest({ url: 'h', auth, headers: [kv('authorization', 'mine')] }))).toEqual([['authorization', 'mine']])
  })
})

describe('describeVariable', () => {
  const setup = () => {
    const { collection, flow } = createFullExample('http://{{host}}')
    const environment = { id: 'env', name: 'Dev', variables: [kv('host', 'old'), kv('host', 'h'), kv('host', 'off', false)] }
    const ws = { ...emptyWorkspace(), collections: [collection], flows: [flow], environments: [environment], activeEnvironmentId: 'env' }
    return { ws, flow, inFlow: { flowId: flow.id }, inRequest: { collectionId: collection.id, requestId: collection.items[0]!.id } }
  }
  it('finds the value in use, where it is saved, and what it resolves to', () => {
    const { ws, inRequest } = setup()
    expect(describeVariable('baseUrl', inRequest, ws)).toMatchObject({ kind: 'saved', place: { type: 'collection' }, value: 'http://{{host}}', resolved: 'http://h' })
    ws.environments[0]!.variables.push(kv('baseUrl', 'x'))
    expect(describeVariable('baseUrl', inRequest, ws)).toMatchObject({ place: { type: 'environment', name: 'Dev' }, value: 'x' })
  })
  it('explains values that only exist while a flow runs', () => {
    const { ws, inFlow, inRequest, flow } = setup()
    const run = { status: 'success' as const, message: '', steps: [], variables: { token: 'abc', model: 'Mustang 5' } }
    expect(describeVariable('token', inFlow, ws, run)).toMatchObject({ kind: 'missing', setBy: ['Login'], lastRun: 'abc' })
    expect(describeVariable('model', inFlow, ws, run)).toMatchObject({ kind: 'saved', place: { type: 'flow' }, value: 'Mustang', lastRun: 'Mustang 5' })
    expect(describeVariable('username', inRequest, ws)).toMatchObject({ kind: 'missing', flows: [flow.name] })
    expect(hasValue('token', inFlow, ws)).toBe(true)
    expect(hasValue('token', inRequest, ws)).toBe(false)
    expect(describeVariable('$guid', inRequest, ws).kind).toBe('builtin')
    expect(describeVariable('$response.status', inFlow, ws).kind).toBe('response')
  })
  it('changes the row in use, or adds one', () => {
    const { ws, inRequest } = setup()
    const { place } = describeVariable('host', inRequest, ws)
    setVariable(ws, place!, 'host', 'new')
    setVariable(ws, place!, 'extra', '1')
    expect(ws.environments[0]!.variables.map((v) => v.value)).toEqual(['old', 'new', 'off', '1'])
  })
})

describe('matchesShortcut', () => {
  const press = (key: string, extra = {}) => ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...extra })
  it('accepts the Mac delete key, on a Mac only', () => {
    expect(matchesShortcut(press('Backspace'), 'Delete', true)).toBe(true)
    expect(matchesShortcut(press('Delete'), 'Delete', true)).toBe(true)
    expect(matchesShortcut(press('Backspace'), 'Delete', false)).toBe(false)
  })
  it('needs exactly the right modifiers', () => {
    expect(matchesShortcut(press('d', { metaKey: true }), 'CmdOrCtrl+D', true)).toBe(true)
    expect(matchesShortcut(press('d', { ctrlKey: true }), 'CmdOrCtrl+D', false)).toBe(true)
    expect(matchesShortcut(press('d'), 'CmdOrCtrl+D', false)).toBe(false)
    expect(matchesShortcut(press('ArrowUp', { altKey: true }), 'Alt+ArrowUp', false)).toBe(true)
  })
})

describe('toCurl', () => {
  it('quotes values and leaves out defaults', () => {
    const { request } = prepare(newRequest({ url: 'http://h/x', headers: [kv('X-A', "it's")] }))
    expect(toCurl(request)).toBe("curl 'http://h/x' \\\n  --header 'X-A: it'\\''s'")
    expect(toCurl({ method: 'PUT', url: 'http://h', headers: [], body: { kind: 'form', fields: [{ key: 'a', value: '@b', type: 'text' }] } }))
      .toBe("curl 'http://h' \\\n  --request PUT \\\n  --form-string 'a=@b'")
  })
})

describe('statusMatches', () => {
  it('handles exact, wildcard and range patterns', () => {
    expect(statusMatches(204, '')).toBe(true)
    expect(statusMatches(404, '2xx, 404')).toBe(true)
    expect(statusMatches(302, '200-299')).toBe(false)
    expect(statusMatches(250, '200-299')).toBe(true)
  })
})

describe('importPostman', () => {
  const v21 = {
    info: { name: 'Cars', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
    auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{token}}', type: 'string' }] },
    variable: [{ key: 'baseUrl', value: 'http://x' }],
    event: [{ listen: 'test', script: { exec: ['pm.test()'] } }],
    item: [{
      name: 'Nested', item: [
        { name: 'Get', request: { method: 'GET', header: [{ key: 'X-Off', value: '1', disabled: true }], url: { raw: '{{baseUrl}}/cars/:id?a=1', query: [{ key: 'a', value: '1' }, { key: 'b', value: '2', disabled: true }], variable: [{ key: 'id', value: '7' }] } } },
        { name: 'Login', request: { method: 'POST', auth: { type: 'noauth' }, body: { mode: 'raw', raw: '{"a":1}', options: { raw: { language: 'json' } } }, url: { protocol: 'https', host: ['api', 'x', 'com'], port: '8443', path: ['login'] } } },
        { name: 'Upload', request: { method: 'POST', auth: { type: 'oauth2' }, body: { mode: 'formdata', formdata: [{ key: 'f', type: 'file', src: '/tmp/a' }, { key: 't', value: 'v', type: 'text' }] }, url: 'http://x/up' } }
      ]
    }]
  }
  it('imports a v2.1 collection', () => {
    const result = importPostman(JSON.stringify(v21))
    if (result.kind !== 'collection') throw new Error('wrong kind')
    expect(result.requests).toBe(3)
    expect(result.warnings).toHaveLength(2)
    const folder = result.collection.items[0]!
    if (folder.type !== 'folder') throw new Error('wrong type')
    const [get, login, upload] = folder.items as ApiRequest[]
    expect(get!.params.map((p) => [p.key, p.enabled])).toEqual([['a', true], ['b', false]])
    expect(get!.pathVars[0]!.value).toBe('7')
    expect(get!.headers[0]!.enabled).toBe(false)
    expect(effectiveAuth(locate([result.collection], get!.id)!)).toEqual({ type: 'bearer', token: '{{token}}' })
    expect(login!.url).toBe('https://api.x.com:8443/login')
    expect(login!.auth.type).toBe('none')
    expect(login!.body).toMatchObject({ mode: 'raw', language: 'json', text: '{"a":1}' })
    expect(upload!.body.fields.map((f) => [f.type, f.value])).toEqual([['file', '/tmp/a'], ['text', 'v']])
  })
  it('imports v2.0 auth objects and environments', () => {
    const old = importPostman(JSON.stringify({ info: { name: 'o' }, auth: { type: 'basic', basic: { username: 'u', password: 'p' } }, item: [] }))
    expect(old.kind === 'collection' && old.collection.auth).toEqual({ type: 'basic', username: 'u', password: 'p' })
    const env = importPostman(JSON.stringify({ name: 'Dev', values: [{ key: 'a', value: 'b', enabled: false }] }))
    expect(env.kind === 'environment' && env.environment.variables[0]).toMatchObject({ key: 'a', value: 'b', enabled: false })
  })
  it('rejects other files', () => {
    expect(() => importPostman('nope')).toThrow('not valid JSON')
    expect(() => importPostman('{}')).toThrow('not a Postman')
    expect(() => importPostman('null')).toThrow('not a Postman')
  })
})
