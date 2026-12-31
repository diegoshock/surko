import {
  createContext,
  useContext,
  memo,
  useId,
  useState,
  useRef,
  useEffect,
} from 'react'
import { frames, frameMs, headphones } from './brand'
import { watchMotion } from './motion'
import { themes } from './music'

export const Mark = memo(function Mark() {
  const bars = useRef<SVGGElement>(null)
  useEffect(() => {
    let animations: Animation[] = []
    const stop = watchMotion((active) => {
      animations.forEach((a) => a.cancel())
      if (!active || !bars.current || !Element.prototype.animate) return
      animations = Array.from(bars.current.children, (bar, i) =>
        bar.animate(
          [...frames, frames[0]].map((heights) => ({
            transform:
              'scaleY(' + (heights[i] + 3.4) / (frames[0][i] + 3.4) + ')',
          })),
          { duration: frames.length * frameMs, iterations: Infinity },
        ),
      )
    })
    return () => {
      stop()
      animations.forEach((a) => a.cancel())
    }
  }, [])

  return (
    <svg
      viewBox="0 0 42 42"
      width="38"
      height="38"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="3.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={headphones} />
      <g ref={bars} className="mark-bars" stroke="none" fill="currentColor">
        {frames[0].map((height, i) => (
          <rect
            key={i}
            x={11.8 + i * 5}
            y={26.5 - (height + 3.4) / 2}
            width={3.4}
            height={height + 3.4}
            rx={1.7}
          />
        ))}
      </g>
    </svg>
  )
})

// Seeded ridgelines, ink grain and reflections. Each piece is drawn locally.
export const Cover = memo(function Cover({
  art,
  small = false,
}: {
  art: number
  small?: boolean
}) {
  const id = useId().replaceAll(':', '')
  const [, sky, glow, haze, ink] = themes[art]
  let seed = 32 + art
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const sun = [352, 228, 318, 405][art]
  function ridge(y: number, amp: number, phase: number, tilt: number) {
    let d = 'M-3 410',
      roughness = 0
    for (let x = -3; x <= 604; x += 2) {
      roughness = 0.85 * roughness + (rand() - 0.5) * 7
      const h =
        y +
        tilt * (x - 300) +
        amp *
          (Math.sin(x * 0.012 + phase) +
            0.35 * Math.sin(x * 0.041 + phase) +
            0.14 * Math.cos(x * 0.086)) +
        roughness
      d += 'L' + x + ' ' + h.toFixed(1)
    }
    return d + 'V410Z'
  }
  const contours = [
    ridge(305, 19, 4, -0.02),
    ridge(322, 11, 3, 0.16),
    ridge(348, 19, 1, -0.22),
    ridge(337, 11, 5, 0.32),
  ]
  return (
    <svg viewBox="0 0 600 600" aria-hidden="true" className="art">
      <defs>
        <linearGradient id={id + 'sky'} x2="0" y2="1">
          <stop stopColor={haze} />
          <stop offset=".36" stopColor={sky} />
          <stop offset=".88" stopColor={glow} />
          <stop offset="1" stopColor={sky} />
        </linearGradient>
        <linearGradient id={id + 'lake'} x2="0" y2="1">
          <stop stopColor={sky} />
          <stop offset="1" stopColor={ink} />
        </linearGradient>
        <filter id={id + 'dust'}>
          <feTurbulence
            type="fractalNoise"
            baseFrequency=".62"
            numOctaves="3"
            stitchTiles="stitch"
          />
        </filter>
      </defs>
      <rect width="600" height="418" fill={'url(#' + id + 'sky)'} />
      <circle cx={sun} cy={240} r={art === 2 ? 123 : 93} fill="#fff1bf" />
      {art === 2 && <circle cx={sun - 40} cy="219" r="94" fill={haze} />}
      {Array.from({ length: 40 }, (_, i) => (
        <ellipse
          key={i}
          cx={rand() * 660}
          cy={165 + rand() * 166}
          rx={rand() * 135}
          ry={rand() * 1.8}
          opacity={rand() * 0.25}
          fill={glow}
        />
      ))}
      {contours.map((d, i) => (
        <path
          key={i}
          d={d}
          fill={i < 2 ? haze : ink}
          opacity={[0.46, 0.72, 0.78, 1][i]}
        />
      ))}
      <rect y="409" width="600" height="192" fill={'url(#' + id + 'lake)'} />
      {Array.from({ length: small ? 45 : 640 }, (_, i) => {
        const y = rand() * 190,
          x = i % 3 ? rand() * 600 : sun + (rand() - 0.5) * (22 + y * 0.82)
        return (
          <ellipse
            key={i}
            cx={x}
            cy={410 + y}
            rx={rand() * 30}
            ry={0.25 + rand() * 0.95}
            fill={Math.abs(x - sun) < 26 + y * 0.29 ? glow : ink}
            opacity={rand() * 0.84}
          />
        )
      })}
      <path
        fill={ink}
        d="M0 404L208 410L98 425L171 427L55 446L78 462L0 491ZM600 397L435 409L499 418L458 423L600 461Z"
      />
      <path
        fill={ink}
        d="M0 495L57 500L98 515L135 512L140 520L189 521L224 540L280 545L355 566L475 553L517 531L600 503V600H0Z"
      />
      <g transform="translate(212 530)" fill={ink}>
        <circle cy="-52" r="5.7" />
        <path d="M-4-47Q-10-45-11-25L-8-21L-6-31L-7-17L-5-17L-6 7H-2L1-17L5 8H9L7-22L9-21L10-28L7-44L4-47Z" />
      </g>
      <g fill="none" stroke={ink} strokeWidth="2">
        <path d="M124 207q8 1 12 6q4-8 14-10M165 190q6 1 9 5q4-6 10-7M157 223q5 0 8 4q3-4 10-5" />
      </g>
      {!small && (
        <rect
          width="600"
          height="600"
          filter={'url(#' + id + 'dust)'}
          opacity=".34"
          style={{ mixBlendMode: 'overlay' }}
        />
      )}
    </svg>
  )
})

// Sample a small copy on-device and preserve enough contrast on the dark UI.
export function sampleColors(image: HTMLImageElement, id: number) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 20
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(image, 0, 0, 20, 20)
  const pixels = ctx.getImageData(0, 0, 20, 20).data
  const rgb = [0, 0, 0]
  let weights = 0
  let highlights = 0
  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b, a] = pixels.subarray(i, i + 4)
    // Use the existing cover sample to keep labels legible on pale artwork.
    if (((0.2126 * r + 0.7152 * g + 0.0722 * b) * a) / 255 > 185) highlights++
    const chroma = Math.max(r, g, b) - Math.min(r, g, b)
    const weight = a * chroma * chroma
    weights += weight
    for (let c = 0; c < 3; c++) rgb[c] += weight * pixels[i + c]
  }
  const dark = highlights < canvas.width * canvas.height * 0.04
  if (!weights) return { id, dark }
  const sky = rgb.map((v) => Math.round(v / weights))
  const accent = sky.map((v) => Math.round(128 + v * 0.495))
  return {
    id,
    dark,
    sky: 'rgb(' + sky.join(',') + ')',
    accent: 'rgb(' + accent.join(',') + ')',
  }
}
export const ArtRevision = createContext(0)
export const CoverUrl = createContext(
  (id: number, size: 96 | 384 | undefined, revision: number) =>
    '/api/tracks/' +
    id +
    '/cover?' +
    (size ? 'size=' + size + '&' : '') +
    'rev=' +
    revision,
)

export const Artwork = memo(function Artwork({
  t,
  small = false,
  size = 96,
}: {
  t: { art: number; remote?: { id: number } }
  small?: boolean
  size?: 96 | 384
}) {
  const [missing, setMissing] = useState<string>()
  const url = useContext(CoverUrl)
  const revision = useContext(ArtRevision)
  const src = t.remote && url(t.remote.id, small ? size : undefined, revision)
  if (src && missing !== src)
    return (
      <img
        alt=""
        className="art"
        loading={small ? 'lazy' : 'eager'}
        decoding="async"
        src={src}
        onError={() => setMissing(src)}
      />
    )
  return <Cover art={t.art} small={small} />
})
