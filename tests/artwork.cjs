// Use the same local test library and credentials as browser.cjs.
const assert = require('node:assert/strict')
const { chromium } = require('playwright')

async function test(browser) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.setDefaultTimeout(8000)
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const hero = page.locator('.hero')
  const current = hero.locator('.cover-layer:last-child')
  const settled = () =>
    page.waitForFunction(
      () =>
        document.querySelector('.hero .cover-layer:only-child') &&
        !document.querySelector('.hero .cover-layer[data-cover^="art-"]'),
    )
  await page.addInitScript(() => {
    // Hold individual decodes even after a newer request finishes.
    const decode = HTMLImageElement.prototype.decode
    window.pending = []
    HTMLImageElement.prototype.decode = async function () {
      await decode.call(this)
      if (window.hold && this.src.startsWith('blob:'))
        await new Promise((resolve) => window.pending.push(resolve))
    }
    window.effects = []
    document.addEventListener('animationstart', (e) => {
      if (e.target.closest('.hero')) window.effects.push(e.animationName)
    })
  })
  await page.goto(process.env.SURKO_URL || 'http://127.0.0.1:4690')
  await page.getByLabel('Usuario', { exact: true }).fill('admin')
  await page
    .getByLabel('Contraseña', { exact: true })
    .fill(process.env.SURKO_TEST_PASSWORD)
  await btn('Entrar').click()
  await btn('Biblioteca').click()
  const rows = page.locator('.track-row .song')
  await rows.nth(6).waitFor()
  // Each intercepted player request has a real, decodable local image.
  let fail = false
  const ids = []
  await page.route('**/api/tracks/*/cover', async (route) => {
    if (route.request().resourceType() !== 'fetch') return route.continue()
    ids.push('track-' + route.request().url().split('/').at(-2))
    if (fail) return route.fulfill({ status: 204 })
    await route.fulfill({
      path: require.resolve('../docs/icon.png'),
      contentType: 'image/png',
    })
  })
  await rows.first().click()
  await settled()
  const src = await current.locator('img').getAttribute('src')
  assert.ok(src.startsWith('blob:'))
  const footer = page.locator('footer .device')
  async function checkFooter() {
    const artist = await page.locator('.caption p button').first().innerText()
    assert.equal(await footer.innerText(), artist)
    assert.equal(
      await footer.locator('img').getAttribute('src'),
      await current.locator('img').getAttribute('src'),
    )
    assert.equal(
      await footer.getAttribute('aria-label'),
      'Ver artista ' + artist,
    )
    assert.ok(await page.locator('.fidelity').isVisible())
  }
  await checkFooter()
  await page.evaluate(() => {
    window.hold = true
    window.effects = []
  })
  const tap = (name) =>
    btn(name).evaluate((el) => {
      el.click()
      return el.getAnimations().some((effect) => effect.id === 'surko-glint')
    })
  assert.equal(await tap('Siguiente'), true)
  await page.waitForFunction(() => window.pending.length === 1)
  await page.waitForTimeout(720)
  assert.equal(await current.locator('img').getAttribute('src'), src)
  assert.equal(
    await current.evaluate((el) => getComputedStyle(el).opacity),
    '1',
  )
  await btn('Ampliar portada').click()
  assert.equal(await page.locator('.art-dialog img').getAttribute('src'), src)
  await btn('Cerrar portada').click()
  await btn('Siguiente').click()
  await page.waitForFunction(() => window.pending.length === 2)
  await page.evaluate(() => window.pending.pop()())
  await page.waitForFunction(
    () =>
      window.effects.includes('cover-light') &&
      window.effects.includes('cover-arrive'),
  )
  await page.evaluate(() => window.pending.pop()())
  await settled()
  await checkFooter()
  assert.equal(ids.length, 3)
  assert.equal(await current.getAttribute('data-cover'), ids[2])
  assert.notEqual(await current.locator('img').getAttribute('src'), src)
  assert.equal(
    await page.evaluate(
      async (url) =>
        fetch(url).then(
          () => true,
          () => false,
        ),
      src,
    ),
    false,
  )
  fail = true
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => {
    window.hold = false
    window.effects = []
  })
  assert.equal(await tap('Anterior'), false)
  await current.locator('svg').waitFor()
  assert.equal(await hero.locator('.cover-layer').count(), 1)
  assert.deepEqual(await page.evaluate(() => window.effects), [])
  assert.deepEqual(errors, [])
  console.log(
    'OK — portada retenida, saltos rápidos, fundido, ampliación y reducción de movimiento',
  )
}
;(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM,
  })
  try {
    await test(browser)
  } finally {
    await browser.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
