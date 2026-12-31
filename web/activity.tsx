import { useEffect, useState } from 'react'
import {
  AudioLines,
  Clock3,
  Disc3,
  History,
  Mic2,
  Music2,
  Play,
  TrendingUp,
} from 'lucide-react'
import { Artwork } from './art'
import { api, fromRow, type Row, type StreamPlayer } from './stream'

type Entry = { track: Row; plays: number; last_play: number }
export type Summary = {
  milliseconds: number
  plays: number
  top: Entry[]
  recent: Entry[]
  artist: Entry | null
  album: Entry | null
}
type Props = {
  p: Pick<StreamPlayer, 'flushTime' | 'queue'> & {
    activity?: (signal: AbortSignal) => Promise<Summary>
  }
  now: () => void
  revision?: number
}
const count = (n: number) => n.toLocaleString('es-ES')
const plays = (n: number) =>
  n === 1 ? '1 reproducción' : count(n) + ' reproducciones'
const timestamp = new Intl.DateTimeFormat('es-ES', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
})

function useActivity({ p, now, revision }: Props) {
  const [data, show] = useState<Summary>()
  const [error, warn] = useState('')
  const [retry, refresh] = useState(0)
  useEffect(() => {
    let ac: AbortController | undefined
    function load() {
      ac?.abort()
      ac = new AbortController()
      const { signal } = ac
      const activity = p.activity
        ? p.activity(signal)
        : api('activity', { signal }).then((r) => r.json())
      activity
        .then((result) => {
          if (!signal.aborted) {
            show(result)
            warn('')
          }
        })
        .catch(() => {
          if (!signal.aborted) warn('No se pudo consultar tu actividad.')
        })
    }
    window.addEventListener('surko-activity', load)
    window.addEventListener('focus', load)
    p.flushTime()
    load()
    return () => {
      ac?.abort()
      window.removeEventListener('surko-activity', load)
      window.removeEventListener('focus', load)
    }
  }, [p, revision, retry])
  function play(entries: Entry[], index: number) {
    p.queue(
      entries.map((e) => fromRow(e.track)),
      index,
    )
    now()
  }
  const status = error ? (
    <p role="alert">
      {error} <button onClick={() => refresh((n) => n + 1)}>Reintentar</button>
    </p>
  ) : !data ? (
    <p role="status">Cargando tu actividad…</p>
  ) : null
  return { data, status, play }
}

export function ListeningRows(props: Props) {
  const { data, status, play } = useActivity(props)
  return (
    <>
      {status}
      <div className="listening-rows">
        {(['top', 'recent'] as const).map((kind) => {
          const top = kind === 'top'
          const entries = data?.[kind] || []
          return (
            <section key={kind} className="listening-panel">
              <h2>
                {top ? <TrendingUp /> : <History />}
                {top ? 'Las más reproducidas' : 'Reproducidas recientemente'}
              </h2>
              {data && !entries.length && (
                <p>
                  {top
                    ? 'Aquí aparecerán las canciones que más escuches.'
                    : 'Reproduce una canción para empezar tu historial.'}
                </p>
              )}
              {entries.map(({ track, plays: n, last_play }, i) => (
                <button
                  key={track.id}
                  onClick={() => play(entries, i)}
                  title={'Reproducir ' + track.title}
                >
                  {top && <span className="rank">{i + 1}</span>}
                  <Artwork t={fromRow(track)} small />
                  <span className="listening-song">
                    <b>{track.title}</b>
                    <small>{track.artist}</small>
                  </span>
                  {top ? (
                    <span
                      className="play-count"
                      aria-label={plays(n)}
                      title={plays(n)}
                    >
                      <Play fill="currentColor" />
                      {count(n)}
                    </span>
                  ) : (
                    <time dateTime={new Date(last_play * 1000).toISOString()}>
                      {timestamp.format(last_play * 1000)}
                    </time>
                  )}
                </button>
              ))}
            </section>
          )
        })}
      </div>
    </>
  )
}

export function Experience(props: Props & { library: () => void }) {
  const { data, status, play } = useActivity(props)
  const minutes = Math.floor((data?.milliseconds ?? 0) / 60000)
  const seconds = Math.floor((data?.milliseconds ?? 0) / 1000) % 60
  return (
    <section className="experience">
      <div className="heading">
        <h1>Tu experiencia musical</h1>
      </div>
      {status}
      {data && (
        <>
          <div className="experience-total">
            <div className="waveform" aria-hidden="true">
              {Array.from({ length: 75 }, (_, i) => (
                <i
                  key={i}
                  style={{
                    height:
                      9 +
                      75 *
                        Math.sin(i / 9) ** 2 *
                        (0.38 + 0.62 * Math.cos(i * 1.6) ** 2) +
                      '%',
                  }}
                />
              ))}
            </div>
            <div>
              <Clock3 />
              Minutos escuchados
            </div>
            <strong>
              {count(minutes)} <small>min {seconds} s</small>
            </strong>
            <p>
              <AudioLines />
              {plays(data.plays)}
            </p>
          </div>
          {data.top.length ? (
            <div className="highlights">
              {(
                [
                  ['Canción principal', Music2, data.top[0], 'song'],
                  ['Artista principal', Mic2, data.artist, 'artist'],
                  ['Álbum principal', Disc3, data.album, 'album'],
                ] as const
              ).map(([label, Icon, entry, kind]) => {
                if (!entry) return null
                const t = entry.track
                const title =
                  kind === 'song'
                    ? t.title
                    : kind === 'artist'
                      ? t.artist
                      : t.album
                const subtitle =
                  kind === 'song'
                    ? t.artist
                    : kind === 'artist'
                      ? 'Última escucha · ' + t.title
                      : t.album_artist
                return (
                  <article key={kind} className={'highlight ' + kind}>
                    <h2>
                      <Icon />
                      {label}
                    </h2>
                    <div className="highlight-body">
                      <button
                        className="highlight-cover"
                        aria-label={'Reproducir ' + t.title + ' · ' + label}
                        title={'Reproducir ' + t.title}
                        onClick={() => play([entry], 0)}
                      >
                        <Artwork t={fromRow(t)} small size={384} />
                        <span>
                          <Play fill="currentColor" />
                        </span>
                      </button>
                      <div className="highlight-info">
                        <h3>{title}</h3>
                        <p>{subtitle}</p>
                        <b>{plays(entry.plays)}</b>
                      </div>
                    </div>
                  </article>
                )
              })}
            </div>
          ) : (
            <div className="empty">
              <Music2 />
              <h2>Empieza con una canción</h2>
              <p>
                Tu canción, artista y álbum principales aparecerán al registrar
                la primera reproducción.
              </p>
              <button className="action" onClick={props.library}>
                Abrir biblioteca
              </button>
            </div>
          )}
          <p className="experience-note">
            Totales de tu cuenta desde la versión 0.9. Los minutos miden el
            tiempo de escucha en la web y en Surko Desktop 1.1 o posterior. Cada
            canción cuenta tras 30 segundos o la mitad de su duración, lo que
            ocurra primero. Los clientes Subsonic que envían escuchas también
            suman reproducciones.
          </p>
        </>
      )}
    </section>
  )
}
