import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
// @ts-expect-error plain JavaScript example without types
import { createCarApi } from '../examples/car-api.mjs'
import { cancel, send } from '../src/main/http'
import { runCheck, runFlow } from '../src/shared/engine'
import { createExample, createFullExample } from '../src/shared/example'
import { newNodeData } from '../src/shared/factory'
import type { Check, Collection, Flow, HttpResponse, PreparedRequest, SendOptions } from '../src/shared/types'

const servers: http.Server[] = []
afterEach(() => servers.splice(0).forEach((s) => { s.closeAllConnections(); s.close() }))
async function listen(server: http.Server): Promise<string> {
  servers.push(server)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}
const options = (extra: Partial<SendOptions> = {}): SendOptions => ({ id: crypto.randomUUID(), jar: crypto.randomUUID(), verifyTls: true, timeoutMs: 5000, ...extra })
const get = (url: string, extra: Partial<PreparedRequest> = {}): PreparedRequest => ({ method: 'GET', url, headers: [], body: { kind: 'none' }, ...extra })
const run = (flow: Flow, collection: Collection, signal = new AbortController().signal) =>
  runFlow(flow, { collections: [collection], environment: {}, signal, send: (r) => send(r, options()) })
const trail = (r: Awaited<ReturnType<typeof run>>) => r.steps.map((s) => `${s.title}:${s.branch ?? '-'}`)

describe('the car API flow', () => {
  it('creates the user when login fails, logs in again and uses the token', async () => {
    const { collection, flow } = createExample(await listen(createCarApi()))
    const first = await run(flow, collection)
    expect(first.status).toBe('success')
    expect(trail(first)).toEqual(['Start:next', 'Login:failure', 'Create user:success', 'Login:success', 'List car models:success', 'Add car model:success'])
    expect(first.variables.token).toBeTruthy()
    expect(first.steps[4]!.request!.headers).toContainEqual(['Authorization', `Bearer ${first.variables.token}`])
    const second = await run(flow, collection)
    expect(trail(second)).toEqual(['Start:next', 'Login:success', 'List car models:success', 'Add car model:success'])
  })
  it('stops when nothing is connected to the failure branch', async () => {
    const { collection, flow } = createExample(await listen(createCarApi()))
    flow.edges = flow.edges.filter((e) => e.sourceHandle !== 'failure')
    const result = await run(flow, collection)
    expect(result.status).toBe('failed')
    expect(result.message).toBe('Login: 401 Unauthorized')
  })
  it('stops endless loops', async () => {
    const { collection, flow } = createExample(await listen(createCarApi()))
    const login = flow.nodes[1]!
    flow.edges = flow.edges.map((e) => (e.source === login.id && e.sourceHandle === 'failure' ? { ...e, target: login.id } : e))
    const result = await run(flow, collection)
    expect(result.status).toBe('failed')
    expect(result.message).toContain('Stopped a loop')
  })
  it('stops on an unknown variable instead of taking the failure branch', async () => {
    const { collection, flow } = createExample(await listen(createCarApi()))
    flow.inputs = []
    const result = await run(flow, collection)
    expect(result.steps).toHaveLength(2)
    expect(result.message).toContain('{{username}}')
  })
  it('takes the failure branch when a value to save is missing', async () => {
    const { collection, flow } = createExample(await listen(createCarApi()))
    await run(flow, collection)
    const { data } = flow.nodes[1]!
    if (data.kind === 'request') data.extractions[0]!.path = 'data.nope'
    expect(trail(await run(flow, collection)).slice(0, 2)).toEqual(['Start:next', 'Login:failure'])
  })
  it('branches on the last response and can be cancelled', async () => {
    const { collection, flow } = createExample(await listen(createCarApi()))
    const condition = { id: 'c', position: { x: 0, y: 0 }, data: { ...newNodeData('condition'), left: '{{$response.body.error}}', operator: 'contains', right: 'Invalid' } as never }
    const delay = { id: 'd', position: { x: 0, y: 0 }, data: { kind: 'delay' as const, ms: 60000 } }
    flow.nodes.push(condition, delay)
    flow.edges = [
      ...flow.edges.filter((e) => e.source === flow.nodes[0]!.id),
      { id: '1', source: flow.nodes[1]!.id, sourceHandle: 'failure', target: 'c' },
      { id: '2', source: 'c', sourceHandle: 'true', target: 'd' }
    ]
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 300)
    const result = await run(flow, collection, controller.signal)
    expect(result.status).toBe('cancelled')
    expect(trail(result).slice(1)).toEqual(['Login:failure', 'Condition:true', 'Delay:-'])
  })
})

describe('the full example flow', () => {
  it('uses every block and cleans up after itself, run after run', async () => {
    const { collection, flow } = createFullExample(await listen(createCarApi()))
    expect(new Set(flow.nodes.map((n) => n.data.kind)).size).toBe(6)
    for (const _ of [1, 2]) {
      const result = await run(flow, collection)
      expect(result.message).toMatch(/^Mustang \d+ was added, repriced to 27500 and deleted$/)
      expect(result.status).toBe('success')
      expect(result.variables.carCount).toBe('2')
      expect(trail(result)).toEqual([
        'Start:next', 'Set variables:next', 'Login:failure', 'Create user:success', 'Login:success', 'List car models:success',
        'Condition:true', 'Add car model:success', 'Delay:next', 'Update price:success', 'Get car:success', 'Condition:true',
        'Delete car:success', 'Confirm car is gone:success', 'Stop:-'
      ])
    }
  })
})

describe('success rules', () => {
  const response: HttpResponse = {
    status: 200, statusText: 'OK', headers: [['X-Plan', 'pro']], size: 0, timeMs: 120, url: '',
    body: JSON.stringify({ success: false, error: null, items: [1, 2], data: { id: 7 }, none: [] })
  }
  const check = (source: Check['source'], path: string, operator: Check['operator'], expected = ''): boolean =>
    runCheck({ id: '', source, path, operator, expected }, response, (t) => t.replace('{{id}}', '7')).passed

  it('tests the body, headers, status, time and any value', () => {
    expect(check('body', 'success', 'equals', 'false')).toBe(true)
    expect(check('body', 'data.id', 'equals', '{{id}}')).toBe(true)
    expect(check('body', 'items.length', 'greaterThan', '1')).toBe(true)
    expect(check('bodyText', '', 'contains', '"id":7')).toBe(true)
    expect(check('header', 'x-plan', 'matches', '^(pro|team)$')).toBe(true)
    expect(check('status', '', 'lessThan', '300')).toBe(true)
    expect(check('time', '', 'lessThan', '100')).toBe(false)
    expect(check('value', '{{id}}', 'equals', '7')).toBe(true)
  })
  it('tells missing, null and empty values apart', () => {
    expect(check('body', 'error', 'exists')).toBe(true)
    expect(check('body', 'error', 'isEmpty')).toBe(true)
    expect(check('body', 'none', 'isEmpty')).toBe(true)
    expect(check('body', 'nope', 'notExists')).toBe(true)
    expect(check('header', 'nope', 'exists')).toBe(false)
    expect(check('body', 'nope', 'lessThan', '5')).toBe(false)
  })
  it('takes the failure branch on a 2xx that breaks a rule, and honours "any" and an ignored status', async () => {
    const { collection, flow } = createExample(await listen(createCarApi()))
    await run(flow, collection)
    const { data } = flow.nodes[1]!
    if (data.kind !== 'request') throw new Error('wrong kind')
    const rule = (path: string, expected: string): Check => ({ id: path, source: 'body', path, operator: 'equals', expected })
    data.checks = [rule('data.user.username', '{{username}}'), rule('data.user.role', 'admin')]
    const failed = await run(flow, collection)
    expect(failed.steps[1]).toMatchObject({ branch: 'failure', checks: [{ passed: true }, { passed: false }] })
    expect(failed.steps[1]!.message).toBe('200 OK, but a rule failed: Body data.user.role equals "admin", got nothing')
    data.checkMode = 'any'
    expect((await run(flow, collection)).steps[1]!.branch).toBe('success')

    flow.inputs[1]!.value = 'wrong'
    Object.assign(data, { successStatus: 'any', extractions: [], checks: [rule('error', 'Invalid credentials')] })
    expect((await run(flow, collection)).steps[1]).toMatchObject({ branch: 'success', message: '401 Unauthorized' })
    data.checks = [{ ...rule('error', '('), operator: 'matches' }]
    expect((await run(flow, collection)).message).toContain('not a valid regular expression')
  })
})

describe('http client', () => {
  it('keeps cookies, follows redirects and drops credentials across origins', async () => {
    const other = await listen(http.createServer((req, res) => res.end(JSON.stringify(req.headers))))
    const main = await listen(http.createServer((req, res) => {
      if (req.url === '/set') return void res.writeHead(302, { Location: '/echo', 'Set-Cookie': 'sid=1; Path=/' }).end()
      if (req.url === '/away') return void res.writeHead(302, { Location: other }).end()
      res.end(JSON.stringify({ ...req.headers, method: req.method }))
    }))
    const auth: [string, string][] = [['Authorization', 'secret']]
    const kept = await send(get(`${main}/set`, { method: 'POST', headers: auth, body: { kind: 'text', text: 'x' } }), options())
    expect(kept.ok && JSON.parse(kept.response.body)).toMatchObject({ method: 'GET', cookie: 'sid=1', authorization: 'secret' })
    const away = await send(get(`${main}/away`, { headers: auth }), options())
    expect(away.ok && JSON.parse(away.response.body).authorization).toBeUndefined()
  })
  it('decodes gzip and detects binary', async () => {
    const url = await listen(http.createServer((req, res) => {
      if (req.url === '/gz') res.writeHead(200, { 'Content-Encoding': 'gzip' }).end(gzipSync('héllo'))
      else res.end(Buffer.from([0xff, 0xd8, 0, 1]))
    }))
    const gz = await send(get(`${url}/gz`), options())
    expect(gz.ok && gz.response.body).toBe('héllo')
    const bin = await send(get(url), options())
    expect(bin.ok && bin.response.binaryBase64).toBe('/9gAAQ==')
  })
  it('sends multipart forms', async () => {
    const url = await listen(http.createServer(async (req, res) => {
      let text = ''
      for await (const c of req) text += c
      res.end(JSON.stringify({ type: req.headers['content-type'], text }))
    }))
    const result = await send(get(url, { method: 'POST', body: { kind: 'form', fields: [{ key: 'a', value: '1', type: 'text' }, { key: 'f', value: 'package.json', type: 'file' }] } }), options())
    const echo = result.ok ? JSON.parse(result.response.body) : {}
    expect(echo.type).toMatch(/^multipart\/form-data; boundary=/)
    expect(echo.text).toContain('filename="package.json"')
  })
  it('reports refused connections, timeouts and cancellation', async () => {
    const url = await listen(http.createServer(() => {}))
    const timeout = await send(get(url), options({ timeoutMs: 100 }))
    expect(!timeout.ok && timeout.error).toBe('Timed out after 100 ms')
    const pending = send(get(url), options({ id: 'x' }))
    setTimeout(() => cancel('x'), 50)
    expect(await pending).toMatchObject({ ok: false, cancelled: true })
    const refused = await send(get('http://127.0.0.1:1'), options())
    expect(!refused.ok && refused.error).toContain('Connection refused')
  })
})
