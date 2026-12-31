// Requires the disposable seven-song library and its admin account.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')

async function run(browser) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(15000)
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => btn(name).click()
  const shot = async (name) => {
    if (!process.env.FEATURE_SHOTS) return
    await page.mouse.move(1, 1)
    await page.waitForTimeout(450)
    await page.screenshot({
      path: process.env.FEATURE_SHOTS + '/' + name + '.png',
    })
  }
  const select = (name, value) =>
    page.getByRole('combobox', { name, exact: true }).selectOption(value)
  const count = (n) =>
    page.waitForFunction(
      (n) =>
        document.querySelectorAll('.catalog-list[aria-busy=false] .song')
          .length === n,
      n,
    )
  await page.goto('http://127.0.0.1:4690')
  await page.getByLabel('Usuario', { exact: true }).fill('admin')
  await page
    .getByLabel('Contraseña', { exact: true })
    .fill(process.env.SURKO_TEST_PASSWORD)
  await click('Entrar')
  await click('Temas')
  await click('Rojo crimson')
  await click('Cerrar')
  await click('Biblioteca')
  const issues = page.locator('.catalog .scan-issues')
  await issues.locator('summary').click()
  assert.match(await issues.innerText(), /invalid\.mp3/)
  await issues.locator('summary').click()
  await click('Filtros y orden')
  await select('Ordenar por', 'title')
  await select('Género', 'gRock')
  await count(3)
  assert.deepEqual(
    await page.locator('.catalog-list .song b').allTextContents(),
    ['Donde cae el sol', 'Las horas', 'Mar de fondo'],
  )
  await shot('filtros')
  await select('Formato', 'FLAC')
  await count(2)
  for (const width of [900, 761, 390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    assert.equal(await page.evaluate(() => document.body.scrollWidth), width)
    if (width === 390) await shot('filtros-movil')
  }
  await select('Año', '2004')
  await count(1)
  await click('Restablecer')
  await count(7)
  await page.setViewportSize({ width: 1366, height: 900 })
  await click('Reproducir selección')
  await click('Pausar')
  await click('Cola')
  const queue = page.locator('.queue-row strong')
  const original = await queue.allTextContents()
  assert.equal(original.length, 7)
  await click('Mezclar las siguientes')
  const next = await queue.allTextContents()
  assert.equal(original[0], next[0])
  assert.deepEqual(new Set(next), new Set(original))
  await shot('cola-nueva')
  const search = page.getByLabel('Buscar en la cola')
  await search.fill('orbita')
  assert.deepEqual(await queue.allTextContents(), ['Gravedad'])
  await search.press('k')
  assert.ok(await btn('Reproducir').isVisible())
  await click('Ir a la canción actual')
  assert.equal(await queue.count(), 7)
  await page.keyboard.press('l')
  assert.ok(Number(await page.locator('.wave input').inputValue()) >= 10)
  await page.keyboard.press('j')
  await page.keyboard.press('m')
  await btn('Activar sonido').waitFor()
  await page.keyboard.press('m')
  await btn('Silenciar').waitFor()
  await click('Ajustes de reproducción')
  await click('Calidad')
  await select('Calidad fuera de casa', '160')
  await select('Conexión', 'away')
  const checkbox = page.getByLabel('Preparar el siguiente MP3')
  assert.ok(await checkbox.isChecked())
  await checkbox.uncheck()
  await click('Cerrar')
  const requests = []
  page.on('request', (r) => {
    if (r.url().includes('/prepare?')) requests.push(r.url())
  })
  await click('Reproducir')
  await page.waitForFunction(
    () => Number(document.querySelector('.wave input').value) > 2.5,
  )
  assert.equal(requests.length, 0)
  await click('Ajustes de reproducción')
  await click('Calidad')
  const prepared = page.waitForResponse((r) =>
    r.url().endsWith('/prepare?kbps=160'),
  )
  await checkbox.check()
  const response = await prepared
  assert.equal(response.status(), 204)
  await click('Cerrar')
  await click('Siguiente')
  await click('Pausar')
  assert.equal(requests.length, 1)
  assert.equal(
    await page.locator('.queue-row [aria-current] strong').innerText(),
    next[1],
  )
  await click('Perfil')
  await page.getByRole('button', { name: /Rendimiento/ }).click()
  await page.locator('.metrics h3').filter({ hasText: 'Carátulas' }).waitFor()
  await page.getByText('Transferencia de miniaturas').waitFor()
  await shot('rendimiento')
  await click('Cerrar')
  await click('Guardar cola como lista')
  const name = 'Lista ' + Date.now()
  await page.getByLabel('Nombre de la lista').fill(name)
  await click('Guardar lista')
  await page.getByText('Lista guardada · ' + name).waitFor()
  await click('Biblioteca')
  await click('Listas')
  await page.locator('.playlist').filter({ hasText: name }).click()
  await click('Editar lista')
  await page.getByLabel('Nombre de la lista').fill(name + ' nueva')
  await click('Guardar cambios')
  await page.getByRole('heading', { name: name + ' nueva' }).waitFor()
  await count(7)
  assert.deepEqual(
    await page.locator('.catalog-list .song b').allTextContents(),
    next,
  )
  await click('Editar lista')
  await click('Eliminar lista')
  await click('Cancelar')
  await click('Eliminar lista')
  await click('Confirmar eliminación')
  await btn('Crear lista').waitFor()
  await click('Canciones')
  await count(7)
  assert.deepEqual(errors, [])
  console.log(
    'OK — filtros, móvil, cola, atajos, preparación MP3, métricas y edición de listas',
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
