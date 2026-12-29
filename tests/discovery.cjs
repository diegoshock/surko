// Run after setup on the seven-song test catalog.
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
async function run(browser) {
  const p = await browser.newPage({ viewport: { width: 1366, height: 860 } })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('response', (r) => {
    if (r.status() >= 400) errors.push([r.status(), r.url()])
  })
  p.setDefaultTimeout(7000)
  const btn = (name) => p.getByRole('button', { name, exact: true })
  const click = (name) => btn(name).click()
  const shot = async (name) => {
    if (!process.env.DISCOVERY_SHOTS) return
    await p.mouse.move(1, 1)
    await p.waitForTimeout(550)
    await p.screenshot({
      path: process.env.DISCOVERY_SHOTS + '/' + name + '.png',
    })
  }
  const fits = async (width) => {
    await p.setViewportSize({ width, height: 844 })
    assert.equal(await p.evaluate(() => document.body.scrollWidth), width)
    assert.ok(
      await p
        .locator('.detail-buttons')
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    )
  }
  await p.goto(process.env.SURKO_URL || 'http://127.0.0.1:4690')
  await p.getByLabel('Usuario', { exact: true }).fill('admin')
  await p
    .getByLabel('Contraseña', { exact: true })
    .fill(process.env.SURKO_TEST_PASSWORD)
  await click('Entrar')
  await click('Biblioteca')
  await click('Artistas')
  await p
    .locator('.tiles.artists button:enabled')
    .filter({ hasText: 'Vera Norte' })
    .click()
  await btn('Radio de artista').waitFor()
  assert.equal(await p.locator('.discovery h1').innerText(), 'Vera Norte')
  assert.match(await p.locator('.detail-info p').innerText(), /Rock/)
  await p.locator('.peers').waitFor()
  await shot('artista')
  await click('Isla Sur')
  await p.locator('.discovery h1').filter({ hasText: 'Isla Sur' }).waitFor()
  await click('Volver')
  await p
    .locator('.discography button')
    .filter({ hasText: 'A contraluz' })
    .click()
  await p.locator('.album-layout .song').nth(3).waitFor()
  assert.match(await p.locator('.detail-quality').innerText(), /FLAC/)
  assert.match(await p.locator('.detail-info p').innerText(), /2004/)
  const order = await p.locator('.song b').allTextContents()
  assert.deepEqual(order, [
    'Donde cae el sol',
    'Las horas',
    'Río de luz',
    'Desde aquí',
  ])
  for (const width of [970, 761, 320, 390]) await fits(width)
  await shot('album-movil')
  await click('Reproducir')
  await click('Pausar')
  await click('Cola')
  assert.deepEqual(
    await p.locator('.queue-row strong').allTextContents(),
    order,
  )
  await p.locator('.caption p button').first().click()
  await btn('Radio de artista').waitFor()
  await fits(320)
  await fits(390)
  await shot('artista-movil')
  await click('Radio de artista')
  await click('Pausar')
  const tracks = await p.locator('.queue-row strong').allTextContents()
  assert.equal(await p.locator('.queue-row p').first().innerText(), 'Vera Norte')
  assert.ok(tracks.includes('Mar de fondo'))
  assert.equal(new Set(tracks).size, tracks.length)
  await click('Inicio')
  await p.locator('.home .tiles button').first().click()
  await p.locator('.album-layout').waitFor()
  await click('Volver')
  await p.locator('.home').waitFor()
  await click('Biblioteca')
  await click('Canciones')
  await click('Opciones de Mar de fondo')
  await click('Ver artista')
  await btn('Radio de artista').waitFor()
  assert.equal(await p.locator('.discovery h1').innerText(), 'Isla Sur')
  assert.deepEqual(errors, [])
  console.log(
    'OK — artista, discografía, relacionados, álbum completo, radio y navegación móvil',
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
