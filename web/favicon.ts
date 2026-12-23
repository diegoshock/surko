import { frames, frameMs, iconFrame } from './brand'
import { watchMotion } from './motion'

// Chromium normally decodes only the first GIF frame. Reuse a small set of
// in-memory images without making a new HTTP request for each frame.
function renderFrames() {
  try {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 32
    return frames.map((heights) => {
      iconFrame(canvas, heights)
      const png = canvas.toDataURL()
      if (!png.startsWith('data:image/png;')) throw Error('Canvas unavailable')
      return png
    })
  } catch {
    // Canvas export may be unavailable in private browsing.
    return []
  }
}

export function installFavicon() {
  const link = document.querySelector<HTMLLinkElement>('link#surko-icon')
  const fallback = document.querySelector<HTMLLinkElement>('link#surko-static')
  if (!link || !fallback) return
  const gif = link.href
  const chromium = /Chrome\/|Chromium\//.test(navigator.userAgent)
  let timer: number | undefined
  let icons: string[] | undefined
  watchMotion((active) => {
    clearInterval(timer)
    if (!active) {
      link.type = fallback.type
      link.href = fallback.href
      return
    }
    if (chromium) icons ??= renderFrames()
    if (!icons?.length) {
      link.type = 'image/gif'
      link.href = gif
      return
    }
    const images = icons
    let index = 0
    link.type = 'image/png'
    link.href = images[index]
    timer = window.setInterval(() => {
      index = (index + 1) % images.length
      link.href = images[index]
    }, frameMs)
  })
}
