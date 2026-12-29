// Use the disposable seven-track library shared with browser.cjs.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')

async function run(browser) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 860 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => btn(name).click()
  const screenshot = async (name) => {
    if (!process.env.QUEUE_SHOTS) return
    await page.mouse.move(2, 2)
    await page.waitForTimeout(500)
    await page.screenshot({
      path: process.env.QUEUE_SHOTS + '/' + name + '.png',
    })
  }
  const queue = page.locator('.queue-row strong')
  const output = () => queue.allTextContents()
  page.setDefaultTimeout(8000)
  await page.goto(process.env.SURKO_URL || 'http://127.0.0.1:4690')
  await page.getByLabel('Usuario', { exact: true }).fill('admin')
  await page
    .getByLabel('Contraseña', { exact: true })
    .fill(process.env.SURKO_TEST_PASSWORD)
  await click('Entrar')
  await click('Temas')
  await click('Rojo crimson')
  await page.locator('.app[data-theme="crimson"]').waitFor()
  await click('Cerrar')
  await btn('Reproducir tu mix diario').waitFor()
  await screenshot('diario')
  const daily = await page.evaluate(async () =>
    (await (await fetch('/api/tracks?smart=daily')).json()).items.map(
      (t) => t.title,
    ),
  )
  await click('Reproducir tu mix diario')
  await click('Pausar')
  assert.deepEqual(await output(), daily)
  await click('Biblioteca')
  await click('Opciones de Mar de fondo')
  await screenshot('opciones')
  await click('Iniciar radio')
  await page.getByText('Radio de Mar de fondo', { exact: true }).waitFor()
  await click('Pausar')
  assert.equal((await output())[0], 'Mar de fondo')
  assert.deepEqual((await output()).slice(1, 3).sort(), [
    'Donde cae el sol',
    'Las horas',
  ])
  assert.equal(new Set(await output()).size, 7)
  await screenshot('cola')
  assert.match(await page.locator('.fidelity').innerText(), /FLAC/)
  await page.locator('.fidelity').click()
  await page.locator('.signal').waitFor()
  await click('Cola')
  const slider = page.locator('.wave input')
  const seek = async (value) =>
    slider.evaluate((input, seconds) => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      ).set.call(input, seconds)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }, value)
  await seek(4)
  await click('Editar')
  await click('Bajar Mar de fondo')
  assert.equal((await output())[1], 'Mar de fondo')
  assert.equal(await btn('Quitar Mar de fondo de la cola').isDisabled(), true)
  await click('Subir Mar de fondo')
  await click('Quitar Gravedad de la cola')
  assert.equal((await output()).length, 6)
  assert.equal(Number(await slider.inputValue()), 4)
  for (const width of [970, 761, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    assert.ok(
      await page
        .locator('.queue .songs')
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    )
    assert.equal(await page.evaluate(() => document.body.scrollWidth), width)
    assert.ok(
      await btn('Listo').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    )
    if (width === 390) await screenshot('editar-cola')
  }
  await click('Listo')
  await click('Biblioteca')
  await click('Opciones de Gravedad')
  await click('Reproducir después')
  await click('Ver cola')
  assert.equal((await output())[1], 'Gravedad')
  assert.equal(Number(await slider.inputValue()), 4)
  await click('Biblioteca')
  await click('Opciones de Raíces')
  await click('Mover al final')
  await click('Ahora suena')
  assert.equal((await output()).at(-1), 'Raíces')
  assert.equal(new Set(await output()).size, 7)
  const order = await output()
  const name = 'Cola ' + Date.now()
  await click('Guardar cola como lista')
  await page.getByLabel('Nombre de la lista').fill(name)
  await click('Guardar lista')
  await page.getByText('Lista guardada · ' + name).waitFor()
  await click('Más opciones')
  await click('Iniciar radio')
  await page.waitForFunction(() => !document.querySelector('.popup'))
  await click('Pausar')
  assert.ok(Number(await slider.inputValue()) >= 4)
  await click('Biblioteca')
  await click('Listas')
  await page.locator('.playlist').filter({ hasText: name }).click()
  await page.locator('.track-row .song b').nth(6).waitFor()
  assert.deepEqual(
    await page.locator('.track-row .song b').allTextContents(),
    order,
  )
  await page.reload()
  await click('Biblioteca')
  await click('Opciones de Gravedad')
  await click('Añadir a la cola')
  await click('Ahora suena')
  await click('Cola')
  assert.deepEqual(await output(), ['Gravedad'])
  assert.ok(await btn('Reproducir').isVisible())
  assert.deepEqual(errors, [])
  console.log(
    'OK — mix, radio, ficha de audio, cola sin reiniciar, orden guardado y diseño móvil',
  )
}
;(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM })
  try {
    await run(b)
  } finally {
    await b.close()
  }
})()
