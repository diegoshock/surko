const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { chromium } = require('playwright')

async function test(browser) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => {
    errors.push(e)
    console.error(e)
  })
  page.setDefaultTimeout(5000)
  await page.setContent(readFileSync('dist/index.html', 'utf8'))
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click()
  const title = () => page.locator('h1').textContent()
  const seek = async (seconds) =>
    page.locator('.wave input').evaluate((slider, seconds) => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      ).set.call(slider, seconds)
      slider.dispatchEvent(new Event('input', { bubbles: true }))
    }, seconds)
  for (const [width, height] of [
    [1440, 900],
    [1280, 720],
    [390, 844],
    [360, 680],
    [320, 568],
  ]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => document.fonts.ready)
    const size = await page.evaluate(() => [
      document.body.scrollWidth,
      document.body.scrollHeight,
    ])
    assert.deepEqual(size, [width, height])
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  assert.equal(await title(), 'Donde cae el sol')
  await click('Siguiente')
  await page.getByLabel('Pausar').waitFor()
  assert.equal(await title(), 'Mar de fondo')
  await click('Anterior')
  await page.waitForFunction(
    () => +document.querySelector('.wave input').value > 0.3,
  )
  await click('Pausar')
  await seek(38)
  await page.locator('.scroll .lit').click()
  assert.ok(
    Math.abs(Number(await page.locator('.wave input').inputValue()) - 36) < 0.2,
  )
  await click('Añadir a favoritos')
  await click('Biblioteca')
  await click('Solo favoritos')
  assert.equal(await page.locator('.songs button').count(), 1)
  await click('Ahora suena')
  await seek(94)
  await click('Reproducir')
  await page.waitForFunction(
    () => document.querySelector('h1').textContent === 'Mar de fondo',
  )
  assert.ok(Number(await page.locator('.wave input').inputValue()) >= 0.9)
  await click('Ajustes de reproducción')
  await page.locator('select').selectOption('-1')
  await click('Cerrar')
  await seek(95)
  await page.getByRole('button', { name: 'Reproducir', exact: true }).waitFor()
  assert.equal(await title(), 'Mar de fondo')

  await page
    .locator('[type=file]')
    .setInputFiles({ name: 'prueba.wav', mimeType: 'audio/wav', buffer: wav() })
  await page.getByText('Salida del navegador').waitFor()
  assert.equal(await title(), 'prueba')
  await click('Pausar')
  await click('Cola')
  assert.equal(await page.locator('.songs button').count(), 5)
  assert.deepEqual(errors, [])
  console.log(
    'OK — diseño, reproducción, letra, favoritos, fundido, temporizador y audio local',
  )
}
function wav() {
  const b = Buffer.alloc(44 + 32000)
  b.write('RIFF')
  b.writeUInt32LE(b.length - 8, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(8000, 24)
  b.writeUInt32LE(16000, 28)
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(b.length - 44, 40)
  return b
}
chromium
  .launch({ executablePath: process.env.CHROMIUM })
  .then(async (browser) => {
    try {
      await test(browser)
    } finally {
      await browser.close()
    }
  })
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
