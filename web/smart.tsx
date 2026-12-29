import { useEffect, useState } from 'react'
import { api, fromRow, type Row, type StreamPlayer } from './stream'
import type { Track } from './music'
import { Artwork } from './art'
import {
  Play,
  Sun,
  Compass,
  History,
  Star,
  Tags,
  ChevronRight,
} from 'lucide-react'

export const smartLists = {
  daily: {
    title: 'Tu mix diario',
    icon: Sun,
    detail: 'Favoritas y descubrimientos',
    hint: 'Hasta 30 pistas que alternan favoritas y escuchas anteriores con música por descubrir. Se renueva a las 00:00 UTC.',
    empty: 'Añade música a tu biblioteca para generar el mix.',
  },
  weekly: {
    title: 'Descubrimientos semanales',
    icon: Compass,
    detail: 'Hasta 30 canciones cada lunes',
    hint: 'Una selección de tu biblioteca sin escuchas registradas antes del lunes, a las 00:00 UTC.',
    empty:
      'Ya escuchaste todas las canciones disponibles. Las nuevas incorporaciones también entran en la selección.',
  },
  forgotten: {
    title: 'Olvidadas hace meses',
    icon: History,
    detail: '90 días sin reproducir',
    hint: 'Tus canciones con al menos 90 días sin escuchar, empezando por las que llevan más tiempo.',
    empty:
      'Surko registra tus escuchas desde la versión 0.8. Las canciones aparecerán cuando pasen 90 días sin volver a escucharlas.',
  },
  millennial: {
    title: 'Tus favoritas de los 2000',
    icon: Star,
    detail: 'De 2000 a 2009',
    hint: 'Canciones que marcaste con una estrella y tienen un año entre 2000 y 2009 en sus etiquetas.',
    empty:
      'Marca con una estrella canciones de 2000 a 2009. Puedes comprobar el año en Audio.',
  },
  untagged: {
    title: 'Sin género',
    icon: Tags,
    detail: 'Revisar etiquetas',
    hint: 'Corrige el campo GENRE con un editor de etiquetas y vuelve a escanear la biblioteca. Surko lee los originales en modo de solo lectura.',
    empty: 'Todas las canciones disponibles tienen una etiqueta de género.',
  },
}
export type Smart = keyof typeof smartLists
export function SmartLists({ open }: { open: (kind: Smart) => void }) {
  return (
    <section className="smart">
      <div className="smart-title">
        <h2>Listas inteligentes</h2>
        <button onClick={() => open('untagged')}>
          <Tags />
          Sin género
          <ChevronRight />
        </button>
      </div>
      <div className="smart-grid">
        {(['daily', 'weekly', 'forgotten', 'millennial'] as const).map(
          (kind) => {
            const { title, detail, icon: Icon } = smartLists[kind]
            return (
              <button
                key={kind}
                className={'smart-card ' + kind}
                onClick={() => open(kind)}
                aria-label={title}
              >
                <span>
                  <Icon />
                </span>
                <div>
                  <b>{title}</b>
                  <small>{detail}</small>
                </div>
                <ChevronRight />
              </button>
            )
          },
        )}
      </div>
    </section>
  )
}

export function DailyMix({
  p,
  openQueue,
  revision,
}: {
  p: StreamPlayer
  openQueue: () => void
  revision?: number
}) {
  const [tracks, setTracks] = useState<Track[]>([])
  useEffect(() => {
    const ac = new AbortController()
    let timer: number
    async function update() {
      try {
        const data: { items: Row[] } = await (
          await api('tracks?smart=daily', { signal: ac.signal })
        ).json()
        if (!ac.signal.aborted) setTracks(data.items.map(fromRow))
      } catch {
        if (!ac.signal.aborted) setTracks([])
      }
      if (!ac.signal.aborted)
        timer = window.setTimeout(
          update,
          86400000 - (Date.now() % 86400000) + 1000,
        )
    }
    void update()
    return () => {
      ac.abort()
      window.clearTimeout(timer)
    }
  }, [revision])
  if (!tracks.length) return null
  const artists = [...new Set(tracks.map((t) => t.artist))]
  const art = [
    ...new Map(
      tracks.map((t) => [JSON.stringify([t.album, t.remote?.album_artist]), t]),
    ).values(),
  ]
  return (
    <button
      className="daily-banner"
      aria-label="Reproducir tu mix diario"
      onClick={() => {
        p.queue(tracks, 0, smartLists.daily.title)
        openQueue()
      }}
    >
      <span className="daily-art" aria-hidden="true">
        {art.slice(0, art.length >= 4 ? 4 : 1).map((t) => (
          <Artwork key={t.remote!.id} t={t} small />
        ))}
      </span>
      <span className="daily-text">
        <strong>{smartLists.daily.title}</strong>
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
