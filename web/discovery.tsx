import {
  useEffect,
  useLayoutEffect,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Disc3,
  Mic2,
  Play,
  Radio,
  Shuffle,
} from 'lucide-react'
import { Artwork, Cover, ArtRevision } from './art'
import { api, fromRow, type Row, type StreamPlayer } from './stream'
import type { Track } from './music'

export type Destination =
  | { kind: 'artist'; name: string }
  | { kind: 'album'; name: string; by: string }
export const artistPage = (name: string): Destination => ({
  kind: 'artist',
  name,
})
export const albumPage = (track: Track): Destination => ({
  kind: 'album',
  name: track.album,
  by: track.remote!.album_artist,
})
export type Explore = (dest: Destination) => void
export type SongList = {
  tracks: Track[]
  source: string
  counts?: number[]
  album?: boolean
}
type Profile = {
  count: number
  genres: string[]
  albums: { track: Row; year: number | null }[]
  related: { name: string; track: Row }[]
  top: { track: Row; plays: number }[]
}
type Album = { items: Row[]; total: number }
type Data = {
  tracks: Track[]
  total: number
  profile?: Profile
  counts?: number[]
}
const amount = (n: number, one: string, many: string) =>
  n.toLocaleString('es-ES') + ' ' + (n === 1 ? one : many)
const lengthLabel = (s: number) =>
  s < 60
    ? Math.round(s) + ' s'
    : (s >= 3600 ? Math.floor(s / 3600) + ' h ' : '') +
      Math.floor((s % 3600) / 60) +
      ' min'
const distinct = (items: (string | null)[]) =>
  Array.from(new Set(items.filter(Boolean)))
const formats = (tracks: Track[]) =>
  distinct(tracks.map((t) => t.remote!.format)).join(' · ')
function albumInfo(tracks: Track[]) {
  const genres = distinct(
    tracks.flatMap((t) => t.remote!.genre?.split('; ') || []),
  ).slice(0, 3)
  const years = tracks.flatMap((t) => (t.remote?.year ? [t.remote.year] : []))
  const richest = tracks.reduce((a, b) =>
    (a.remote!.bits || 0) > (b.remote!.bits || 0) ||
    (a.remote!.bits === b.remote!.bits &&
      (a.remote!.hz || 0) > (b.remote!.hz || 0))
      ? a
      : b,
  ).remote!
  const quality = [
    richest.bits && richest.bits + ' bits',
    richest.hz && (richest.hz / 1000).toLocaleString('es-ES') + ' kHz',
  ]
    .filter(Boolean)
    .join(' / ')
  return {
    genres,
    year: years.length ? Math.max(...years) : null,
    quality:
      quality &&
      (tracks.some(
        (t) => t.remote!.hz !== richest.hz || t.remote!.bits !== richest.bits,
      )
        ? 'Hasta '
        : '') + quality,
  }
}

type Biography = {
  text: string
  link: string
  language: string
  image?: string
  credit?: string
}
function useBiography(enabled: boolean, name: string, id?: number) {
  const [entry, set] = useState<Biography | null>()
  const [failed, fail] = useState(false)
  useEffect(() => {
    set(undefined)
    fail(false)
    if (!enabled || !id) return
    const ac = new AbortController()
    api('artist/info', {
      signal: ac.signal,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, id }),
    })
      .then((r) => r.json())
      .then((data) => {
        if (!ac.signal.aborted) set(data)
      })
      .catch(() => {
        if (!ac.signal.aborted) fail(true)
      })
    return () => ac.abort()
  }, [enabled, name, id])
  return { entry: enabled ? entry : undefined, failed }
}

export function Portrait({
  track,
  name,
  photo,
}: {
  track: Track
  name: string
  photo?: string
}) {
  const [ready, show] = useState<string>()
  const [missing, fail] = useState<string>()
  const revision = useContext(ArtRevision)
  const url =
    '/api/tracks/' +
    track.remote!.id +
    (track.remote!.album_artist === name
      ? '/portrait?fallback=true&'
      : '/cover?') +
    'size=384&rev=' +
    revision
  return (
    <span className="art portrait" aria-hidden="true">
      <span className="portrait-initial">
        {name.trim().slice(0, 1).toUpperCase()}
      </span>
      {missing === url ? (
        <Cover art={track.art} small />
      ) : (
        <img
          className={ready === url ? 'loaded' : ''}
          alt=""
          loading="lazy"
          decoding="async"
          src={url}
          onLoad={() => show(url)}
          onError={() => fail(url)}
        />
      )}
      {photo && (
        <img
          key={photo.slice(-48)}
          alt=""
          src={photo}
          onLoad={(e) => e.currentTarget.classList.add('loaded')}
        />
      )}
    </span>
  )
}
export function Discovery({
  dest,
  back,
  explore,
  p,
  now,
  openQueue,
  rows,
  revision,
}: {
  dest: Destination
  back: () => void
  explore: Explore
  p: StreamPlayer
  now: () => void
  openQueue: () => void
  rows: (list: SongList) => ReactNode
  revision?: number
}) {
  const [data, set] = useState<Data>()
  const [error, warn] = useState('')
  const [busy, wait] = useState(false)
  const [offset, page] = useState(0)
  const [retry, refresh] = useState(0)
  const request = useRef<AbortController>()
  const heading = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    window.scrollTo(0, 0)
    heading.current?.focus({ preventScroll: true })
  }, [dest, offset])
  useEffect(() => {
    const ac = new AbortController()
    const { signal } = ac
    warn('')
    wait(false)
    async function load(): Promise<Data> {
      if (dest.kind === 'artist') {
        const profile: Profile = await (
          await api('artist?' + new URLSearchParams({ name: dest.name }), {
            signal,
          })
        ).json()
        const listened = profile.top.filter((t) => t.plays > 0)
        const picks = listened.length ? listened : profile.top
        return {
          profile,
          tracks: picks.map((t) => fromRow(t.track)),
          total: profile.count,
          counts: listened.length ? listened.map((t) => t.plays) : undefined,
        }
      }
      const album: Album = await (
        await api(
          'tracks?' +
            new URLSearchParams({
              album: dest.name,
              album_artist: dest.by,
              offset: String(offset),
            }),
          { signal },
        )
      ).json()
      if (!album.items.length) throw Error()
      return { tracks: album.items.map(fromRow), total: album.total }
    }
    load()
      .then((result) => {
        if (!signal.aborted) set(result)
      })
      .catch(() => {
        if (!signal.aborted) {
          set(undefined)
          warn('No se pudo abrir la selección. Comprueba que siga disponible.')
        }
      })
    return () => {
      ac.abort()
      request.current?.abort()
    }
  }, [dest, offset, revision, retry])
  async function play(mode: 'radio' | 'play' | 'shuffle') {
    if (!data || busy) return
    const ac = new AbortController()
    request.current = ac
    wait(true)
    warn('')
    try {
      let songs = [...data.tracks]
      if (mode === 'radio') {
        const items: Row[] = await (
          await api(
            'artist/radio?' + new URLSearchParams({ name: dest.name }),
            { signal: ac.signal },
          )
        ).json()
        songs = items.map(fromRow)
      } else {
        const params = new URLSearchParams(
          dest.kind === 'artist'
            ? { artist: dest.name }
            : { album: dest.name, album_artist: dest.by },
        )
        params.set('playback', mode === 'shuffle' ? 'shuffle' : 'ordered')
        const result: Album = await (
          await api('tracks?' + params, { signal: ac.signal })
        ).json()
        songs = result.items.map(fromRow)
      }
      if (ac.signal.aborted) return
      if (!songs.length) throw Error()
      p.repeat = false
      p.queue(songs, 0, mode === 'radio' ? 'Radio de ' + dest.name : dest.name)
      if (mode === 'radio') openQueue()
      else now()
    } catch {
      if (!ac.signal.aborted) warn('No se pudo iniciar la reproducción.')
    } finally {
      if (!ac.signal.aborted) wait(false)
    }
  }
  function turn(n: number) {
    set(undefined)
    page(n)
  }
  const profile = data?.profile
  const tracks = data?.tracks || []
  const hero = profile ? fromRow(profile.albums[0].track) : tracks[0]
  const { entry: bio, failed: offline } = useBiography(
    p.artistInfo,
    dest.name,
    profile ? hero?.remote?.id : undefined,
  )
  const album = data && !profile ? albumInfo(tracks) : undefined
  const genres = profile?.genres || album?.genres || []
  const large = data && data.total > 300
  return (
    <div className="discovery">
      <button className="detail-back" onClick={back}>
        <ChevronLeft />
        Volver
      </button>
      <section className={'detail-hero detail-' + dest.kind}>
        {hero && (
          <div className="detail-sky" aria-hidden="true">
            <Artwork t={hero} small size={384} />
          </div>
        )}
        <div className="detail-art">
          {hero &&
            (profile ? (
              <Portrait
                key={hero.remote!.id}
                track={hero}
                name={dest.name}
                photo={bio?.image}
              />
            ) : (
              <Artwork t={hero} />
            ))}
        </div>
        <div className="detail-info">
          <span className="detail-label">
            {dest.kind === 'artist' ? (
              <>
                <Mic2 />
                Artista
              </>
            ) : (
              <>
                <Disc3 />
                Álbum
              </>
            )}
          </span>
          <h1 ref={heading} tabIndex={-1}>
            {dest.name}
          </h1>
          {dest.kind === 'album' && (
            <button
              className="detail-by"
              onClick={() => explore(artistPage(dest.by))}
            >
              {dest.by} <ChevronRight />
            </button>
          )}
          {data && (
            <>
              <p>
                {[
                  album?.year,
                  profile && amount(profile.albums.length, 'álbum', 'álbumes'),
                  amount(data.total, 'canción', 'canciones'),
                  !profile &&
                    !large &&
                    lengthLabel(tracks.reduce((sum, t) => sum + t.length, 0)),
                  ...genres,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              {album && (
                <div className="detail-quality">
                  {formats(tracks)}
                  {album.quality && ' · ' + album.quality}
                </div>
              )}
              <div className="detail-buttons">
                <button
                  className="action"
                  disabled={busy}
                  onClick={() => void play('play')}
                >
                  <Play fill="currentColor" />
                  {large
                    ? profile
                      ? 'Primeras 300'
                      : 'Reproducir página'
                    : 'Reproducir'}
                </button>
                {profile ? (
                  <button
                    className="detail-glass"
                    disabled={busy}
                    onClick={() => void play('radio')}
                  >
                    <Radio />
                    Radio de artista
                  </button>
                ) : (
                  <button
                    className="detail-glass"
                    disabled={busy}
                    onClick={() => void play('shuffle')}
                  >
                    <Shuffle />
                    Aleatorio
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </section>
      {profile && p.artistInfo && (
        <details className="artist-bio">
          <summary>
            Biografía
            {bio && ' · Wikipedia (' + bio.language.toUpperCase() + ')'}
          </summary>
          {bio ? (
            <>
              <p>{bio.text}</p>
              <a href={bio.link} target="_blank" rel="noreferrer">
                Wikipedia · CC BY-SA
              </a>
              {bio.credit && (
                <a href={bio.credit} target="_blank" rel="noreferrer">
                  Foto y licencia en Commons
                </a>
              )}
            </>
          ) : (
            <p>
              {offline
                ? 'Wikipedia no está disponible.'
                : bio === null
                  ? 'Sin coincidencia musical para este nombre.'
                  : 'Consultando Wikipedia…'}
            </p>
          )}
        </details>
      )}
      {error ? (
        <p role="alert">
          {error}{' '}
          <button className="detail-back" onClick={() => refresh((n) => n + 1)}>
            Reintentar
          </button>
        </p>
      ) : (
        !data && <p role="status">Cargando…</p>
      )}
      {data && (
        <div className={profile ? 'artist-layout' : 'album-layout'}>
          <section className="detail-songs">
            <h2>
              {profile
                ? data.counts
                  ? 'Tus más escuchadas'
                  : 'Para empezar'
                : 'Canciones'}
            </h2>
            {rows({
              tracks,
              counts: data.counts,
              album: !profile,
              source: dest.name,
            })}
            {large && !profile && (
              <div className="pagination">
                <button
                  aria-label="Página anterior"
                  disabled={!offset}
                  onClick={() => turn(offset - 300)}
                >
                  <ChevronLeft />
                </button>
                {offset + 1} – {offset + tracks.length} de {data.total}
                <button
                  aria-label="Página siguiente"
                  disabled={offset + tracks.length >= data.total}
                  onClick={() => turn(offset + 300)}
                >
                  <ChevronRight />
                </button>
              </div>
            )}
          </section>
          {profile && (
            <>
              <section className="discography">
                <h2>Discografía</h2>
                <div className="tiles">
                  {profile.albums.map(({ track, year }) => {
                    const t = fromRow(track)
                    return (
                      <button
                        key={track.id}
                        onClick={() => explore(albumPage(t))}
                      >
                        <Artwork t={t} small size={384} />
                        <b>{track.album}</b>
                        <p>
                          {[
                            year,
                            track.album_artist !== dest.name
                              ? track.album_artist
                              : 'Álbum',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </button>
                    )
                  })}
                </div>
              </section>
              {profile.related.length > 0 && (
                <section className="peers">
                  <h2>Artistas relacionados</h2>
                  <div className="tiles artists">
                    {profile.related.map(({ name, track }) => (
                      <button
                        key={track.id}
                        onClick={() => explore(artistPage(name))}
                      >
                        <Portrait name={name} track={fromRow(track)} />
                        <b>{name}</b>
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
