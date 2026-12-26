// Checks the variable boxes in the built app. Run `npm run build` first.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron } from 'playwright-core'
import { launchOptions } from './app.mjs'
import { createCarApi } from '../examples/car-api.mjs'

const shots = resolve('test-results')
mkdirSync(shots, { recursive: true })
const userData = mkdtempSync(join(tmpdir(), 'apiflow-variables-'))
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

  const box = page.locator('.variable-box')
  const url = page.getByLabel('URL', { exact: true })
  const value = page.getByLabel('Variable value')
  const tree = (name) => page.locator('.tree-row', { has: page.getByText(name, { exact: true }) })
  const pointAway = async () => { await page.mouse.move(5, 700); await box.waitFor({ state: 'detached' }) }
  const hoverMark = async (field) => {
    const mark = await field.locator('xpath=..').locator('mark').first().boundingBox()
    await page.mouse.move(mark.x + mark.width / 2, mark.y + mark.height / 2, { steps: 3 })
    await box.waitFor()
  }

  await page.getByRole('button', { name: 'Load the full example flow' }).click()
  await page.getByRole('button', { name: 'Collections', exact: true }).click()
  await tree('Login').click()

  step('the highlight lines up with the text')
  const widths = await url.evaluate((input) => {
    const context = document.createElement('canvas').getContext('2d')
    context.font = getComputedStyle(input).font
    const mark = input.parentElement.querySelector('mark').getBoundingClientRect()
    return { text: context.measureText('{{baseUrl}}').width, mark: mark.width, offset: mark.left - input.getBoundingClientRect().left }
  })
  assert.ok(Math.abs(widths.text - widths.mark) < 1.5 && Math.abs(widths.offset - 9) < 1, JSON.stringify(widths))

  step('hovering shows the value, and editing it there changes the collection')
  await hoverMark(url)
  assert.equal(await value.inputValue(), 'http://127.0.0.1:4010')
  assert.match(await box.textContent(), /Collection: Car API full example/)
  await page.screenshot({ path: join(shots, '8-variable-hover.png') })
  await value.fill(baseUrl)
  await page.mouse.move(5, 700)
  await page.waitForTimeout(500)
  assert.equal(await box.count(), 1, 'stays open while it is being edited')
  await value.press('Enter')
  await box.waitFor({ state: 'detached' })

  step('leaving without editing closes it')
  await hoverMark(url)
  assert.equal(await value.inputValue(), baseUrl)
  await pointAway()

  step('selecting a variable opens it too')
  await url.focus()
  await url.evaluate((el) => el.setSelectionRange(0, 0))
  for (let i = 0; i < 11; i++) await page.keyboard.press('Shift+ArrowRight')
  await box.waitFor()
  await page.keyboard.press('Escape')
  await box.waitFor({ state: 'detached' })
  const mark = await url.locator('xpath=..').locator('mark').boundingBox()
  await page.mouse.dblclick(mark.x + mark.width / 2, mark.y + mark.height / 2)
  await box.waitFor({ timeout: 1000 })
  await page.keyboard.press('Escape')
  await pointAway()

  step('body editor: adds a value that is missing')
  const token = page.locator('.cm-variable', { hasText: 'username' })
  assert.match(await token.getAttribute('class'), /unknown/)
  await token.hover()
  await box.waitFor()
  assert.match(await box.textContent(), /Has a value when run in "Full car API flow"/)
  await page.getByLabel('New variable value').fill('box-user')
  await page.screenshot({ path: join(shots, '9-variable-missing.png') })
  await page.getByRole('button', { name: 'Add variable' }).click()
  assert.equal(await value.inputValue(), 'box-user')
  await value.press('Enter')
  await page.waitForFunction(() => ![...document.querySelectorAll('.cm-variable.unknown')].some((e) => e.textContent.includes('username')))
  await page.locator('.variable-link', { hasText: 'password' }).click()
  await page.getByLabel('New variable value').fill('secret')
  await page.keyboard.press('Enter')
  await value.press('Enter')
  await page.getByRole('button', { name: 'Send' }).click()
  await page.locator('.status', { hasText: '401' }).waitFor()
  await page.locator('.cm-variable', { hasText: 'password' }).dblclick()
  await box.waitFor()
  await page.keyboard.press('Escape')
  await pointAway()

  step('flow: shows inputs, and values set while the flow runs')
  await page.locator('.tab', { hasText: 'Full car API flow' }).click()
  await page.getByRole('button', { name: 'Run flow' }).click()
  await page.locator('.run-state.success').waitFor()
  await page.locator('.log-row').nth(6).click()
  await hoverMark(page.locator('.inspector .var-input input').first())
  assert.match(await box.textContent(), /Set while the flow runs by List car models.*After the last run2/)
  await pointAway()
  await page.locator('.log-row').nth(11).click()
  await hoverMark(page.locator('.inspector .var-input input').nth(1))
  assert.equal(await value.inputValue(), '27500')
  await value.fill('19999')
  await value.press('Enter')
  await page.getByRole('button', { name: 'Run flow' }).click()
  await page.locator('.run-state.success', { hasText: 'repriced to 19999' }).waitFor()

  assert.deepEqual(errors, [])
  console.log('All variable checks passed')
} catch (error) {
  console.error(error, errors)
  await page?.screenshot({ path: join(shots, 'failure-variables.png') }).catch(() => {})
  process.exitCode = 1
} finally {
  await app.close().catch(() => {})
  api.closeAllConnections(); api.close()
  rmSync(userData, { recursive: true, force: true })
}
