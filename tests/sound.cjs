// Run on the disposable seven-track catalog with the tagged FLAC from fixtures.py.
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
async function run(browser) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 860 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(10000)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const shot = async (name) => {
    if (!process.env.SOUND_SHOTS) return
    await page.mouse.move(0, 0)
    await page.waitForTimeout(450)
    await page.screenshot({
      path: process.env.SOUND_SHOTS + '/' + name + '.png',
    })
  }
  const seek = (v) =>
    page.locator('.wave input').evaluate((el, v) => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      ).set.call(el, v)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }, v)
  await page.addInitScript(() => {
    window.starts = []
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (at, offset, ...args) {
      window.starts.push({
        at,
        offset,
        end: at + (this.buffer.duration - offset) / this.playbackRate.value,
        rate: this.context.sampleRate,
      })
      return start.call(this, at, offset, ...args)
    }
  })
  let bios = 0,
    portraits = 0
  await page.route('**/api/artist/info', async (route) => {
    bios++
    await route.fulfill({
      json: {
        text: 'Biografía de prueba',
        language: 'es',
        link: 'https://es.wikipedia.org/',
      },
    })
  })
  await page.route(
    '**/portrait?fallback=true&size=384&rev=*',
    async (route) => {
      portraits++
      await new Promise((resolve) => setTimeout(resolve, 220))
      await route.continue()
    },
  )
  await page.goto(process.env.SURKO_URL || 'http://127.0.0.1:4690')
  await page.getByLabel('Usuario', { exact: true }).fill('admin')
  await page
    .getByLabel('Contraseña', { exact: true })
    .fill(process.env.SURKO_TEST_PASSWORD)
  await click('Entrar')
  await click('Biblioteca')
  await click('Artistas')
  const grid = page.locator('.catalog > div:not(.discovery) .tiles.artists')
  const target = grid.locator('button').filter({ hasText: 'Vera Norte' })
  await target.waitFor()
  await grid.evaluate((el) => {
    window.grid = el
  })
  const before = await target.boundingBox()
  await page.waitForFunction(
    () => window.grid.querySelectorAll('.loaded,svg.art').length === 4,
  )
  assert.deepEqual(await target.boundingBox(), before)
  await target.click()
  await button('Radio de artista').waitFor()
  await page.waitForTimeout(550)
  assert.equal(bios, 0)
  assert.ok(portraits > 0)
  const requests = portraits
  await click('Volver')
  await target.waitFor()
  assert.ok(await grid.evaluate((el) => el === window.grid))
  await page.waitForTimeout(450)
  assert.equal(portraits, requests)
  await click('Ajustes de reproducción')
  await click('En línea')
  await page.getByLabel('Fotos y biografías').check()
  await click('Cerrar')
  await target.click()
  await page.locator('.artist-bio summary').click()
  await page.getByText('Biografía de prueba').waitFor()
  assert.equal(bios, 1)
  await click('Ajustes de reproducción')
  await click('En línea')
  await page.getByLabel('Fotos y biografías').uncheck()
  await click('Cerrar')
  await page
    .locator('.discography button')
    .filter({ hasText: 'A contraluz' })
    .click()
  await page.locator('.album-layout .song').first().click()
  await click('Audio')
  await page.getByText(/Reproductor nativo/).waitFor()
  await click('Ajustes de reproducción')
  await click('Sonido')
  await page.getByLabel('ReplayGain').selectOption('track')
  await click('Rock')
  assert.equal(
    await page.getByLabel('60 Hz', { exact: true }).inputValue(),
    '4',
  )
  await shot('ecualizador')
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 780 })
    assert.ok(
      await page
        .locator('.sound-settings')
        .evaluate((d) => d.scrollWidth <= d.clientWidth + 1),
    )
  }
  await shot('ecualizador-movil')
  await click('Cerrar')
  const signal = page.locator('.signal')
  await signal.getByText(/Pista · -5,25 dB/).waitFor()
  await signal.getByText(/kHz · Web Audio/).waitFor()
  await click('Ajustes de reproducción')
  await click('Sonido')
  await page.getByLabel('ReplayGain').selectOption('album')
  await page
    .locator('.equalizer')
    .getByText(/Álbum · 0,35 dB/)
    .waitFor()
  await click('General')
  await page.getByLabel('Reproducción continua').check()
  await click('Cerrar')
  await page.setViewportSize({ width: 1366, height: 860 })
  await signal.getByText(/Continua · Siguiente pista preparada/).waitFor()
  await shot('audio')
  await seek(14.5)
  await page.waitForFunction(() => window.starts.length >= 4)
  const [a, b] = await page.evaluate(() => window.starts.slice(2, 4))
  assert.equal(a.offset, 14.5)
  assert.ok(Math.abs(a.end - b.at) * a.rate < 1)
  await page.locator('.caption h1').filter({ hasText: 'Las horas' }).waitFor()
  await click('Pausar')
  const pos = Number(await page.locator('.wave input').inputValue())
  assert.ok(pos < 3)
  await click('Reproducir')
  await click('Ajustes de reproducción')
  await page.getByLabel('Temporizador').selectOption('-1')
  await click('Cerrar')
  await seek(15.4)
  await button('Reproducir').waitFor()
  assert.equal(await page.locator('.caption h1').innerText(), 'Las horas')
  await page.reload()
  await click('Ajustes de reproducción')
  assert.ok(await page.getByLabel('Reproducción continua').isChecked())
  await click('Sonido')
  assert.equal(await page.getByLabel('ReplayGain').inputValue(), 'album')
  await click('Restablecer ecualizador')
  assert.equal(
    await page.getByLabel('60 Hz', { exact: true }).inputValue(),
    '0',
  )
  await click('Cerrar')
  assert.deepEqual(errors, [])
  console.log(
    'OK — cuadrícula persistente, consulta opcional, ecualizador, ReplayGain, programación continua y temporizador',
    a.end,
    b.at,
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
