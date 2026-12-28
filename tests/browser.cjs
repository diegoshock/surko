const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const url = process.env.SURKO_URL || 'http://127.0.0.1:4690'
const key = process.env.SURKO_TEST_PASSWORD
// Verify the rendered background independently of the text and entrance fade.
async function checkPanel(panel) {
  const [alpha, blur] = await panel.evaluate((el) => {
    const style = getComputedStyle(el)
    const ctx = document.createElement('canvas').getContext('2d')
    ctx.fillStyle = style.backgroundColor
    ctx.fillRect(0, 0, 1, 1)
    return [ctx.getImageData(0, 0, 1, 1).data[3], style.backdropFilter]
  })
  assert.ok(alpha > 0 && alpha < 128, 'El panel debe dejar pasar el fondo')
  assert.match(blur, /blur\(/)
  return alpha
}

async function checkBrand(page) {
  const gif = await page.request.get(url + '/favicon.gif')
  assert.equal(gif.headers()['content-type'], 'image/gif')
  assert.ok((await gif.body()).includes('NETSCAPE2.0'))
  const ico = await page.request.get(url + '/favicon.ico')
  assert.equal(ico.headers()['content-type'], 'image/x-icon')
  const icon = page.locator('#surko-icon')
  const bars = page.locator('.brand .mark-bars rect')
  assert.equal(await bars.count(), 4)
  const first = await icon.getAttribute('href')
  assert.ok(first.startsWith('data:image/png;'))
  await page.waitForFunction(
    (initial) => document.querySelector('#surko-icon').href !== initial,
    first,
  )
  await page.waitForFunction(
    (height) =>
      document.querySelector('.brand .mark-bars rect').getBoundingClientRect()
        .height !== height,
    (await bars.first().boundingBox()).height,
  )
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.waitForFunction(
    () =>
      !document
        .querySelector('.brand .mark-bars')
        .getAnimations({ subtree: true }).length,
  )
  const still = await icon.getAttribute('href')
  assert.equal(
    still,
    await page.locator('#surko-static').evaluate((link) => link.href),
  )
  assert.ok(
    still.includes('favicon.ico?v=' + require('../package.json').version),
  )
  await page.waitForTimeout(250)
  assert.ok((await icon.getAttribute('href')) === still)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.waitForFunction(
    (initial) => document.querySelector('#surko-icon').href !== initial,
    still,
  )
  console.log('OK — iconos GIF e ICO, ondas animadas y reducción de movimiento')
}

async function run(browser) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 860 } })
  const errors = []
  page.on('pageerror', (e) => {
    console.error(e)
    errors.push(e.message)
  })
  page.setDefaultTimeout(7000)
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const screenshot = async (name) => {
    if (process.env.SCREEN_DIR) {
      await page.waitForTimeout(350)
      await page.screenshot({
        path: process.env.SCREEN_DIR + '/' + name + '.png',
        fullPage: true,
      })
    }
  }
  await page.goto(url)
  await btn('Entrar').waitFor()
  await checkBrand(page)
  await screenshot('acceso')
  await page.getByLabel('Usuario', { exact: true }).fill('admin')
  await page.getByLabel('Contraseña', { exact: true }).fill(key)
  await btn('Entrar').click()
  await page.evaluate(() => {
    window.openings = []
    document.addEventListener('animationstart', (event) => {
      if (event.target.matches('dialog') && !event.pseudoElement)
        window.openings.push(event.target.getAttribute('aria-label'))
    })
  })
  await btn('Perfil').click()
  await page.waitForFunction(() => window.openings.includes('Perfil'))
  await checkPanel(page.locator('dialog[open]'))
  await page.waitForFunction(
    () =>
      document
        .querySelector('.brand .mark-bars')
        ?.getAnimations({ subtree: true }).length === 4,
  )
  assert.deepEqual(
    (await page.locator('nav button').allInnerTexts()).map((t) => t.trim()),
    ['Inicio', 'Biblioteca', 'Tu experiencia musical'],
  )
  assert.equal(await page.locator('input[type=file]').count(), 0)
  await page.getByRole('button', { name: /Quitar archivos faltantes/ }).click()
  await page.setViewportSize({ width: 320, height: 680 })
  const panel = page.locator('dialog[open]')
  assert.ok(await panel.evaluate((d) => d.scrollWidth <= d.clientWidth + 1))
  const scan = page.waitForResponse((r) => r.url().endsWith('/api/scan'))
  await btn('Reescanear y quitar faltantes').click()
  assert.equal((await scan).status(), 202)
  await panel
    .getByText('No se encontraron nuevos archivos faltantes.')
    .waitFor()
  // Open another panel before the outgoing profile has finished fading.
  await panel.evaluate((el) => {
    el.close()
    document
      .querySelector('button[aria-label="Ajustes de reproducción"]')
      .click()
  })
  assert.equal(await page.locator('dialog:visible').count(), 1)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await btn('Cerrar').click()
  await btn('Ajustes de reproducción').click()
  await checkPanel(panel)
  assert.equal(
    await panel.evaluate((el) => getComputedStyle(el).animationName),
    'none',
  )
  await btn('Cerrar').click()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setViewportSize({ width: 1366, height: 860 })
  await page.getByRole('heading', { name: 'Las más reproducidas' }).waitFor()
  await page
    .getByRole('heading', { name: 'Reproducidas recientemente' })
    .waitFor()
  await page.getByRole('heading', { name: 'Recién añadidos' }).waitFor()
  const searchBox = page.getByRole('searchbox', { name: 'Buscar' })
  const quick = page.locator('header input[type=search]')
  const checkGlass = async () => {
    const typography = (element) => {
      const style = getComputedStyle(element)
      return [style.fontWeight, style.fontSize, style.color]
    }
    assert.deepEqual(
      await quick.evaluate(typography),
      await btn('Biblioteca').evaluate(typography),
    )
    // Compare both surfaces in the same frame while the theme interpolates.
    const surfaces = await page
      .locator('.quick-search, nav')
      .evaluateAll((elements) =>
        elements.map((element) => {
          const style = getComputedStyle(element)
          return [
            style.backgroundImage,
            style.backgroundColor,
            style.backdropFilter,
            style.border,
            style.borderRadius,
            style.boxShadow,
            style.height,
          ]
        }),
      )
    assert.equal(surfaces.length, 2)
    assert.deepEqual(...surfaces)
  }
  await checkGlass()
  const results = page.locator('.track-row .song')
  for (const width of [1366, 971, 841, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    assert.equal(await searchBox.count(), 1)
    const brand = await page.locator('header .brand').boundingBox()
    const box = await page.locator('.quick-search').boundingBox()
    assert.ok(box.x > brand.x + brand.width)
    assert.ok(
      box.x + box.width <=
        (await page.locator(width > 760 ? 'nav' : '.prefs').boundingBox()).x,
    )
    await quick.click()
    await quick.pressSequentially('rio de luz')
    await page.waitForFunction(
      () =>
        document.querySelectorAll('.track-row .song').length === 1 &&
        document.querySelector('.catalog-list[aria-busy=false]'),
    )
    assert.match(await results.first().textContent(), /Río de luz/)
    assert.ok(await quick.evaluate((el) => el === document.activeElement))
    assert.equal(await searchBox.count(), 1)
    await btn('Biblioteca').click()
    assert.equal(await quick.count(), 0)
    assert.equal(await searchBox.inputValue(), 'rio de luz')
    await searchBox.fill('')
    await results.nth(6).waitFor()
    await btn('Inicio').click()
  }
  await page.setViewportSize({ width: 1366, height: 800 })
  await btn('Biblioteca').click()
  await btn('Listas').click()
  await btn('Inicio').click()
  await quick.click()
  await quick.press('Enter')
  await page.waitForFunction(
    () =>
      document.activeElement ===
      document.querySelector('header input[type=search]'),
  )
  await btn('Listas').click()
  await quick.fill('rio de luz')
  await results.first().waitFor()
  await btn('Tu experiencia musical').click()
  await page
    .getByRole('heading', { name: 'Tu experiencia musical', exact: true })
    .waitFor()
  assert.equal(await quick.inputValue(), '')
  console.log('OK — búsqueda junto al logo, foco y traspaso a Biblioteca')

  await page.getByText('Minutos escuchados').waitFor()
  for (const width of [1366, 960, 810, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    assert.equal(await page.evaluate(() => document.body.scrollWidth), width)
  }
  await btn('Inicio').click()
  await page.setViewportSize({ width: 1366, height: 860 })
  await btn('Temas').click()
  const version = require('../package.json').version
  await page.getByText('Surko ' + version, { exact: true }).waitFor()
  const logo = page.locator('.brand .mark-bars')
  const preview = page.locator('.logo-motion .mark-bars')
  const count = (node) => node.getAnimations({ subtree: true }).length
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await btn('Animadas').click()
  assert.equal(await logo.evaluate(count), 4)
  assert.equal(await preview.evaluate(count), 4)
  const icon = page.locator('#surko-icon')
  const first = await icon.getAttribute('href')
  await page.waitForFunction(
    (href) => document.querySelector('#surko-icon').href !== href,
    first,
  )
  await page.reload()
  await btn('Temas').click()
  assert.equal(await btn('Animadas').getAttribute('aria-pressed'), 'true')
  assert.equal(await logo.evaluate(count), 4)
  await btn('Fijas').click()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  assert.equal(await preview.evaluate(count), 0)
  assert.equal(await logo.evaluate(count), 0)
  assert.ok(
    (await icon.getAttribute('href')).endsWith('favicon.ico?v=' + version),
  )
  await btn('Sistema').click()
  await page.waitForFunction(
    () =>
      document
        .querySelector('.brand .mark-bars')
        .getAnimations({ subtree: true }).length === 4,
  )
  console.log(
    'OK — versión, vista previa, animación explícita y persistencia local',
  )
  for (const name of [
    'Negro',
    'Rojo crimson',
    'Azul eléctrico',
    'Verde teal',
    'Dorado',
    'Morado',
  ]) {
    const saved = page.waitForResponse(
      (r) => r.url().endsWith('/api/theme') && r.ok(),
    )
    await btn(name).click()
    await saved
    assert.equal(await btn(name).getAttribute('aria-pressed'), 'true')
    await checkGlass()
    await checkPanel(panel)
  }
  const clear = await checkPanel(panel)
  assert.equal(await btn('Claro').getAttribute('aria-pressed'), 'true')
  await btn('Mate').click()
  assert.ok((await checkPanel(panel)) > clear)
  await page.reload()
  await page.locator('.app[data-theme="purple"]').waitFor()
  await btn('Temas').click()
  assert.equal(await btn('Mate').getAttribute('aria-pressed'), 'true')
  await btn('Sólido').click()
  const solid = (el) => {
    const s = getComputedStyle(el)
    return s.backdropFilter === 'none' && s.backgroundColor.startsWith('rgb(')
  }
  assert.ok(await panel.evaluate(solid))
  await btn('Claro').click()
  assert.equal(await checkPanel(panel), clear)
  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }],
  })
  await page.locator('.glass-fallback').waitFor()
  assert.equal(await btn('Claro').count(), 0)
  assert.ok(await panel.evaluate(solid))
  await session.send('Emulation.setEmulatedMedia', { features: [] })
  await session.detach()
  await btn('Claro').waitFor()
  assert.equal(await checkPanel(panel), clear)
  console.log(
    'OK — cristal claro, mate y sólido, persistencia y preferencias del sistema',
  )
  await page.setViewportSize({ width: 320, height: 700 })
  assert.ok(
    await page
      .locator('.themes')
      .evaluate((d) => d.scrollWidth <= d.clientWidth + 1),
  )
  await page.getByRole('button', { name: /Según la portada/ }).click()
  await page.locator('.app[data-theme="auto"]').waitFor()
  await btn('Cerrar').click()
  await btn('Biblioteca').click()
  await btn('Listas').click()
  for (const [title, count] of [
    ['Sin género', 1],
    ['Descubrimientos semanales', null],
    ['Olvidadas hace meses', 0],
    ['Tus favoritas de los 2000', 1],
  ]) {
    await btn(title).click()
    await page.getByRole('heading', { name: title, exact: true }).waitFor()
    await page.waitForFunction(
      (n) =>
        n === null
          ? document.querySelectorAll('.track-row .song').length > 0
          : document.querySelectorAll('.track-row .song').length === n,
      count,
    )
    assert.equal(await page.evaluate(() => document.body.scrollWidth), 320)
    await btn('Volver a listas').click()
  }
  await btn('Crear lista').click()
  await page.getByRole('combobox', { name: 'Género' }).selectOption('gRock')
  const picks = page.locator('.mix-preview li b')
  await page.waitForFunction(
    () => document.querySelectorAll('.mix-preview li').length === 3,
  )
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 320)
  await page.locator('.mix-preview li button').first().click()
  const titles = await picks.allTextContents()
  assert.equal(titles.length, 2)
  const name = 'Rock ' + Date.now()
  await page.getByLabel('Nombre de la lista').fill(name)
  await btn('Guardar lista').click()
  await page.getByRole('heading', { name, exact: true }).waitFor()
  await page.locator('.track-row .song b').nth(1).waitFor()
  assert.deepEqual(
    await page.locator('.track-row .song b').allTextContents(),
    titles,
  )
  await page.setViewportSize({ width: 1366, height: 860 })
  await page.reload()
  await btn('Biblioteca').click()
  const rows = page.locator('.track-row .song')
  await rows.first().waitFor()
  assert.equal(await rows.count(), 7)
  await screenshot('biblioteca')
  await page.setViewportSize({ width: 2560, height: 1080 })
  assert.ok((await page.locator('.browser').boundingBox()).width >= 2500)
  await page.setViewportSize({ width: 390, height: 844 })
  await screenshot('biblioteca-movil')
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 390)
  await page.getByRole('searchbox').fill('rio de luz')
  await page.waitForFunction(
    () => document.querySelectorAll('.track-row .song').length === 1,
  )
  assert.match(await rows.first().textContent(), /Río de luz/)
  await page.getByRole('searchbox').fill('')
  await rows.nth(6).waitFor()
  await page
    .locator('.album')
    .filter({ hasText: 'A contraluz' })
    .first()
    .click()
  await page.waitForFunction(
    () => document.querySelectorAll('.track-row .song').length === 4,
  )
  const heart = page
    .locator('.track-row')
    .filter({ hasText: 'Donde cae el sol' })
    .locator('.tool')
  if ((await heart.getAttribute('aria-pressed')) === 'false')
    await heart.click()
  await btn('Quitar de favoritos Donde cae el sol').waitFor()
  await page.reload()
  await btn('Biblioteca').click()
  await btn('Quitar de favoritos Donde cae el sol').waitFor()
  await btn('Solo favoritos').click()
  await page.waitForFunction(
    () => document.querySelectorAll('.track-row .song').length === 1,
  )
  await btn('Solo favoritos').click()
  await rows.nth(6).waitFor()
  await rows.filter({ hasText: 'Donde cae el sol' }).click()
  await page.waitForFunction(
    () => Number(document.querySelector('.wave input')?.value) > 0.2,
  )
  await page.getByText('LRC local').waitFor()
  await page.setViewportSize({ width: 1366, height: 860 })
  await page.waitForTimeout(650)
  await page.getByRole('button', { name: 'Se disuelve la ciudad' }).click()
  await page.waitForFunction(
    () => Number(document.querySelector('.wave input').value) >= 4,
  )
  await screenshot('escucha')
  await btn('Audio').click()
  await page
    .locator('.signal')
    .getByText(/FLAC · 24 bits/)
    .waitFor()
  await page
    .locator('.signal')
    .getByText(/Rock; Indie · 2004/)
    .waitFor()
  await screenshot('senal')
  const timeSaved = page.waitForResponse(
    (r) =>
      r.url().endsWith('/api/activity') &&
      r.request().method() === 'POST' &&
      r.status() === 204,
  )
  await btn('Pausar').click()
  const ms = (await timeSaved).request().postDataJSON().milliseconds
  assert.ok(ms > 0 && ms < 15000)
  await btn('Siguiente').click()
  await page.getByRole('heading', { name: 'Las horas' }).waitFor()
  await page.waitForFunction(
    () => Number(document.querySelector('.wave input').value) > 0.3,
  )
  await btn('Biblioteca').click()
  await rows.filter({ hasText: 'Mar de fondo' }).click()
  await page.getByText('Palabra a palabra').waitFor()
  await page.waitForFunction(
    () => document.querySelectorAll('.lit .sung').length === 2,
  )
  // Jump past the start of the 4-second overlap, then observe the transition.
  await page.locator('.wave input').evaluate((slider) => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    ).set.call(slider, 13)
    slider.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await page.getByRole('heading', { name: 'Raíces' }).waitFor()
  assert.ok(Number(await page.locator('.wave input').inputValue()) > 1)
  await btn('Perfil').click()
  await page.getByRole('button', { name: /Dispositivos/ }).click()
  await btn('Añadir dispositivo').click()
  await page.setViewportSize({ width: 360, height: 740 })
  await page.getByLabel('Tipo de conexión').selectOption('apikey')
  await page.getByLabel('Nombre del dispositivo').fill('ReChord Navi')
  const address = page.getByLabel('Dirección del servidor')
  await address.fill('http://musica.example.org')
  assert.ok(await btn('Crear acceso').isDisabled())
  await address.fill('https://musica.example.org')
  await btn('Crear acceso').click()
  await btn('Listo').waitFor()
  const dialog = page.locator('dialog[open]')
  assert.ok(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth + 1))
  const secret = page.getByLabel('Clave API', { exact: true })
  assert.equal(await secret.getAttribute('type'), 'password')
  assert.ok((await secret.inputValue()).length > 40)
  await btn('Listo').click()
  assert.equal(await secret.count(), 0)
  await btn('Revocar acceso de ReChord Navi').click()
  await btn('Revocar').click()
  await btn('Revocar').waitFor({ state: 'detached' })
  await btn('Volver').click()
  await btn('Cerrar sesión').click()
  await btn('Entrar').waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'OK — sesión, biblioteca, búsqueda, álbum, favorito, FLAC, LRC, salto, MP3 y cierre de sesión',
  )
}
chromium
  .launch({ executablePath: process.env.CHROMIUM })
  .then(async (browser) => {
    try {
      await run(browser)
    } finally {
      await browser.close()
    }
  })
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
