// Use the isolated seven-track library from fixtures.py. Leave existing covers alone.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { chromium } = require('playwright')

async function run(browser) {
  const music = path.join(process.env.SURKO_FIXTURE, 'music')
  assert.equal(
    fs.readFileSync(path.join(music, 'invalid.mp3'), 'utf8'),
    'not audio',
  )
  const file = path.join(music, 'Vera Norte/A contraluz/cover.jpg')
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click()
  await page.goto('http://127.0.0.1:4690')
  await page.getByLabel('Usuario', { exact: true }).fill('admin')
  await page
    .getByLabel('Contraseña', { exact: true })
    .fill(process.env.SURKO_TEST_PASSWORD)
  await click('Entrar')
  await click('Biblioteca')
  const row = page
    .locator('.catalog-list .song')
    .filter({ hasText: 'Donde cae el sol' })
  await row.waitFor()
  async function scan() {
    await click('Perfil')
    await page
      .getByRole('button', { name: /Quitar archivos faltantes/ })
      .click()
    const done = page.waitForResponse((r) => r.url().endsWith('/api/scan'))
    await click('Reescanear y quitar faltantes')
    assert.equal((await done).status(), 202)
    await click('Cerrar')
  }
  async function expectSize(locator, width, height) {
    await locator.waitFor()
    await page.waitForFunction(
      ([el, w, h]) => el.naturalWidth === w && el.naturalHeight === h,
      [await locator.elementHandle(), width, height],
    )
  }
  const fixture = (shape) =>
    execFileSync('ffmpeg', [
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=' + shape + ':rate=1',
      '-frames:v',
      '1',
      '-threads',
      '1',
      '-c:v',
      'mjpeg',
      '-f',
      'image2pipe',
      '-',
    ])
  fs.writeFileSync(file, fixture('1200x800'), { flag: 'wx' })
  try {
    await scan()
    await expectSize(row.locator('img.art'), 96, 64)
    await click('Álbumes')
    const tile = page
      .locator('.tiles.albums button')
      .filter({ hasText: 'A contraluz' })
    await expectSize(tile.locator('img.art'), 384, 256)
    await click('Canciones')
    await row.click()
    const original = page.locator('.hero .cover-layer:last-child img')
    await expectSize(original, 1200, 800)
    await click('Pausar')
    fs.writeFileSync(file, fixture('800x1200'))
    // Hold the first progress response on the previous revision. The profile
    // closes during the scan but the player must still receive the next poll.
    const old = await page.evaluate(async () =>
      (await fetch('/api/status')).json(),
    )
    let waiting = false,
      held = false
    page.on('request', (r) => {
      if (r.url().endsWith('/api/scan')) waiting = true
    })
    await page.route('**/api/status', async (route) => {
      if (!waiting || held) return route.continue()
      held = true
      await route.fulfill({ json: { ...old, busy: true } })
    })
    await scan()
    await page.waitForFunction(
      () =>
        document.querySelector('.hero .cover-layer:last-child img')
          ?.naturalWidth === 800,
    )
    assert.ok(held)
    await expectSize(original, 800, 1200)
    await click('Perfil')
    await page.getByRole('button', { name: /Rendimiento/ }).click()
    const panel = page.locator('dialog[open]')
    await panel.getByText('Transferencia ahorrada').waitFor()
    if (process.env.FEATURE_SHOTS) {
      await page.mouse.move(1, 1)
      await page.waitForTimeout(500)
      await page.screenshot({
        path: path.join(process.env.FEATURE_SHOTS, 'rendimiento.png'),
      })
    }
    await page.setViewportSize({ width: 320, height: 680 })
    await panel.getByText('Conversiones fallidas').scrollIntoViewIfNeeded()
    assert.ok(
      await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    )
    assert.deepEqual(errors, [])
    console.log(
      'OK — miniaturas, portada original, renovación con la misma pista y métricas en móvil',
    )
  } finally {
    fs.unlinkSync(file)
  }
}
;(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM,
  })
  try {
    await run(browser)
  } finally {
    await browser.close()
  }
})()
