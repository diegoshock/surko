// Heights of one beat sampled every 100 ms. Both the SVG and favicon use
// this loop. The two middle bars have a wider dynamic range.
const beat = [7, 12, 18, 14, 9, 6, 9, 16, 23, 18, 10, 7, 13, 17, 11, 6]
export const frameMs = 100
export const frames = beat.map((_, i) =>
  [5, 8, 3, 11].map((offset, bar) =>
    Math.round(
      beat[(i + offset) % beat.length] * (bar === 0 || bar === 3 ? 0.63 : 1),
    ),
  ),
)

export const headphones = 'M3 28v-6a18 18 0 0 1 36 0v6M8 21v13M34 21v13'

// Use a contrasting tile and slightly heavier strokes at tab size.
export function iconFrame(canvas: HTMLCanvasElement, heights: number[]) {
  const ctx = canvas.getContext('2d')!
  const size = canvas.width
  ctx.save()
  ctx.clearRect(0, 0, size, size)
  ctx.scale(size / 48, size / 48)
  const tile = ctx.createLinearGradient(8, 0, 41, 48)
  tile.addColorStop(0, '#a82a50')
  tile.addColorStop(1, '#36051a')
  ctx.fillStyle = tile
  ctx.beginPath()
  ctx.roundRect(0, 0, 48, 48, 12)
  ctx.fill()
  ctx.translate(3, 3)
  ctx.lineWidth = 3.45
  ctx.lineCap = 'round'
  ctx.strokeStyle = '#fff'
  ctx.stroke(new Path2D(headphones))
  ctx.beginPath()
  heights.forEach((height, i) => {
    const x = 13.5 + i * 5
    ctx.moveTo(x, 26.5 - height / 2)
    ctx.lineTo(x, 26.5 + height / 2)
  })
  ctx.stroke()
  ctx.restore()
}
