// Checks the right-click menus and their shortcuts in the built app. Run `npm run build` first.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron } from 'playwright-core'
import { launchOptions } from './app.mjs'
import { createCarApi } from '../examples/car-api.mjs'

const shots = resolve('test-results')
mkdirSync(shots, { recursive: true })
const userData = mkdtempSync(join(tmpdir(), 'apiflow-menus-'))
const api = createCarApi()
await new Promise((done, fail) => api.once('error', fail).listen(0, '127.0.0.1', done))
const baseUrl = `http://127.0.0.1:${api.address().port}`
const app = await _electron.launch(launchOptions(userData))
const errors = []
const step = (name) => console.log(`- ${name}`)
let page
try {
  page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))

  step('opens and closes a real system menu')
  // Build machines have no real desktop to show a menu on.
  if (process.env.CI) console.log('  skipped: running on a build machine')
  else {
    const shown = await app.evaluate(({ Menu, BrowserWindow }) => new Promise((done) => {
      const menu = Menu.buildFromTemplate([{ label: 'Test', accelerator: 'Alt+Up', registerAccelerator: false }])
      menu.on('menu-will-show', () => setTimeout(() => menu.closePopup(), 50))
      menu.popup({ window: BrowserWindow.getAllWindows()[0], callback: () => done(true) })
      setTimeout(() => done(false), 5000)
    }))
    assert.equal(shown, true)
  }

  // From here on, menus choose the wanted item by themselves and copied text stays in the test.
  await app.evaluate(({ Menu, clipboard }) => {
    globalThis.menus = []
    globalThis.copied = ''
    clipboard.writeText = (text) => { globalThis.copied = text }
    Menu.prototype.popup = function ({ callback } = {}) {
      const all = (menu) => menu.items.flatMap((i) => [i, ...(i.submenu ? all(i.submenu) : [])])
      const items = all(this)
      globalThis.menus.push(items.filter((i) => i.type !== 'separator').map((i) => (i.enabled ? i.label || i.role : `(${i.label || i.role})`)))
      const item = items.find((i) => i.label === globalThis.wanted && i.enabled)
      if (item?.click && !item.role) item.click()
      callback?.()
    }
  })
  /** Right-clicks, chooses an item, and returns the labels that were offered. */
  const choose = async (locator, label, options) => {
    await app.evaluate((_, l) => { globalThis.wanted = l; globalThis.menus = [] }, label)
    await locator.click({ button: 'right', ...options })
    for (let i = 0; i < 40; i++) {
      const [labels] = await app.evaluate(() => globalThis.menus)
      if (labels) { assert.ok(!label || labels.includes(label), `"${label}" not offered in ${labels}`); await page.waitForTimeout(60); return labels }
      await page.waitForTimeout(25)
    }
    throw new Error(`No menu opened for "${label}"`)
  }
  const copied = () => app.evaluate(() => globalThis.copied)
  const tree = (name) => page.locator('.tree-row', { has: page.getByText(name, { exact: true }) })
  const names = () => page.locator('.tree-row .name').allTextContents()
  const rename = async (name, key = 'Enter') => { await page.getByLabel('New name').fill(name); await page.keyboard.press(key) }

  await page.getByRole('button', { name: 'Load the car API example' }).click()
  await page.getByRole('button', { name: 'Collections', exact: true }).click()
  await tree('Car API example').click()
  await page.locator('.kv-row').getByLabel('Value').fill(baseUrl)

  step('sidebar: rename, duplicate, reorder and copy')
  await choose(tree('Login'), 'Rename')
  await rename('Sign in')
  await tree('Sign in').click()
  await page.keyboard.press('F2')
  await rename('Discarded', 'Escape')
  assert.ok((await names()).includes('Sign in'))
  await choose(tree('Sign in'), 'Move down')
  assert.deepEqual(await names(), ['Car API example', 'Create user', 'Sign in', 'List car models', 'Add car model'])
  await choose(tree('Sign in'), 'Duplicate')
  await tree('Sign in copy').waitFor()
  await choose(tree('Sign in'), 'Copy URL')
  assert.equal(await copied(), `${baseUrl}/auth/login`)
  await choose(tree('Sign in'), 'Copy as cURL (bash)')
  assert.match(await copied(), /^curl 'http.*\/auth\/login' \\\n {2}--header 'Content-Type: application\/json' \\\n {2}--data-raw/)

  step('sidebar: cut and paste into a new folder, but never into itself')
  await choose(tree('Car API example'), 'New folder')
  await choose(tree('New folder'), 'Rename')
  await rename('Auth')
  await choose(tree('Sign in copy'), 'Cut')
  await choose(tree('Auth'), 'Paste')
  assert.deepEqual((await names()).slice(-2), ['Auth', 'Sign in copy'])
  await choose(tree('Auth'), 'Cut')
  assert.ok((await choose(tree('Auth'), null)).includes('(Paste)'))
  assert.ok((await choose(tree('Sign in copy'), null)).includes('(Paste)'))
  await tree('Car API example').click()
  await tree('Car API example').press('ControlOrMeta+d')
  await tree('Car API example copy').waitFor()

  step('sidebar: the delete key asks first, then deletes')
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0 }) })
  await tree('Car API example copy').click()
  await page.keyboard.press(process.platform === 'darwin' ? 'Backspace' : 'Delete')
  await tree('Car API example copy').waitFor({ state: 'detached' })

  step('sidebar: environments')
  await page.getByRole('button', { name: 'Environments', exact: true }).click()
  await choose(page.locator('.tree'), 'New environment')
  await choose(tree('New environment'), 'Stop using this environment')
  assert.equal(await page.getByLabel('Active environment').inputValue(), '')
  await choose(tree('New environment'), 'Duplicate')
  await tree('New environment copy').waitFor()

  step('tabs: rename and close')
  await choose(page.locator('.tab', { hasText: 'New environment copy' }), 'Rename')
  await rename('Staging')
  await page.locator('.tab', { hasText: 'Staging' }).waitFor()
  await choose(page.locator('.tab', { hasText: 'Login and add a car' }), 'Close others')
  assert.equal(await page.locator('.tab').count(), 1)

  step('text fields: the usual editing menu')
  assert.equal((await choose(page.getByLabel('Flow name'), null)).length, 6)

  step('canvas: block menu')
  const block = (name) => page.locator('.block', { has: page.getByText(name, { exact: true }) })
  const blocks = page.locator('.block')
  const edges = page.locator('.react-flow__edge')
  await page.getByRole('button', { name: 'Run flow' }).click()
  await page.locator('.run-state.success').waitFor()
  await page.locator('.react-flow__controls-fitview').click()
  await page.waitForTimeout(400)
  await choose(block('List car models'), 'Copy last response')
  assert.equal(JSON.parse(await copied()).total, 2)
  await choose(block('List car models'), 'Rename request')
  await rename('All cars')
  await choose(block('All cars'), 'Duplicate')
  await page.waitForFunction(() => document.querySelectorAll('.block').length === 7)
  await page.keyboard.press('Delete')
  await page.waitForFunction(() => document.querySelectorAll('.block').length === 6)
  const edgeCount = await edges.count()
  await choose(block('Add car model'), 'Disconnect')
  await page.waitForFunction((n) => document.querySelectorAll('.react-flow__edge').length === n, edgeCount - 1)
  assert.ok((await choose(block('Start'), null)).includes('(Delete)'))

  step('canvas: copy several blocks and paste them with their connections')
  await page.locator('.react-flow__pane').click({ position: { x: 20, y: 20 } })
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('ControlOrMeta+c')
  await page.locator('.react-flow__pane').hover({ position: { x: 60, y: 40 } })
  await page.keyboard.press('ControlOrMeta+v')
  await page.waitForFunction(() => document.querySelectorAll('.block').length === 11)
  // Everything but Start was copied, so the connection from Start is not.
  await page.waitForFunction((n) => document.querySelectorAll('.react-flow__edge').length === n, (edgeCount - 1) + (edgeCount - 2))
  await page.keyboard.press('Delete')
  await page.waitForFunction(() => document.querySelectorAll('.block').length === 6)

  step('canvas: pane and connection menus')
  await choose(page.locator('.react-flow__pane'), 'Delay', { position: { x: 300, y: 60 } })
  await page.locator('.block-delay').waitFor()
  assert.equal(await blocks.count(), 7)
  const before = await edges.count()
  const spot = await page.locator('.react-flow__edge-path').first().evaluate((path) => {
    const p = path.getPointAtLength(path.getTotalLength() * 0.3).matrixTransform(path.getScreenCTM())
    return { x: p.x, y: p.y }
  })
  await app.evaluate(() => { globalThis.wanted = 'Delete connection' })
  await page.mouse.click(spot.x, spot.y, { button: 'right' })
  await page.waitForFunction((n) => document.querySelectorAll('.react-flow__edge').length === n, before - 1)

  step('run log and response values')
  await choose(page.locator('.log-row').nth(1), 'Copy sent request as cURL (bash)')
  assert.match(await copied(), /"username": "demo"/)
  await page.locator('.log-row').nth(3).click()
  const leaf = page.locator('.json-leaf', { hasText: 'username' })
  await choose(leaf, 'Copy path')
  assert.equal(await copied(), 'data.user.username')
  await choose(leaf, 'Copy as variable')
  assert.equal(await copied(), '{{$response.body.data.user.username}}')
  await choose(leaf, 'Add a success rule')
  assert.equal(await page.getByLabel('Expected value').inputValue(), 'demo')
  await page.screenshot({ path: join(shots, '7-menus.png') })

  assert.deepEqual(errors, [])
  console.log('All menu checks passed')
} catch (error) {
  console.error(error, errors)
  await page?.screenshot({ path: join(shots, 'failure-menus.png') }).catch(() => {})
  process.exitCode = 1
} finally {
  await app.close().catch(() => {})
  api.closeAllConnections(); api.close()
  rmSync(userData, { recursive: true, force: true })
}
