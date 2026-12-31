import { memo, useEffect, useRef, useState, type AnimationEvent } from 'react'
import { Cover, sampleColors } from './art'
import type { Track } from './music'
import { api } from './stream'

type Frame = {
  key: string
  revision?: number
  art: number
  url?: string
  colors?: ReturnType<typeof sampleColors>
}

// Fetch once for the player, mini player, backdrop and enlarged artwork.
// The server sends no-store. A shared blob URL keeps the decoded pixels
// available to each view without a second trip to the music library.
async function prepareCover(id: number, signal: AbortSignal) {
  const response = await api('tracks/' + id + '/cover', { signal })
  if (response.status === 204) return
  const url = URL.createObjectURL(await response.blob())
  const image = new Image()
  image.src = url
  try {
    await image.decode()
    if (signal.aborted) throw signal.reason
  } catch {
    URL.revokeObjectURL(url)
    return
  }
  let colors
  try {
    colors = sampleColors(image, id)
  } catch {
    // The cover can still be displayed if canvas reads are disabled.
  }
  return { url, colors }
}

export function usePlayerArt(track: Track, revision: number) {
  const id = track.remote?.id
  const art = track.art
  const key = id == null ? 'art-' + art : 'track-' + id
  const [frames, setFrames] = useState<Frame[]>(() => [
    { key: 'art-' + art, art, revision },
  ])
  const displayed = useRef(frames)

  useEffect(() => {
    const current = displayed.current.at(-1)
    if (current?.key === key && (!id || current.revision === revision)) return
    const controller = new AbortController()
    let cancelled = false
    const timeout = window.setTimeout(() => controller.abort(), 10000)
    async function load() {
      const cover =
        id == null
          ? undefined
          : await prepareCover(id, controller.signal).catch(() => undefined)
      window.clearTimeout(timeout)
      if (cancelled) {
        if (cover) URL.revokeObjectURL(cover.url)
        return
      }
      const next = { key, art, revision, ...cover }
      const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
      setFrames((old) => (reduce ? [next] : [old[old.length - 1], next]))
    }
    void load()
    return () => {
      cancelled = true
      controller.abort()
      window.clearTimeout(timeout)
    }
  }, [key, id, art, revision])

  function retireOutgoing() {
    setFrames((current) =>
      current === frames && current.length === 2 ? [current[1]] : current,
    )
  }
  function finishCover(event: AnimationEvent) {
    const layer = event.target
    if (
      !(layer instanceof HTMLElement) ||
      layer.dataset.cover !== frames[1]?.key
    )
      return
    // The hero's sheen lasts a little longer than the fade. Thumbnails
    // only have the fade. Neither should be cut short by a slow first paint.
    if (
      event.animationName === 'cover-light' ||
      (event.animationName === 'cover-arrive' &&
        layer.closest('.app:not(.immersive) .device'))
    ) {
      retireOutgoing()
    }
  }

  useEffect(() => {
    for (const frame of displayed.current) {
      if (frame.url && !frames.includes(frame)) URL.revokeObjectURL(frame.url)
    }
    displayed.current = frames
    if (frames.length < 2) return
    // Fallback if animations are suspended, interrupted or disabled.
    const timer = window.setTimeout(retireOutgoing, 3000)
    return () => window.clearTimeout(timer)
  }, [frames])
  useEffect(
    () => () => {
      for (const frame of displayed.current) {
        if (frame.url) URL.revokeObjectURL(frame.url)
      }
    },
    [],
  )
  return { frames, finishCover }
}

export type PlayerFrames = Frame[]

export const PlayerArt = memo(function PlayerArt({
  frames,
  small = false,
}: {
  frames: Frame[]
  small?: boolean
}) {
  return (
    <span className="player-art" aria-hidden="true">
      {frames.map((frame) => (
        <span
          className="cover-layer"
          key={frame.key + ':' + (frame.revision ?? 0)}
          data-cover={frame.key}
        >
          {frame.url ? (
            <img alt="" className="art" src={frame.url} />
          ) : (
            <Cover art={frame.art} small={small} />
          )}
        </span>
      ))}
    </span>
  )
})
