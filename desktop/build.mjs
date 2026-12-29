import { build } from 'esbuild'
import {
  readFileSync as read,
  mkdirSync,
  writeFileSync as write,
} from 'node:fs'
import { fileURLToPath } from 'node:url'
process.chdir(fileURLToPath(new URL('.', import.meta.url)))
mkdirSync('dist', { recursive: true })
const version = read('Cargo.toml', 'utf8').match(/^version = "([^"]+)"/m)[1]
await build({
  absWorkingDir: process.cwd(),
  entryPoints: ['ui/app.tsx'],
  bundle: true,
  minify: true,
  outfile: 'dist/ui.js',
  define: {
    'process.env.NODE_ENV': '"production"',
    DESKTOP_VERSION: JSON.stringify(version),
  },
})
const font = read(
  '../node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2',
).toString('base64')
write(
  'dist/ui.css',
  '@font-face{font-family:Manrope;font-weight:200 800;src:url(data:font/woff2;base64,' +
    font +
    ')}\n' +
    read('../web/styles.css', 'utf8') +
    '\n' +
    read('ui/desktop.css', 'utf8'),
)
const licenses = [
  '@fontsource-variable/manrope',
  'lucide-react',
  'react',
  'react-dom',
  'scheduler',
]
  .map(
    (name) =>
      name + '\n' + read('../node_modules/' + name + '/LICENSE', 'utf8'),
  )
  .join('\n\n')
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
write(
  'dist/index.html',
  '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Surko Desktop</title><link rel="stylesheet" href="ui.css"><link rel="icon" href="data:,"></head><body><div id="root"></div><script src="ui.js"></script><pre hidden>' +
    licenses +
    '</pre></body></html>',
)
