// Optional asset generation after editing web/brand.ts. Requires Playwright,
// Chromium and FFmpeg only here, never in the server or the Docker build.
const { chromium } = require('playwright')
const { buildSync } = require('esbuild')
const { writeFileSync, mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { execFileSync } = require('node:child_process')

async function render() {
  const js = buildSync({
    entryPoints: ['web/brand.ts'],
    format: 'iife',
    globalName: 'brand',
    write: false,
  }).outputFiles[0].text
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM,
  })
  const dir = mkdtempSync(join(tmpdir(), 'surko-icons-'))
  try {
    const page = await browser.newPage()
    await page.addScriptTag({ content: js })
    const { images, ms } = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 64
      return {
        images: brand.frames.map((heights) => {
          brand.iconFrame(canvas, heights)
          return canvas.toDataURL().split(',')[1]
        }),
        ms: brand.frameMs,
      }
    })
    images.forEach((png, i) =>
      writeFileSync(join(dir, i + '.png'), Buffer.from(png, 'base64')),
    )
    execFileSync('ffmpeg', [
      '-loglevel',
      'error',
      '-y',
      '-framerate',
      String(1000 / ms),
      '-i',
      join(dir, '%d.png'),
      '-filter_complex',
      'split[a][b];[a]palettegen=max_colors=80:reserve_transparent=1[p];[b][p]paletteuse=dither=none',
      '-loop',
      '0',
      'web/favicon.gif',
    ])
    execFileSync('ffmpeg', [
      '-loglevel',
      'error',
      '-y',
      '-i',
      join(dir, '0.png'),
      '-vf',
      'scale=32:32:flags=lanczos',
      'web/favicon.ico',
    ])
  } finally {
    await browser.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
render().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
