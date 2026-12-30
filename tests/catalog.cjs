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
  const total = await page.evaluate(
    async () => (await (await fetch('/api/tracks')).json()).total,
  )
  assert.ok(total > 300)
  assert.equal(all.length, Math.min(3000, total))
  await click('Reproducir selección en aleatorio')
  await click('Pausar')
  const saved = await page.evaluate(async () =>
    (await (await fetch('/api/resume?owner=1&full=true')).json()).items.map(
      (t) => t.id,
    ),
  )
  if (total <= 3000) assert.deepEqual(new Set(saved), new Set(all))
  else assert.ok(saved.some((id) => !all.includes(id)))
  assert.equal(new Set(saved).size, saved.length)
  assert.equal(saved.length, all.length)
  assert.notDeepEqual(saved, all)
  assert.ok(saved.slice(0, 60).some((id) => !all.slice(0, 60).includes(id)))
  console.log(
    'OK — cola aleatoria y reanudación de',
    saved.length,
    'pistas sin desplazamiento previo',
  )
  await click('Cola')
  await page.locator('.queue-row [aria-current]').waitFor()
  assert.ok((await page.locator('.queue-row').count()) <= 120)
  await page.locator('.queue .songs').evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await page.waitForFunction(
    () => !document.querySelector('.queue-row [aria-current]'),
  )
  await click('Ir a la canción actual')
  await page.locator('.queue-row [aria-current]').waitFor()
  await click('Biblioteca')
  await count(60)
  const first = await rows.first().innerText()
  await page.setViewportSize({ width: 390, height: 844 })
  let max = 0
  for (let n = 60; n < total; n += 60) {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    await page.waitForFunction(
      (n) =>
        document
          .querySelector('.more-songs span')
          ?.textContent.startsWith(n + ' de '),
      Math.min(n + 60, total),
      { polling: 30 },
    )
    max = Math.max(max, await rows.count())
  }
  assert.ok(max <= 120)
  console.log('Catálogo', total, 'máximo de filas montadas', max)
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await page.waitForFunction(() => {
    const last = [...document.querySelectorAll('.catalog-list .song')].at(-1)
    return (
      last &&
      last.getBoundingClientRect().bottom > 0 &&
      last.getBoundingClientRect().bottom <= window.innerHeight
    )
  })
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.waitForFunction(
    () =>
      document.querySelector('.catalog-list .song')?.getBoundingClientRect()
        .top < window.innerHeight,
  )
  assert.equal(await rows.first().innerText(), first)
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
