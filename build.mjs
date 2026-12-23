import { build } from 'esbuild'
import { readFileSync as read, mkdirSync, writeFileSync } from 'node:fs'
const { version } = JSON.parse(read('package.json', 'utf8'))
const font = read(
  'node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2',
).toString('base64')
const licenses = [
  '@fontsource-variable/manrope',
  'lucide-react',
  'react',
  'react-dom',
  'scheduler',
]
  .map(
    (name) => name + '\n' + read('node_modules/' + name + '/LICENSE', 'utf8'),
  )
  .join('\n\n')
const result = await build({
  entryPoints: ['web/app.tsx'],
  write: false,
  bundle: true,
  minify: true,
  define: {
    SURKO_VERSION: JSON.stringify(version),
    'process.env.NODE_ENV': '"production"',
  },
})
mkdirSync('dist', { recursive: true })
const html = `<!doctype html>
<html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#161212">
<title>Surko · Reproductor</title>
<link id="surko-static" rel="icon" type="image/x-icon" href="favicon.ico?v=${version}">
<link id="surko-icon" rel="icon" type="image/gif" href="favicon.gif?v=${version}">
<style>
@font-face{font-family:Manrope;font-weight:200 800;src:url(data:font/woff2;base64,${font})}
${read('web/styles.css', 'utf8')}
</style></head>
<body><div id="root"></div><script>${result.outputFiles[0].text}</script>
<script type="text/plain" id="licenses">${licenses}</script>
</body></html>`
const gif = read('web/favicon.gif')
writeFileSync('dist/favicon.gif', gif)
const ico = read('web/favicon.ico')
writeFileSync('dist/favicon.ico', ico)
writeFileSync('dist/server.html', html)
// The downloadable demo must also work directly from disk, without a server.
writeFileSync(
  'dist/index.html',
  html
    .replace(
      `href="favicon.ico?v=${version}"`,
      `href="data:image/x-icon;base64,${ico.toString('base64')}"`,
    )
    .replace(
      `href="favicon.gif?v=${version}"`,
      `href="data:image/gif;base64,${gif.toString('base64')}"`,
    ),
)
