import { frames, frameMs, iconFrame } from './brand'

// Firefox can animate the GIF directly. Chromium normally decodes only its
// first frame, so cycle a small, fixed set of in-memory icons there.
export function installFavicon() {
  const link = document.querySelector<HTMLLinkElement>('link#surko-icon')
  if (!link) return
  const gif = link.href
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  const chromium = /Chrome\/|Chromium\//.test(navigator.userAgent)
  let timer: number | undefined
  let icons: string[] = []
  const update = () => {
    clearInterval(timer)
    if (!reduce.matches && !chromium) {
      link.type = 'image/gif'
      link.href = gif
      return
    }
    if (!icons.length) {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 32
      try {
        icons = frames.map((heights) => {
          iconFrame(canvas, heights)
          return canvas.toDataURL()
        })
      } catch {
        // Privacy settings may block canvas export. Keep the original GIF.
        return
      }
    }
    let index = 0
    link.type = 'image/png'
    link.href = icons[index]
    if (!reduce.matches) {
      timer = window.setInterval(() => {
        index = (index + 1) % icons.length
        link.href = icons[index]
      }, frameMs)
    }
  }
  if (
    !window.CanvasRenderingContext2D?.prototype.roundRect ||
    !document.createElement('canvas').getContext('2d')
  )
    return
  reduce.addEventListener?.('change', update)
  update()
}
