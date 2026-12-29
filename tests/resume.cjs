// Two independent sign-ins against the disposable seven-track library.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')

async function run(browser) {
  const errors = []
  const button = (p, name) => p.getByRole('button', { name, exact: true })
  const click = (p, name) => button(p, name).click()
  async function login() {
    const p = await browser.newPage({ viewport: { width: 1366, height: 860 } })
    p.setDefaultTimeout(8000)
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto(process.env.SURKO_URL || 'http://127.0.0.1:4690')
    await p.getByLabel('Usuario', { exact: true }).fill('admin')
    await p
      .getByLabel('Contraseña', { exact: true })
      .fill(process.env.SURKO_TEST_PASSWORD)
    await click(p, 'Entrar')
    await button(p, 'Biblioteca').waitFor()
    return p
  }
  async function shot(page, name) {
    if (!process.env.RESUME_SHOTS) return
    await page.mouse.move(2, 2)
    await page.waitForTimeout(500)
    await page.screenshot({
      path: process.env.RESUME_SHOTS + '/' + name + '.png',
    })
  }
  const seek = (p, v) =>
    p.locator('.wave input').evaluate((el, v) => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      ).set.call(el, v)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }, v)
  const saved = (p, v) =>
    p.waitForFunction(
      async (v) =>
        (await (await fetch('/api/resume?owner=1')).json())?.position_ms === v,
      v,
      { polling: 100 },
    )
  const queue = (p) => p.locator('.queue-row strong').allTextContents()
  const a = await login()
  await click(a, 'Temas')
  await click(a, 'Rojo crimson')
  await a.locator('.app[data-theme="crimson"]').waitFor()
  await click(a, 'Cerrar')
  await click(a, 'Biblioteca')
  await click(a, 'Opciones de Mar de fondo')
  await click(a, 'Iniciar radio')
  await click(a, 'Pausar')
  await click(a, 'Editar')
  await click(a, 'Bajar Mar de fondo')
  await click(a, 'Quitar Gravedad de la cola')
  await click(a, 'Listo')
  const order = await queue(a)
  assert.equal(order[1], 'Mar de fondo')
  await seek(a, 5.4)
  await saved(a, 5400)

  const b = await login()
  await button(b, 'Retomar escucha').waitFor()
  await shot(b, 'retomar')
  await click(b, 'Retomar escucha')
  const dialog = b.locator('.resume-dialog[open]')
  await dialog.waitFor()
  assert.match(await dialog.innerText(), /Pista 2 de 6/)
  assert.match(await dialog.innerText(), /0:05/)
  await click(b, 'Cerrar')
  assert.equal(await button(b, 'Pausar').count(), 0)
  for (const width of [320, 390]) {
    await b.setViewportSize({ width, height: 844 })
    const fits = (el) => el.scrollWidth <= el.clientWidth + 1
    assert.ok(await b.locator('.resume-card').evaluate(fits))
    await click(b, 'Retomar escucha')
    await dialog.waitFor()
    assert.ok(await dialog.evaluate(fits))
    if (width === 390) await shot(b, 'continuar-movil')
    else await click(b, 'Cerrar')
  }
  await click(b, 'Cargar en pausa')
  await button(b, 'Reproducir').waitFor()
  assert.deepEqual(await queue(b), order)
  assert.equal(Number(await b.locator('.wave input').inputValue()), 5.4)
  await seek(b, 8.2)
  await saved(b, 8200)
  const conflict = a.waitForResponse(
    (r) => r.url().endsWith('/api/resume') && r.request().method() === 'PUT',
  )
  await seek(a, 2)
  assert.equal((await conflict).status(), 409)
  await a.reload()
  await button(a, 'Retomar escucha').waitFor()
  await click(b, 'Reproducir')
  await click(a, 'Retomar escucha')
  await click(a, 'Reproducir aquí')
  await button(a, 'Pausar').waitFor()
  await a.waitForFunction(
    () => Number(document.querySelector('.wave input')?.value) > 8.3,
  )
  assert.deepEqual(await queue(a), order)
  assert.ok(await button(b, 'Pausar').isVisible())
  await click(a, 'Pausar')
  await b.close()
  await a.reload()
  await button(a, 'Retomar escucha').waitFor()
  assert.equal(await button(a, 'Pausar').count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    'OK — dos sesiones, retomar en pausa o con audio, posición, orden y protección contra guardados antiguos',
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
