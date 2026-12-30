// Integration harness for a disposable Surko fixture (see README).
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const http = require('node:http')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const fs = require('node:fs')

async function test() {
  const base = 'http://127.0.0.1:4690'
  assert.equal(
    fs.readFileSync(process.env.SURKO_FIXTURE + '/music/invalid.mp3', 'utf8'),
    'not audio',
  )
  const app = spawn('desktop/target/debug/surko-desktop', {
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const proxy = http.createServer()
  let browser, cookie
  const api = async (route, payload, method = 'POST') => {
    const r = await fetch(base + '/api/' + route, {
      method,
      headers: { 'Content-Type': 'application/json', cookie: cookie || '' },
      body: JSON.stringify(payload),
    })
    assert.ok(r.ok, route)
    if (route === 'login') cookie = r.headers.get('set-cookie').split(';')[0]
    return r.status === 204 ? null : r.json()
  }
  const devices = []
  const methods = new Set()
  try {
    const [line] = await once(app.stdout, 'data')
    const url = line.toString().trim()
    await api('login', {
      username: 'admin',
      password: process.env.SURKO_TEST_PASSWORD,
    })
    for (const kind of ['subsonic', 'apikey'])
      devices.push(
        await api('devices', {
          kind,
          base: 'https://music.example.org',
          label: 'Surko Desktop test',
        }),
      )
    const [password, key] = devices
    const tracks = (await api('tracks', undefined, 'GET')).items
    const anchor = tracks.find((t) => t.title === 'Mar de fondo')
    const intro = tracks.find((t) => t.title === 'Donde cae el sol')
    await api(
      'resume',
      {
        owner: 1,
        ids: [intro.id, anchor.id],
        index: 1,
        position_ms: 1000,
        writer: require('node:crypto').randomBytes(16).toString('hex'),
        sequence: 1,
        claim: true,
        source: 'Prueba web',
      },
      'PUT',
    )
    const checks = []
    proxy.on('request', (req, res) => {
      if (req.url === '/rest/ping.view') {
        let body = ''
        req.on('data', (chunk) => {
          body += chunk
        })
        req.on('end', () => checks.push([...new URLSearchParams(body).keys()]))
      }
      assert.ok(req.headers['user-agent'].startsWith('SurkoDesktop/'))
      if (req.url.startsWith('/denied/')) {
        res.writeHead(403)
        return res.end('secret-test')
      }
      if (req.url.startsWith('/html/')) {
        res.writeHead(200, { 'Content-Type': 'text/html' })
        return res.end('secret-test')
      }
      assert.equal(req.headers['x-desktop'], 'test')
      assert.equal(req.method, 'POST')
      assert.ok(!req.url.includes('?'))
      methods.add(req.url)
      if (req.url.startsWith('/redirect/')) {
        res.writeHead(302, { location: base })
        return res.end()
      }
      const upstream = http.request(
        base + req.url,
        { method: 'POST', headers: { ...req.headers, host: '127.0.0.1:4690' } },
        (r) => {
          res.writeHead(r.statusCode, r.headers)
          r.pipe(res)
        },
      )
      req.pipe(upstream)
    })
    proxy.listen(0, '127.0.0.1')
    await once(proxy, 'listening')
    const server = 'http://127.0.0.1:' + proxy.address().port
    const endpoint = (name) => new URL(name, url)
    assert.equal((await fetch(endpoint('songs'))).status, 401)
    assert.equal(
      (
        await fetch(endpoint('restore'), {
          method: 'POST',
          headers: { origin: 'https://invalid.example' },
        })
      ).status,
      403,
    )
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM })
    const page = await browser.newPage({
      viewport: { width: 1240, height: 800 },
    })
    const errors = []
    page.on('pageerror', (e) => {
      errors.push(e.message)
    })
    page.setDefaultTimeout(10000)
    const click = (name) =>
      page.getByRole('button', { name, exact: true }).click()
    const shot = async (name) => {
      if (!process.env.SHOTS) return
      await page.mouse.move(1, 1)
      await page.waitForTimeout(700)
      await page.screenshot({ path: process.env.SHOTS + '/' + name + '.png' })
    }
    await page.goto(url)
    await page.locator('form.connect').waitFor()
    const network = page.getByRole('combobox', { name: 'Conexión' })
    assert.equal(await network.inputValue(), 'windows')
    await shot('login')
    await page.locator('[name=url]').fill(server + '/redirect')
    await page.locator('[name=user]').fill(password.device.id)
    await page.locator('[name=secret]').fill(password.password)
    await page.locator('summary').click()
    await click('Añadir cabecera')
    await page.getByLabel('Cabecera', { exact: true }).fill('X-Desktop')
    await page.getByLabel('Valor', { exact: true }).fill('test')
    await click('Conectar')
    await page.getByText(/bloqueó o redirigió/).waitFor()
    for (const [path, code] of [
      ['denied', 'HTTP 403'],
      ['html', 'HTML-01'],
    ]) {
      await page.locator('[name=url]').fill(server + '/' + path)
      await click('Probar servidor')
      const warning = page.getByRole('alert').filter({ hasText: code })
      await warning.waitFor()
      assert.ok(!(await warning.innerText()).includes('secret-test'))
    }
    await page.locator('[name=url]').fill(server + '/rest/')
    await network.selectOption('ipv4')
    await click('Probar servidor')
    await page.getByRole('status').filter({ hasText: 'por IPv4' }).waitFor()
    assert.deepEqual(checks, [['c', 'v', 'f']])
    assert.equal((await fetch(endpoint('songs'))).status, 401)
    assert.equal(
      await (await fetch(endpoint('restore'), { method: 'POST' })).json(),
      null,
    )
    await page.locator('[name=secret]').fill('not-a-device-password')
    await click('Conectar')
    await page.getByRole('alert').filter({ hasText: 'SUB-01' }).waitFor()
    await page.locator('[name=secret]').fill(password.password)
    await click('Conectar')
    await page.getByRole('heading', { name: 'Inicio', exact: true }).waitFor()
    await page.locator('.feature').waitFor()
    await page.locator('.daily-banner').waitFor()
    await page.locator('.listening-panel').nth(1).waitFor()
    await page.locator('.tiles button').first().waitFor()
    await page.locator('.resume-card').waitFor()
    await shot('home')
    if (process.env.SHOTS)
      await page.screenshot({
        path: process.env.SHOTS + '/home-full.png',
        fullPage: true,
      })
    await page.setViewportSize({ width: 820, height: 600 })
    await shot('compact')
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    )
    await page.setViewportSize({ width: 1240, height: 800 })
    await page
      .locator('.tiles button')
      .filter({ hasText: 'A contraluz' })
      .click()
    await page.locator('.desk-row').nth(3).waitFor()
    assert.equal(await page.locator('.desk-row').count(), 4)
    await page.getByRole('navigation').getByLabel('Inicio').click()
    await click('Tu experiencia musical')
    await page.locator('.experience-total').waitFor()
    await shot('experience')
    await click('Inicio')
    await click('Retomar escucha')
    await click('Cargar en pausa')
    await page.locator('.qscroll .desk-row').nth(1).waitFor()
    assert.equal(await page.locator('.qscroll .desk-row').count(), 2)
    await page.waitForFunction(() => {
      const a = document.querySelector('audio')
      return a.paused && Math.abs(a.currentTime - 1) < 0.1
    })
    await click('Letra')
    await page.locator('.verses .lit .sung').waitFor()
    assert.equal(
      await page
        .locator('.verses .lit .sung')
        .innerText()
        .then((t) => t.trim()),
      'Agua',
    )
    await shot('words')
    await click('Palabra a palabra')
    await click('Adelantar letra')
    await page.getByText('0.25 s', { exact: true }).waitFor()
    await click('Sincronía')
    await click('Inicio')
    await page.getByText('Seguir escuchando').waitFor()
    await click('Reproducir tu mix diario')
    await page.locator('.qscroll .desk-row').nth(6).waitFor()
    await click('Biblioteca')
    await page.locator('.desk-row').nth(6).waitFor()
    await shot('library')
    await page
      .locator('.desk-row')
      .filter({ hasText: 'Donde cae el sol' })
      .first()
      .click()
    await page.waitForFunction(
      () => document.querySelector('audio').currentTime > 0.25,
    )
    await page.locator('.hero img').waitFor()
    await page.locator('.verses button').nth(1).click()
    await page.waitForFunction(
      () => document.querySelector('audio').currentTime >= 4,
    )
    await click('Pausar')
    await shot('player')
    const current = await api('resume?owner=1&full=true', undefined, 'GET')
    assert.equal(current.items[current.index].id, intro.id)
    assert(current.position_ms >= 4000)
    const optOut = await fetch(endpoint('surko'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'lyrics',
        id: String(intro.id),
        source: 'lyricsplus',
      }),
    })
    assert.equal(optOut.status, 403)
    // No live provider access. Simulate an empty local lookup, a failed
    // provider and an ELRC result from the next source at the UI boundary.
    const sources = []
    await page.route('**/surko', async (route) => {
      const input = route.request().postDataJSON()
      if (input.action !== 'lyrics') return route.continue()
      sources.push(input.source)
      if (input.source === 'lyricsplus')
        return route.fulfill({ status: 502, body: 'error' })
      return route.fulfill({
        json: {
          lyrics:
            input.source === 'lrclib'
              ? '[00:03.00]<00:03.00>Uno <00:05.00>dos\n[00:07.00]Tres'
              : '',
        },
      })
    })
    await click('Cola')
    await click('Letra')
    await click('Activar letras en línea')
    await page.getByText('Uno', { exact: true }).waitFor()
    assert.deepEqual(sources, ['local', 'local', 'lyricsplus', 'lrclib'])
    await page.getByLabel('Fuente de la letra').selectOption('local')
    await page.getByText('Sin letra sincronizada', { exact: true }).waitFor()
    await page.getByTitle('Conexión').click()
    await page.getByLabel('Buscar letras en línea').click()
    await page.waitForFunction(
      () => !document.querySelector('.desktop-lyrics-option input').checked,
    )
    await click('Cerrar')
    await page.unroute('**/surko')
    await click('Cola')
    assert.equal(await page.locator('.desk-row').count(), 7)
    await page.getByTitle('Siguiente').click()
    await page.getByRole('heading', { name: 'Las horas' }).waitFor()
    await click('Listas')
    await page.locator('.list-grid button').first().click()
    await page.locator('.desk-row').first().waitFor()
    await page.getByTitle('Conexión').click()
    await click('Desconectar y olvidar')
    assert.equal((await fetch(endpoint('songs'))).status, 401)
    await page.locator('[name=url]').fill(base)
    await click('Clave API')
    await page.locator('[name=secret]').fill(key.apiKey)
    await click('Conectar')
    await page.getByRole('searchbox', { name: 'Buscar' }).fill('orbita')
    await page.getByText('Gravedad', { exact: true }).waitFor()
    assert.equal(await page.locator('.desk-row').count(), 1)
    await api('devices/' + key.device.id, undefined, 'DELETE')
    devices.pop()
    assert.equal((await fetch(endpoint('songs'))).status, 502)
    for (const method of [
      'ping',
      'search3',
      'stream',
      'getCoverArt',
      'getPlaylists',
      'getPlaylist',
      'surkoDesktop',
      'getAlbumList2',
    ])
      assert(methods.has('/rest/' + method + '.view'), method)
    assert.deepEqual(errors, [])
    console.log(
      'OK — Subsonic, clave API, cabeceras, rechazo de redirecciones, FLAC, letras, cola, listas y revocación',
    )
  } finally {
    app.kill()
    proxy.close()
    await browser?.close()
    for (const device of devices)
      await api('devices/' + device.device.id, undefined, 'DELETE')
  }
}
test().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
