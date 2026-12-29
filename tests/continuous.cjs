// Render the real playback graph offline with the generated fixture. Compare
// both sides of a scheduled join with the reference PCM, sample by sample.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { buildSync } = require('esbuild')
const { chromium } = require('playwright')
async function run(browser) {
  const page = await browser.newPage()
  const bundle = buildSync({
    stdin: {
      contents:
        "export {Continuous} from './web/continuous';export {Processing,readTuning,gainDb} from './web/sound'",
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'surko',
  })
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  const audio = fs.readFileSync(
    path.join(
      process.env.SURKO_FIXTURE,
      'music/Vera Norte/A contraluz/01.flac',
    ),
  )
  const result = await page.evaluate(async (encoded) => {
    const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))
    window.fetch = async () =>
      new Response(bytes, {
        headers: { 'Content-Length': String(bytes.length) },
      })
    const ctx = new OfflineAudioContext(1, 96000, 48000)
    const reference = await ctx.decodeAudioData(bytes.buffer.slice(0))
    const track = {
      remote: { id: 1, channels: 1, track_gain: -5.25, track_peak: 0.91 },
      length: reference.duration,
    }
    const second = {
      ...track,
      remote: { id: 2, channels: 1, track_gain: 3, track_peak: 0.96 },
    }
    const graph = new surko.Processing(
      ctx,
      surko.readTuning('{"gain":"track"}'),
    )
    const player = new surko.Continuous(graph, () => {})
    if ((await player.start(track, reference.duration - 1, 1)) !== 'started')
      throw Error('start')
    player.prepare(second)
    for (let i = 0; i < 500 && !player.scheduled; i++)
      await new Promise((r) => setTimeout(r, 10))
    if (!player.scheduled) throw Error('preload')
    const pcm = (await ctx.startRendering()).getChannelData(0)
    const raw = reference.getChannelData(0)
    const at = 48000 + 1200
    let peakError = 0
    for (let i = -4096; i < 4096; i++) {
      const expected =
        i < 0 ? raw[raw.length + i] * 10 ** (-5.25 / 20) : raw[i] / 0.96
      peakError = Math.max(peakError, Math.abs(pcm[at + i] - expected))
    }
    return {
      peakError,
      noTag: surko.gainDb({ remote: {} }, 'album'),
      noPeak: surko.gainDb({ remote: { track_gain: 5 } }, 'track'),
    }
  }, audio.toString('base64'))
  assert.equal(result.noTag, null)
  assert.equal(result.noPeak, 0)
  assert.ok(result.peakError < 0.00001, JSON.stringify(result))
  console.log(
    'OK — 8192 muestras en la unión FLAC, ReplayGain y límite de pico. Error máximo',
    result.peakError,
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
