// Only run against the disposable library from fixtures.py.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { chromium } = require('playwright')

async function run(browser) {
  const root = path.join(process.env.SURKO_FIXTURE, 'music')
  assert.equal(
    fs.readFileSync(path.join(root, 'invalid.mp3'), 'utf8'),
    'not audio',
  )
  const page = await browser.newPage({
    baseURL: 'http://127.0.0.1:4690',
    viewport: { width: 1366, height: 860 },
  })
  page.setDefaultTimeout(8000)
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click()
  const requests = []
  page.on('request', (r) => {
    if (r.url().includes('/lyrics/')) requests.push(r.url())
  })
  await page.goto('http://127.0.0.1:4690')
  await page.getByLabel('Usuario', { exact: true }).fill('admin')
  await page
    .getByLabel('Contraseña', { exact: true })
    .fill(process.env.SURKO_TEST_PASSWORD)
  await click('Entrar')
  await click('Biblioteca')
  const scan = async () => {
    const response = await page.request.post('/api/scan')
    assert.equal(response.status(), 202)
    await page.waitForFunction(
      async () => !(await (await fetch('/api/status')).json()).busy,
    )
  }
  const dir = fs.mkdtempSync(path.join(root, 'lyrics-'))
  try {
    const timed =
      '[offset:250]\n[00:00.25]<00:00.25>Uno <00:02.25>dos\n[00:04.25]Tres'
    const plain = 'Primera línea\n\nSegunda línea'
    const add = (name, fields, ext = 'flac') => {
      const tags = Object.entries({
        title: name,
        album: 'Prueba de letras',
        artist: 'Prueba',
        ...fields,
      }).flatMap(([k, v]) => ['-metadata', k + '=' + v])
      execFileSync('ffmpeg', [
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'sine=duration=25',
        ...tags,
        path.join(dir, name + '.' + ext),
      ])
    }
    add('Caso A', { lyrics: plain, SYNCEDLYRICS: timed })
    add('Caso B', { lyrics: timed })
    add('Caso C', { UNSYNCEDLYRICS: plain })
    add('Caso D', { lyrics: plain }, 'm4a')
    add('Caso E', { lyrics: plain }, 'ogg')
    await scan()
    const songs = (
      await (
        await page.request.get('/api/tracks?album=Prueba%20de%20letras')
      ).json()
    ).items
    assert.equal(songs.length, 5)
    const check = async (title, kind, text) => {
      const id = songs.find((t) => t.title === 'Caso ' + title).id
      const r = await page.request.get('/api/tracks/' + id + '/lyrics')
      assert.equal(r.status(), 200)
      assert.equal(r.headers()['x-surko-lyrics-source'], kind, title)
      assert.equal(await r.text(), text, title)
    }
    for (const name of ['A', 'B']) await check(name, 'embedded', timed)
    for (const name of ['C', 'D', 'E']) await check(name, 'embedded', plain)
    fs.writeFileSync(path.join(dir, 'Caso E.lrc'), '[00:01]Local')
    await check('E', 'lrc', '[00:01]Local')
    fs.writeFileSync(path.join(dir, 'Caso E.elrc'), '[00:00]Preferida')
    await check('E', 'elrc', '[00:00]Preferida')
    await page.reload()
    await click('Biblioteca')
    await page.locator('.track-row .song').filter({ hasText: 'Caso A' }).click()
    await click('Pausar')
    await page.getByText('Incrustada', { exact: true }).waitFor()
    await click('Palabra a palabra')
    await click('Adelantar letra')
    await page.getByText('0.25 s', { exact: true }).waitFor()
    await click('Siguiente')
    await page.locator('.caption h1').filter({ hasText: 'Caso B' }).waitFor()
    await click('Palabra a palabra')
    await page.getByText('0.00 s', { exact: true }).waitFor()
    await click('Anterior')
    await click('Palabra a palabra')
    await page.getByText('0.25 s', { exact: true }).waitFor()
    await click('Tres')
    await page.waitForFunction(
      () => Number(document.querySelector('.wave input').value) >= 3.7,
    )
    await click('Biblioteca')
    await page.locator('.track-row .song').filter({ hasText: 'Caso C' }).click()
    await page.setViewportSize({ width: 360, height: 740 })
    assert.equal(await page.locator('.plain-lyrics p').textContent(), plain)
    assert.equal(await page.locator('.scroll button').count(), 0)
    assert.deepEqual(requests, [])
    console.log(
      'OK — FLAC, M4A, Ogg, prioridades, letra libre, marcas por palabra y desfase por pista',
    )
  } finally {
    fs.rmSync(dir, { recursive: true })
    await scan()
  }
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
