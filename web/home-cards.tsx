import type { ReactNode } from 'react'
import { Play } from 'lucide-react'

export function Feature({
  title,
  artist,
  playing,
  onPlay,
  children,
}: {
  title: string
  artist: string
  playing?: boolean
  onPlay: () => void
  children: ReactNode
}) {
  return (
    <button className="feature" onClick={onPlay}>
      {children}
      <div>
        <span>
          {playing === undefined
            ? 'Último álbum añadido'
            : playing
              ? 'Ahora suena'
              : 'Seguir escuchando'}
        </span>
        <strong>{title}</strong>
        <p>{artist}</p>
        <span className="action">
          <Play fill="currentColor" />
          {playing === undefined
            ? 'Reproducir'
            : playing
              ? 'Ver reproductor'
              : 'Continuar'}
        </span>
      </div>
    </button>
  )
}

export function MixBanner({
  tracks,
  onPlay,
  children,
}: {
  tracks: { artist: string }[]
  onPlay: () => void
  children: ReactNode
}) {
  const artists = [...new Set(tracks.map((t) => t.artist))]
  return (
    <button
      className="daily-banner"
      aria-label="Reproducir tu mix diario"
      onClick={onPlay}
    >
      <span className="daily-art" aria-hidden="true">
        {children}
      </span>
      <span className="daily-text">
        <strong>Tu mix diario</strong>
        <span>
          {artists.slice(0, 3).join(' · ')}
          {artists.length > 3 ? ' y más' : ''}
        </span>
      </span>
      <span className="daily-count">
        {tracks.length === 1 ? '1 canción' : tracks.length + ' canciones'}
      </span>
      <span className="daily-play">
        <Play fill="currentColor" />
      </span>
    </button>
  )
}
