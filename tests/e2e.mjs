// Drives the built app with real mouse and keyboard input. Run `npm run build` first.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron } from 'playwright-core'
import { launchOptions } from './app.mjs'
import { createCarApi } from '../examples/car-api.mjs'

const shots = resolve('test-results')
mkdirSync(shots, { recursive: true })
const userData = mkdtempSync(join(tmpdir(), 'apiflow-e2e-'))
const api = createCarApi()
await new Promise((done, fail) => api.once('error', fail).listen(0, '127.0.0.1', done))
const baseUrl = `http://127.0.0.1:${api.address().port}`
const postmanFile = join(userData, 'import.json')
writeFileSync(postmanFile, readFileSync('examples/car-api.postman_collection.json', 'utf8').replace('http://127.0.0.1:4010', baseUrl))

const errors = []
let app
async function launch() {
  app = await _electron.launch(launchOptions(userData))
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  return page
}
const shot = (page, name) => page.screenshot({ path: join(shots, `${name}.png`) })
const centre = async (locator) => { const b = await locator.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2] }
const drag = async (page, from, to) => {
  await page.mouse.move(...from); await page.mouse.down()
  await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 5 })
  await page.mouse.move(...to, { steps: 5 }); await page.mouse.up()
}
// Points a loaded example at this test's own API, then returns to the flow.
async function useTestApi(page, collection, flow) {
  await page.getByRole('button', { name: 'Collections', exact: true }).click()
  await page.locator('.tree-row', { hasText: collection }).click()
  await page.locator('.kv-row').getByLabel('Value').fill(baseUrl)
  await page.getByRole('button', { name: 'Flows', exact: true }).click()
  await page.locator('.tree-row', { hasText: flow }).click()
}
const step = (name) => console.log(`- ${name}`)

try {
  let page = await launch()
  await page.getByRole('button', { name: 'Load the car API example' }).waitFor()
  await shot(page, '1-welcome')

  step('runs the example flow through the failure branch and back')
  await page.getByRole('button', { name: 'Load the car API example' }).click()
  await useTestApi(page, 'Car API example', 'Login and add a car')
  await page.getByRole('button', { name: 'Run flow' }).click()
  await page.locator('.run-state.success').waitFor()
  const rows = page.locator('.log-title')
  assert.deepEqual(await rows.allTextContents(), ['1. Start', '2. Login', '3. Create user', '4. Login', '5. List car models', '6. Add car model'])
  await shot(page, '2-flow-run')

  step('saves a value by clicking it in a response')
  await page.locator('.log-row').nth(3).click()
  await page.locator('.json-leaf', { hasText: 'username' }).click()
  assert.equal(await page.locator('.extraction').count(), 2)
  assert.equal(await page.locator('.extraction').nth(1).getByLabel('Path').inputValue(), 'data.user.username')
  await shot(page, '3-inspector')

  step('adds success rules by clicking values, and fails a 200 that breaks one')
  await page.getByRole('tab', { name: 'Add a success rule' }).click()
  await page.locator('.json-leaf', { hasText: 'username' }).click()
  const expected = page.getByLabel('Expected value')
  assert.equal(await expected.inputValue(), 'demo')
  await page.getByRole('tab', { name: /^Headers/ }).click()
  await page.locator('.json-leaf', { hasText: 'application/json' }).click()
  assert.equal(await page.getByLabel('Rule applies to').nth(1).inputValue(), 'header')
  await expected.first().fill('someone-else')
  await page.getByRole('button', { name: 'Run flow' }).click()
  await page.locator('.run-state.failed').waitFor()
  await page.locator('.log-row').nth(1).click()
  assert.deepEqual(await page.locator('.check-results li').evaluateAll((els) => els.map((e) => e.className)), ['failed', 'passed'])
  await shot(page, '3b-success-rules')
  for (const _ of [1, 2]) await page.getByRole('button', { name: 'Remove rule' }).first().click()

  step('drags a block onto the canvas')
  const canvas = await page.locator('.canvas').boundingBox()
  await drag(page, await centre(page.locator('.palette-item', { hasText: 'Condition' })), [canvas.x + canvas.width * 0.6, canvas.y + canvas.height - 60])
  await page.locator('.block-condition').waitFor()
  assert.equal(await page.locator('.block').count(), 7)

  step('connects two blocks, and adds one by dropping a connection on empty canvas')
  const edgesBefore = await page.locator('.react-flow__edge').count()
  const add = page.locator('.block', { hasText: 'Add car model' })
  await drag(page, await centre(add.locator('.out-success .react-flow__handle')), await centre(page.locator('.block-condition .react-flow__handle-left')))
  await page.waitForFunction((n) => document.querySelectorAll('.react-flow__edge').length === n, edgesBefore + 1)
  await drag(page, await centre(page.locator('.block-condition .out-true .react-flow__handle')), [canvas.x + canvas.width * 0.35, canvas.y + 30])
  await page.locator('.picker .palette-item', { hasText: 'Stop' }).click()
  await page.waitForFunction((n) => document.querySelectorAll('.react-flow__edge').length === n, edgesBefore + 2)
  await page.getByRole('button', { name: 'Run flow' }).click()
  await page.waitForFunction(() => document.querySelectorAll('.log-row').length === 5 && !document.querySelector('.run-state.running'))
  await shot(page, '4-edited-flow')

  step('imports a Postman collection and sends requests')
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }) }, postmanFile)
  await page.getByRole('button', { name: 'Collections', exact: true }).click()
  await page.getByRole('button', { name: 'Import from Postman' }).click()
  await page.getByText('Imported "Car API (Postman)" with 3 request(s).').waitFor()
  await page.locator('.tree-row', { hasText: 'Create user' }).last().click()
  await page.getByRole('button', { name: 'Send' }).click()
  await page.locator('.status', { hasText: '201 Created' }).waitFor()
  await shot(page, '5-request')
  await page.locator('.tree-row', { hasText: 'Login' }).last().click()
  await page.getByRole('button', { name: 'Send' }).click()
  await page.getByText('Unknown variable: {{username}}, {{password}}').waitFor()

  step('types a URL and keeps the parameter table in step')
  await page.locator('.tree-row', { hasText: 'List car models' }).last().click()
  await page.getByLabel('URL', { exact: true }).fill('{{baseUrl}}/cars?page=2')
  await page.getByRole('tab', { name: 'Params (1)' }).click()
  assert.equal(await page.locator('.kv-row').getByLabel('Value').inputValue(), '2')

  step('keeps everything after a restart')
  // Close straight away, so this also covers saving during shutdown.
  await app.close()
  const savedFile = join(userData, 'workspace.json')
  const saved = JSON.parse(readFileSync(savedFile, 'utf8'))
  assert.equal(saved.flows[0].nodes.length, 8)
  // Make the file look like one from before success rules existed.
  for (const n of saved.flows[0].nodes) { delete n.data.checks; delete n.data.checkMode }
  writeFileSync(savedFile, JSON.stringify(saved))
  page = await launch()
  await page.locator('.tree-row', { hasText: 'List car models' }).last().click()
  assert.equal(await page.getByLabel('URL', { exact: true }).inputValue(), '{{baseUrl}}/cars?page=2')
  await page.getByRole('button', { name: 'Flows', exact: true }).click()
  await page.locator('.tree-row', { hasText: 'Login and add a car' }).click()
  await page.locator('.block-condition').waitFor()
  assert.equal(await page.locator('.react-flow__edge').count(), edgesBefore + 2)

  await page.locator('.block', { hasText: 'Add car model' }).click()
  await page.getByText('Success rules').waitFor()
  await page.getByRole('button', { name: 'Run flow' }).click()
  await page.locator('.run-state.failed, .run-state.success').waitFor()

  step('loads and runs the full example flow')
  await page.getByRole('button', { name: 'Add the full example flow' }).click()
  await useTestApi(page, 'Car API full example', 'Full car API flow')
  await page.getByRole('button', { name: 'Run flow' }).click()
  await page.locator('.run-state.success', { hasText: 'repriced to 27500 and deleted' }).waitFor()
  assert.equal(await page.locator('.log-row').count(), 15)
  await page.getByRole('button', { name: 'Flows', exact: true }).click()
  await page.locator('.react-flow__controls-fitview').click()
  await page.waitForTimeout(500)
  await shot(page, '6-full-flow')

  assert.deepEqual(errors, [])
  console.log('All end-to-end checks passed')
} catch (error) {
  console.error(error, errors)
  await app?.windows()[0]?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {})
  process.exitCode = 1
} finally {
  await app?.close().catch(() => {})
  api.closeAllConnections(); api.close()
  rmSync(userData, { recursive: true, force: true })
}
