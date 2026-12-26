import type { ApiRequest, Collection, Extraction, Flow, FlowEdge, FlowNode, FlowNodeData } from './types'
import { withUrl } from './url'
import { emptyBody, kv, newCollection, newFlow, newId, newNodeData, newRequest } from './factory'

export interface Example { collection: Collection; flow: Flow }

const json = (text: string): ApiRequest['body'] => ({ ...emptyBody(), mode: 'raw', text })
const credentials = '{\n  "username": "{{username}}",\n  "password": "{{password}}"\n}'
const node = (data: FlowNodeData, x: number, y: number): FlowNode => ({ id: newId(), position: { x, y }, data })
const edge = (source: FlowNode, sourceHandle: FlowEdge['sourceHandle'], target: FlowNode): FlowEdge =>
  ({ id: newId(), source: source.id, sourceHandle, target: target.id })

/** The car API walkthrough: log in, create the user if that fails, then list and add cars. */
export function createExample(baseUrl = 'http://127.0.0.1:4010'): Example {
  const login = newRequest({ name: 'Login', method: 'POST', url: '{{baseUrl}}/auth/login', auth: { type: 'none' }, body: json(credentials) })
  const createUser = newRequest({ name: 'Create user', method: 'POST', url: '{{baseUrl}}/users', auth: { type: 'none' }, body: json(credentials) })
  const listCars = newRequest({ name: 'List car models', url: '{{baseUrl}}/cars' })
  const addCar = newRequest({ name: 'Add car model', method: 'POST', url: '{{baseUrl}}/cars', body: json('{\n  "brand": "Mazda",\n  "model": "MX-5"\n}') })
  const collection = newCollection({
    name: 'Car API example',
    auth: { type: 'bearer', token: '{{token}}' },
    variables: [kv('baseUrl', baseUrl)],
    items: [login, createUser, listCars, addCar]
  })

  const call = (request: ApiRequest, x: number, y: number): FlowNode => node(newNodeData('request', request.id), x, y)
  const start = node({ kind: 'start' }, 0, 40)
  const loginNode = call(login, 220, 0)
  if (loginNode.data.kind === 'request') {
    loginNode.data.extractions = [{ id: newId(), variable: 'token', source: 'body', path: 'data.token' }]
  }
  const createNode = call(createUser, 220, 240)
  const listNode = call(listCars, 580, 0)
  const addNode = call(addCar, 940, 0)
  const stopNode = node({ kind: 'stop', result: 'failed', message: 'Could not create the user' }, 580, 280)

  const flow = newFlow({
    name: 'Login and add a car',
    inputs: [kv('username', 'demo'), kv('password', 'demo-password')],
    nodes: [start, loginNode, createNode, listNode, addNode, stopNode],
    edges: [
      edge(start, 'next', loginNode), edge(loginNode, 'success', listNode), edge(loginNode, 'failure', createNode),
      edge(createNode, 'success', loginNode), edge(createNode, 'failure', stopNode), edge(listNode, 'success', addNode)
    ]
  })
  return { collection, flow }
}

/**
 * A complete run through the car API that uses every block type. It signs up as a new user each time,
 * so the login failure branch always runs, and it deletes the car it adds.
 */
export function createFullExample(baseUrl = 'http://127.0.0.1:4010'): Example {
  const car = (name: string, method: string, body?: ApiRequest['body']): ApiRequest => {
    const request = withUrl(newRequest({ name, method, ...(body ? { body } : {}) }), '{{baseUrl}}/cars/:id')
    return { ...request, pathVars: [kv('id', '{{carId}}')] }
  }
  const login = newRequest({ name: 'Login', method: 'POST', url: '{{baseUrl}}/auth/login', auth: { type: 'none' }, body: json(credentials) })
  const createUser = newRequest({ name: 'Create user', method: 'POST', url: '{{baseUrl}}/users', auth: { type: 'none' }, body: json(credentials) })
  const listCars = newRequest({ name: 'List car models', url: '{{baseUrl}}/cars' })
  const addCar = newRequest({
    name: 'Add car model', method: 'POST', url: '{{baseUrl}}/cars',
    body: json('{\n  "brand": "{{brand}}",\n  "model": "{{model}}",\n  "price": {{price}}\n}')
  })
  const updatePrice = car('Update price', 'PATCH', json('{\n  "price": {{newPrice}}\n}'))
  const getCar = car('Get car', 'GET')
  const deleteCar = car('Delete car', 'DELETE')
  const confirmGone = car('Confirm car is gone', 'GET')

  const call = (request: ApiRequest, x: number, y: number, successStatus = '2xx', saves: Record<string, string> = {}): FlowNode => node({
    kind: 'request', requestId: request.id, successStatus, checks: [], checkMode: 'all', maxRuns: 3,
    extractions: Object.entries(saves).map(([variable, path]): Extraction => ({ id: newId(), variable, source: 'body', path }))
  }, x, y)
  const stop = (result: 'success' | 'failed', message: string, x: number, y: number): FlowNode => node({ kind: 'stop', result, message }, x, y)

  // Top row, left to right: sign in and add a car.
  const start = node({ kind: 'start' }, 0, 20)
  const prepare = node({ kind: 'set', variables: [kv('username', '{{$randomEmail}}'), kv('model', '{{model}} {{$randomInt}}')] }, 170, 0)
  const loginNode = call(login, 480, 0, '2xx', { token: 'data.token' })
  // Success is more than a 2xx here: the body must hold a token and the reply must be JSON.
  if (loginNode.data.kind === 'request') {
    loginNode.data.checks = [
      { id: newId(), source: 'body', path: 'data.token', operator: 'isNotEmpty', expected: '' },
      { id: newId(), source: 'header', path: 'Content-Type', operator: 'contains', expected: 'application/json' }
    ]
  }
  const listNode = call(listCars, 800, 0, '2xx', { carCount: 'total' })
  const hasRoom = node({ kind: 'condition', left: '{{carCount}}', operator: 'lessThan', right: '50' }, 1120, 0)
  const addNode = call(addCar, 1440, 0, '201', { carId: 'id' })
  // Under it: what happens when a step does not work out.
  const createNode = call(createUser, 480, 210, '201')
  const noUser = stop('failed', 'Could not create the user', 800, 210)
  const full = stop('failed', 'The garage is full: {{carCount}} cars', 1120, 210)
  // Bottom row, left to right: change the car, check it and clean up.
  const wait = node({ kind: 'delay', ms: 800 }, 170, 590)
  const updateNode = call(updatePrice, 480, 590)
  const getNode = call(getCar, 800, 590)
  const priceSaved = node({ kind: 'condition', left: '{{$response.body.price}}', operator: 'equals', right: '{{newPrice}}' }, 1120, 590)
  const deleteNode = call(deleteCar, 1440, 590, '204')
  const goneNode = call(confirmGone, 1760, 590, '404')
  const notSaved = stop('failed', 'The new price was not saved', 1440, 800)
  const done = stop('success', '{{model}} was added, repriced to {{newPrice}} and deleted', 2080, 590)
  const stillThere = stop('failed', 'The car still exists', 2080, 730)

  return {
    collection: newCollection({
      name: 'Car API full example', auth: { type: 'bearer', token: '{{token}}' }, variables: [kv('baseUrl', baseUrl)],
      items: [login, createUser, listCars, addCar, updatePrice, getCar, deleteCar, confirmGone]
    }),
    flow: newFlow({
      name: 'Full car API flow',
      inputs: [kv('password', 'demo-password'), kv('brand', 'Ford'), kv('model', 'Mustang'), kv('price', '30000'), kv('newPrice', '27500')],
      nodes: [
        start, prepare, loginNode, createNode, noUser, listNode, hasRoom, full, addNode,
        wait, updateNode, getNode, priceSaved, notSaved, deleteNode, goneNode, done, stillThere
      ],
      edges: [
        edge(start, 'next', prepare), edge(prepare, 'next', loginNode),
        edge(loginNode, 'success', listNode), edge(loginNode, 'failure', createNode),
        edge(createNode, 'success', loginNode), edge(createNode, 'failure', noUser),
        edge(listNode, 'success', hasRoom), edge(hasRoom, 'true', addNode), edge(hasRoom, 'false', full),
        edge(addNode, 'success', wait), edge(wait, 'next', updateNode), edge(updateNode, 'success', getNode),
        edge(getNode, 'success', priceSaved), edge(priceSaved, 'true', deleteNode), edge(priceSaved, 'false', notSaved),
        edge(deleteNode, 'success', goneNode), edge(goneNode, 'success', done), edge(goneNode, 'failure', stillThere)
      ]
    })
  }
}
