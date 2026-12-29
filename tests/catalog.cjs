// Run against a disposable catalog with the 7 fixtures and extra links to 01.flac.
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
async function run(browser) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 860 } })
  const errors = []
  const requests = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (r.url().includes('/audio')) requests.push(r.url())
  })
  page.setDefaultTimeout(15000)
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click()
  const rows = page.locator('.catalog-list .song')
  const count = (n) =>
    page.waitForFunction(
      (n) => document.querySelectorAll('.catalog-list .song').length === n,
      n,
    )
  const shot = async (name) => {
    if (!process.env.QUALITY_SHOTS) return
    await page.mouse.move(1, 1)
    await page.waitForTimeout(450)
    await page.screenshot({
      path: process.env.QUALITY_SHOTS + '/' + name + '.png',
    })
  }
  await page.goto('http://127.0.0.1:4690')
  await page.getByLabel('Usuario', { exact: true }).fill('admin')
  await page
    .getByLabel('Contraseña', { exact: true })
    .fill(process.env.SURKO_TEST_PASSWORD)
  await click('Entrar')
  await click('Biblioteca')
  await count(60)
  const all = await page.evaluate(async () =>
    (await (await fetch('/api/tracks?playback=ordered')).json()).items.map(
      (t) => t.id,
    ),
  )
  assert.ok(all.length > 300)
  await click('Reproducir selección en aleatorio')
  await click('Pausar')
  const saved = await page.evaluate(async () =>
    (await (await fetch('/api/resume?owner=1&full=true')).json()).items.map(
      (t) => t.id,
    ),
  )
  assert.deepEqual(new Set(saved), new Set(all))
  assert.equal(saved.length, all.length)
  assert.notDeepEqual(saved, all)
  assert.ok(saved.slice(0, 60).some((id) => !all.slice(0, 60).includes(id)))
  console.log(
    'OK — cola aleatoria y reanudación de',
    saved.length,
    'pistas sin desplazamiento previo',
  )
  await click('Biblioteca')
  await count(60)
  const first = await rows.first().elementHandle()
  await page.setViewportSize({ width: 390, height: 844 })
  for (let n = 60; n < all.length; n += 60) {
    await rows.last().scrollIntoViewIfNeeded()
    await count(Math.min(n + 60, all.length))
  }
  assert.ok(await first.evaluate((el) => el.isConnected))
  assert.equal(await page.locator('.more-songs button').count(), 0)
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    390,
  )
  console.log(
    'OK — carga automática hasta el último bloque, sin perder la primera fila',
  )
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.locator('.filters input').fill('orbita')
  await count(1)
  await page.waitForTimeout(400)
  assert.equal(await rows.count(), 1)
  await click('Reproducir selección en aleatorio')
  await click('Pausar')
  await click('Cola')
  assert.deepEqual(await page.locator('.queue-row strong').allTextContents(), [
    'Gravedad',
  ])
  await click('Biblioteca')
  await page.locator('.filters input').fill('donde')
  await count(60)
  await rows.first().click()
  await click('Audio')
  await page.getByText(/Original · HTTP Range/).waitFor()
  await click('Ajustes de reproducción')
  await click('Calidad')
  const mode = page.getByRole('combobox', { name: 'Conexión', exact: true })
  const bitrate = page.getByRole('combobox', {
    name: 'Calidad fuera de casa',
    exact: true,
  })
  await bitrate.selectOption('160')
  assert.match(await page.locator('.delivery').innerText(), /En casa/)
  assert.ok(requests.every((u) => u.endsWith('/audio')))
  const mp3 = page.waitForResponse(
    (r) => r.url().endsWith('/audio?kbps=160') && r.ok(),
  )
  await mode.selectOption('away')
  assert.equal((await mp3).headers()['content-type'], 'audio/mpeg')
  await shot('calidad-movil')
  await page.setViewportSize({ width: 1366, height: 860 })
  await shot('calidad')
  await click('Cerrar')
  await page
    .locator('.signal')
    .getByText(/MP3 · 160 kbps/)
    .waitFor()
  await click('Pausar')
  await page.reload()
  await click('Ajustes de reproducción')
  await click('Calidad')
  assert.equal(await bitrate.inputValue(), '160')
  assert.equal(await mode.inputValue(), 'away')
  assert.deepEqual(errors, [])
  console.log(
    'OK — búsqueda, perfil local, MP3 con límite y preferencias persistentes',
  )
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
