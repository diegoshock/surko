const net = require('node:net')
const fs = require('node:fs')
const https = require('node:https')
const { spawn, execFileSync } = require('node:child_process')
const os = require('node:os')
const path = require('node:path')
const { once } = require('node:events')
const assert = require('node:assert/strict')
async function run() {
  // First TLS handshake stalls. Only the fallback may reach ping.view.
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'surko-tls-'))
  const dir = path.join(temp, 'retry')
  process.on('exit', () => fs.rmSync(temp, { recursive: true, force: true }))
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      dir + '.key',
      '-out',
      dir + '.crt',
      '-days',
      '1',
      '-subj',
      '/CN=localhost',
      '-addext',
      'subjectAltName=DNS:localhost,IP:127.0.0.1',
    ],
    { stdio: 'ignore' },
  )
  const tls = https.createServer(
    { key: fs.readFileSync(dir + '.key'), cert: fs.readFileSync(dir + '.crt') },
    async (req, res) => {
      assert.equal(req.socket.remoteFamily, 'IPv4')
      assert.equal(req.headers['cf-access-client-id'], 'test-device')
      assert.equal(req.headers['cf-access-client-secret'], 'test-only')
      assert.match(req.headers.host, /^localhost:/)
      assert.equal(req.url, '/rest/ping.view')
      assert.equal(req.socket.servername, 'localhost')
      const data = []
      for await (const b of req) data.push(b)
      const body = new URLSearchParams(Buffer.concat(data).toString())
      assert.deepEqual([...body.keys()], ['c', 'v', 'f'])
      res.end(
        JSON.stringify({
          'subsonic-response': { status: 'failed', error: { code: 10 } },
        }),
      )
    },
  )
  let n = 0
  const server = net.createServer((socket) => {
    if (++n === 1) socket.resume()
    else tls.emit('connection', socket)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const proc = spawn('desktop/target/debug/surko-desktop', {
    env: {
      ...process.env,
      SSL_CERT_FILE: dir + '.crt',
      NO_PROXY: 'localhost,127.0.0.1',
    },
  })
  try {
    const [line] = await once(proc.stdout, 'data')
    const url = new URL('probe', line.toString().trim())
    const payload = {
      url: 'https://localhost:' + server.address().port,
      headers: [
        ['CF-Access-Client-Id', 'test-device'],
        ['CF-Access-Client-Secret', 'test-only'],
      ],
    }
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const message = await res.text()
    console.log('Prueba de reconexión TLS', res.status, 'intentos', n)
    assert.equal(res.status, 200)
    assert.equal(JSON.parse(message).ipv4, true)
    assert.equal(n, 2)
    const login = await fetch(new URL('restore', url), { method: 'POST' })
    assert.equal(await login.json(), null)
  } finally {
    proc.kill()
    server.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
