// A small in-memory API for trying out flows. Run it with `npm run demo-api`.
import http from 'node:http'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'

export function createCarApi() {
  const users = new Map()
  const tokens = new Set()
  const cars = [
    { id: 1, brand: 'Toyota', model: 'Corolla', price: 24000 },
    { id: 2, brand: 'Tesla', model: 'Model 3', price: 42000 }
  ]
  let nextId = 3

  return http.createServer(async (req, res) => {
    const reply = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    let text = ''
    for await (const chunk of req) text += chunk
    let body = {}
    try { if (text) body = JSON.parse(text) } catch { return reply(400, { error: 'Invalid JSON' }) }

    const { pathname } = new URL(req.url, 'http://localhost')
    const route = `${req.method} ${pathname}`
    if (route === 'POST /auth/login') {
      if (!body.username || users.get(body.username) !== body.password) return reply(401, { error: 'Invalid credentials' })
      const token = randomUUID()
      tokens.add(token)
      return reply(200, { data: { token, user: { username: body.username } } })
    }
    if (route === 'POST /users') {
      if (!body.username || !body.password) return reply(400, { error: 'username and password are required' })
      if (users.has(body.username)) return reply(409, { error: 'User already exists' })
      users.set(body.username, body.password)
      return reply(201, { username: body.username })
    }
    const carId = /^\/cars\/(\d+)$/.exec(pathname)?.[1]
    if (pathname === '/cars' || carId) {
      if (!tokens.has((req.headers.authorization ?? '').replace(/^Bearer /, ''))) return reply(401, { error: 'Missing or invalid token' })
      if (carId) {
        const index = cars.findIndex((c) => c.id === Number(carId))
        if (index < 0) return reply(404, { error: `No car with id ${carId}` })
        if (req.method === 'GET') return reply(200, cars[index])
        if (req.method === 'PATCH') {
          for (const key of ['brand', 'model', 'price']) if (body[key] !== undefined) cars[index][key] = body[key]
          return reply(200, cars[index])
        }
        if (req.method === 'DELETE') {
          cars.splice(index, 1)
          return res.writeHead(204).end()
        }
        return reply(405, { error: `${req.method} is not supported here` })
      }
      if (req.method === 'GET') return reply(200, { total: cars.length, items: cars })
      if (req.method !== 'POST') return reply(405, { error: `${req.method} is not supported here` })
      if (!body.brand || !body.model) return reply(400, { error: 'brand and model are required' })
      const car = { id: nextId++, brand: body.brand, model: body.model, price: body.price ?? null }
      cars.push(car)
      return reply(201, car)
    }
    reply(404, { error: `No route for ${route}` })
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createCarApi().listen(4010, '127.0.0.1', () => console.log('Car API is running at http://127.0.0.1:4010'))
}
