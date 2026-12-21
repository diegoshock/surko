import { useState, useRef, useEffect, memo, type ReactNode } from 'react'
import {
  AudioLines,
  ChevronLeft,
  ChevronRight,
  Disc3,
  Check,
  Plus,
  ListMusic,
  Shuffle,
  Star,
  KeyRound,
  Play,
  RefreshCw,
  Search,
  X,
} from 'lucide-react'
import { Mark, Cover } from './art'
import { api, fromRow, hosted, StreamPlayer, type Row } from './stream'
import type { Player } from './player'
import type { Track } from './music'

export function AccessGate({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(!hosted)
  const [key, setKey] = useState('')
  const [message, notify] = useState('')
  const [busy, wait] = useState(true)
  useEffect(() => {
    if (!hosted) return
    const expire = () => setReady(false)
    window.addEventListener('session-expired', expire)
    api('status')
      .then(() => setReady(true))
      .catch((e) => {
        if (e.message !== '401') notify('No se pudo conectar con Surko.')
      })
      .finally(() => wait(false))
    return () => window.removeEventListener('session-expired', expire)
  }, [])
  if (ready) return children
  return (
    <main className="gate">
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          wait(true)
          try {
            await api('login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ key }),
            })
            setKey('')
            notify('')
            setReady(true)
          } catch (e) {
            notify(
              (e as Error).message === '401'
                ? 'La clave no coincide.'
                : 'No se pudo iniciar sesión.',
            )
          } finally {
            wait(false)
          }
        }}
      >
        <div className="brand">
          <Mark />
          surko
        </div>
        <h1>Tu biblioteca</h1>
        <p>
          Introduce la clave que Surko ha creado en <code>/data/clave.txt</code>{' '}
          en tu servidor.
        </p>
        <label>
          <KeyRound />
          <input
            aria-label="Clave de acceso"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            type="password"
            placeholder="Clave de acceso"
            autoComplete="current-password"
            required
          />
        </label>
        <button disabled={busy} className="action">
          Entrar
        </button>
        {message && <p role="alert">{message}</p>}
      </form>
    </main>
  )
}

// Sample a small copy on-device and preserve enough contrast on the dark UI.
export function sampleColors(image: HTMLImageElement, id: number) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 20
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(image, 0, 0, 20, 20)
  const pixels = ctx.getImageData(0, 0, 20, 20).data
  const rgb = [0, 0, 0]
  let weights = 0
  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b, a] = pixels.subarray(i, i + 4)
    const chroma = Math.max(r, g, b) - Math.min(r, g, b)
    const weight = a * chroma * chroma
    weights += weight
    for (let c = 0; c < 3; c++) rgb[c] += weight * pixels[i + c]
  }
  if (!weights) return undefined
  const sky = rgb.map((v) => Math.round(v / weights))
  const accent = sky.map((v) => Math.round(128 + v * 0.495))
  return {
    id,
    sky: 'rgb(' + sky.join(',') + ')',
    accent: 'rgb(' + accent.join(',') + ')',
  }
}
export const Artwork = memo(function Artwork({
  t,
  small = false,
  palette,
}: {
  t: Track
  small?: boolean
  palette?: (colors: ReturnType<typeof sampleColors>) => void
}) {
  const [missing, setMissing] = useState<number>()
  if (t.remote && missing !== t.remote.id)
    return (
      <img
        onLoad={(e) => palette?.(sampleColors(e.currentTarget, t.remote!.id))}
        alt=""
        className="art"
        loading={small ? 'lazy' : 'eager'}
        src={'/api/tracks/' + t.remote.id + '/cover'}
        onError={() => setMissing(t.remote!.id)}
      />
    )
  return <Cover art={t.art} small={small} />
})

interface Page {
  items: Row[]
  songs: number
  total: number
  albums: number
  artists: number
}
interface Status {
  busy: boolean
  visited: number
  updated: number
  skipped: number
  failed: boolean
  revision: number
}
const formatTime = (seconds: number) =>
  Math.floor(seconds / 60) +
  ':' +
  String(Math.floor(seconds % 60)).padStart(2, '0')
export const quality = (t: Track) => {
  const m = t.remote
  return m
    ? [
        m.format,
        m.bits ? m.bits + ' bits' : '',
        m.hz ? (m.hz / 1000).toLocaleString('es-ES') + ' kHz' : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : 'Archivo local'
}
export async function setFavorite(p: StreamPlayer, t: Track) {
  if (!t.remote) return
  const { id, favorite } = t.remote
  try {
    await api('tracks/' + id + '/favorite', {
      method: 'PUT',
      body: JSON.stringify(!favorite),
      headers: { 'Content-Type': 'application/json' },
    })
    t.remote.favorite = !favorite
    const other = p.tracks.find((song) => song.remote?.id === id)
    if (other?.remote) other.remote.favorite = !favorite
  } catch {
    p.message = 'No se pudo actualizar el favorito.'
  }
  p.redraw()
}

interface Playlist {
  name: string
  count: number
  contains: boolean
}
const listsFor = async (
  id: number,
  signal?: AbortSignal,
): Promise<Playlist[]> =>
  (await api('tracks/' + id + '/playlists', { signal })).json()

export function PlaylistPicker({
  track,
  close,
}: {
  track: Track
  close: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = track.remote!.id
  const [lists, show] = useState<Playlist[]>([])
  const [name, edit] = useState('')
  const [error, notify] = useState('')
  const [pending, wait] = useState(true)
  useEffect(() => {
    ref.current?.showModal()
    const ac = new AbortController()
    listsFor(id, ac.signal)
      .then(show)
      .catch(() => notify('No se pudieron cargar las listas.'))
      .finally(() => wait(false))
    return () => ac.abort()
  }, [id])
  async function change(name: string, add: boolean) {
    if (!name.trim() || pending) return
    wait(true)
    try {
      await api('tracks/' + id + '/playlists', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, add }),
      })
      edit('')
      show(await listsFor(id))
      notify('')
    } catch {
      notify('No se pudo actualizar la lista.')
    } finally {
      wait(false)
    }
  }
  return (
    <dialog className="picker" ref={ref} onClose={close}>
      <div className="heading">
        <h2>Mis listas</h2>
        <button aria-label="Cerrar" onClick={close}>
          <X />
        </button>
      </div>
      <p>{track.title}</p>
      <form
        className="filters"
        onSubmit={(e) => {
          e.preventDefault()
          void change(name, true)
        }}
      >
        <label>
          <input
            value={name}
            onChange={(e) => edit(e.target.value)}
            placeholder="Nueva lista"
            aria-label="Nombre de lista"
            maxLength={80}
            required
          />
        </label>
        <button className="action" disabled={pending || !name.trim()}>
          Añadir
        </button>
      </form>
      {lists.map((l) => (
        <button
          className="playlist"
          key={l.name}
          disabled={pending}
          aria-pressed={l.contains}
          onClick={() => change(l.name, !l.contains)}
        >
          {l.contains ? <Check /> : <Plus />}
          {l.name}
          <small>{l.count}</small>
        </button>
      ))}
      {error && <p role="alert">{error}</p>}
    </dialog>
  )
}

export function Home({
  p,
  now,
  library,
}: {
  p: Player
  now: () => void
  library: () => void
}) {
  const [recent, show] = useState<Track[]>(hosted ? [] : p.tracks)
  const [busy, scan] = useState(hosted)
  const [failed, fail] = useState(false)
  useEffect(() => {
    if (!hosted) return
    const ac = new AbortController()
    const { signal } = ac
    let timer: number
    async function load() {
      try {
        const status: Status = await (await api('status', { signal })).json()
        const data: Page = await (
          await api('tracks?view=recent', { signal })
        ).json()
        if (signal.aborted) return
        show(data.items.slice(0, 13).map(fromRow))
        scan(status.busy)
        if (status.busy) timer = window.setTimeout(load, 1800)
      } catch {
        if (!signal.aborted) {
          scan(false)
          fail(true)
        }
      }
    }
    load()
    return () => {
      ac.abort()
      clearTimeout(timer)
    }
  }, [])
  async function play(t: Track) {
    if (t === p.track && p.tracks.length) {
      if (!p.playing) void p.play()
      now()
      return
    }
    if (p instanceof StreamPlayer && t.remote) {
      try {
        const params = new URLSearchParams({
          album: t.album,
          album_artist: t.remote.album_artist,
        })
        const data: Page = await (await api('tracks?' + params)).json()
        if (!data.items.length) throw Error()
        p.queue(data.items.map(fromRow), 0)
      } catch {
        p.message = 'No se pudo abrir el álbum.'
        p.redraw()
        return
      }
    } else p.select(p.tracks.indexOf(t))
    now()
  }
  const current = p.tracks.length > 0
  const feature = current ? p.track : recent[0]
  return (
    <section className="home">
      <div className="heading">
        <h1>Inicio</h1>
        <button className="scan" onClick={library}>
          Ver biblioteca <ChevronRight />
        </button>
      </div>
      {feature ? (
        <button className="feature" onClick={() => play(feature)}>
          <Artwork t={feature} />
          <div>
            <span>
              {current
                ? p.playing
                  ? 'Ahora suena'
                  : 'Seguir escuchando'
                : 'Último álbum añadido'}
            </span>
            <strong>{current ? feature.title : feature.album}</strong>
            <p>{feature.artist}</p>
            <span className="action">
              <Play fill="currentColor" />
              {current
                ? p.playing
                  ? 'Ver reproductor'
                  : 'Continuar'
                : 'Reproducir'}
            </span>
          </div>
        </button>
      ) : (
        <div className="empty">
          <Disc3 />
          <h2>
            {failed
              ? 'No se pudo abrir la biblioteca'
              : busy
                ? 'Escaneando tu música'
                : 'Tu música empieza aquí'}
          </h2>
          <p>
            {busy
              ? 'Cuando termine el escaneo aparecerán tus álbumes.'
              : 'Revisa la ruta de /music en Unraid o abre un archivo desde Música local.'}
          </p>
          <button className="action" onClick={library}>
            Abrir biblioteca
          </button>
        </div>
      )}
      {recent.length > 0 && (
        <>
          <h2>{hosted ? 'Recién añadidos' : 'Álbumes de muestra'}</h2>
          <div className="tiles">
            {recent.map((t, i) => (
              <button key={i} onClick={() => play(t)}>
                <Artwork t={t} small />
                <b>{t.album}</b>
                <p>{t.remote?.album_artist || t.artist}</p>
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  )
}

export function Catalog({
  p,
  now,
  visible,
  searching,
}: {
  p: StreamPlayer
  now: () => void
  visible: boolean
  searching: boolean
}) {
  const [view, setView] = useState<'tracks' | 'artists' | 'albums' | 'lists'>(
    'tracks',
  )
  const [artist, setArtist] = useState<string>()
  const [playlist, setPlaylist] = useState<string>()
  const [lists, setLists] = useState<Playlist[]>([])
  const [query, search] = useState('')
  const [favorites, filter] = useState(false)
  const [offset, go] = useState(0)
  const [album, focus] = useState<Track>()
  const [info, update] = useState<Status>()
  const [results, show] = useState<Page>()
  const [songs, setSongs] = useState<Track[]>([])
  const [load, refresh] = useState(0)
  const [error, notify] = useState('')
  const [pending, wait] = useState(true)
  const [scanning, scan] = useState(false)
  const [scanID, reset] = useState(0)
  useEffect(() => {
    if (!visible) return
    let stopped = false,
      timer: number
    async function poll() {
      let delay = 15000
      try {
        const status: Status = await (await api('status')).json()
        if (stopped) return
        update(status)
        if (status.busy) delay = 1200
      } catch {
        if (!stopped) notify('Se perdió la conexión con el servidor.')
      }
      if (!stopped) timer = window.setTimeout(poll, delay)
    }
    poll()
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [scanID, visible])
  function browse(next: typeof view) {
    focus(undefined)
    setArtist(undefined)
    setPlaylist(undefined)
    setView(next)
    go(0)
  }
  useEffect(() => {
    if (searching) {
      browse('tracks')
      filter(false)
      search('')
    }
  }, [searching])
  useEffect(() => {
    if (!visible) return
    const ac = new AbortController()
    wait(true)
    const timer = window.setTimeout(
      async () => {
        try {
          if (view === 'lists') {
            const data = await listsFor(0, ac.signal)
            if (!ac.signal.aborted) {
              setLists(data)
              show(undefined)
              setSongs([])
              notify('')
            }
            return
          }
          const params = new URLSearchParams({
            view,
            q: query,
            offset: String(offset),
            favorites: String(favorites),
          })
          if (playlist) params.set('playlist', playlist)
          if (artist) params.set('artist', artist)
          if (album?.remote) {
            params.set('album', album.album)
            params.set('album_artist', album.remote.album_artist)
          }
          const data: Page = await (
            await api('tracks?' + params, { signal: ac.signal })
          ).json()
          if (ac.signal.aborted) return
          if (offset && offset >= data.total) {
            go(0)
            return
          }
          show(data)
          setSongs(data.items.map(fromRow))
          notify('')
        } catch {
          if (!ac.signal.aborted) notify('No se pudo cargar el catálogo.')
        } finally {
          if (!ac.signal.aborted) wait(false)
        }
      },
      query ? 240 : 20,
    )
    return () => {
      window.clearTimeout(timer)
      ac.abort()
    }
  }, [
    visible,
    load,
    view,
    artist,
    playlist,
    query,
    album,
    favorites,
    offset,
    info?.revision,
    info?.busy,
  ])
  if (!visible) return null
  const busy = info?.busy || scanning
  const rescan = async () => {
    scan(true)
    try {
      await api('scan', { method: 'POST' })
      reset((n) => n + 1)
    } catch (err) {
      if ((err as Error).message !== '409')
        notify('No se pudo iniciar el escaneo.')
      reset((n) => n + 1)
    } finally {
      scan(false)
    }
  }
  const play = (i: number) => {
    p.queue(songs, i)
    now()
  }
  const queryActive = !!(album || artist || playlist || favorites || query)
  const shuffle = () => {
    const queue = [...songs]
    for (let n = queue.length - 1; n > 0; n--) {
      const j = Math.floor(Math.random() * (n + 1))
      ;[queue[n], queue[j]] = [queue[j], queue[n]]
    }
    p.queue(queue, 0)
    now()
  }
  const fmt = (n: number) => n.toLocaleString('es-ES')
  return (
    <section className="catalog">
      <div className="heading">
        <div>
          <h1>
            {album?.album ||
              artist ||
              playlist ||
              (searching ? 'Buscar' : 'Biblioteca')}
          </h1>
          <p>
            {results
              ? fmt(results.songs) +
                (results.songs === 1 ? ' pista · ' : ' pistas · ') +
                fmt(results.albums) +
                (results.albums === 1 ? ' álbum · ' : ' álbumes · ') +
                fmt(results.artists) +
                (results.artists === 1 ? ' artista' : ' artistas')
              : view === 'lists'
                ? 'Tus listas de reproducción'
                : 'Leyendo catálogo…'}
          </p>
        </div>
        <button className="scan" onClick={rescan} disabled={busy}>
          <RefreshCw />
          {busy ? 'Escaneando…' : 'Escanear'}
        </button>
      </div>
      {info && (busy || info.skipped > 0 || info.failed) && (
        <p className="report" role="status">
          {info.failed
            ? 'Escaneo incompleto. Revisa los permisos y el registro. '
            : ''}
          {busy ? info.visited + ' archivos revisados. ' : ''}
          {info.skipped
            ? (info.skipped === 1
                ? 'Se omitió un elemento.'
                : 'Se omitieron ' + info.skipped + ' elementos.') +
              ' Consulta el registro del contenedor.'
            : ''}
        </p>
      )}
      <div className="segments">
        {(
          [
            ['tracks', 'Canciones'],
            ['artists', 'Artistas'],
            ['albums', 'Álbumes'],
            ['lists', 'Listas'],
          ] as const
        ).map(([v, label]) => (
          <button
            key={v}
            aria-pressed={view === v}
            onClick={() => {
              browse(v)
              search('')
              filter(false)
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {view === 'lists' ? (
        <div>
          {lists.map((l) => (
            <button
              className="playlist"
              key={l.name}
              onClick={() => {
                browse('tracks')
                setPlaylist(l.name)
              }}
            >
              <ListMusic />
              {l.name}
              <small>{l.count}</small>
              <ChevronRight />
            </button>
          ))}
          {!lists.length && !pending && (
            <div className="empty">
              <ListMusic />
              <h2>Crea tu primera lista</h2>
              <p>
                Abre el menú de una canción en el reproductor y elige «Añadir a
                una lista».
              </p>
            </div>
          )}
          {error && <p role="alert">{error}</p>}
        </div>
      ) : (
        <>
          <div className="filters">
            <label>
              <Search />
              <input
                type="search"
                placeholder="Buscar canción, álbum o artista"
                aria-label="Buscar"
                value={query}
                onChange={(e) => {
                  search(e.target.value)
                  go(0)
                }}
              />
            </label>
            <button
              aria-pressed={favorites}
              onClick={() => {
                filter(!favorites)
                go(0)
              }}
              aria-label="Solo favoritos"
              className="filter"
            >
              <Star fill={favorites ? 'currentColor' : 'none'} />
              <span>Favoritos</span>
            </button>
            {view === 'tracks' && (
              <>
                <button
                  className="filter"
                  aria-label="Reproducir selección en aleatorio"
                  disabled={!songs.length || pending}
                  onClick={shuffle}
                >
                  <Shuffle />
                  <span>Aleatorio</span>
                </button>
                <button
                  className="action"
                  onClick={() => play(0)}
                  disabled={!songs.length || pending}
                  aria-label="Reproducir selección"
                >
                  <Play fill="currentColor" />
                  <span>
                    {results && results.total > 60
                      ? 'Reproducir página'
                      : 'Reproducir'}
                  </span>
                </button>
              </>
            )}
          </div>
          {(album || artist || playlist) && (
            <button
              className="clear"
              onClick={() =>
                browse(playlist ? 'lists' : artist ? 'artists' : 'albums')
              }
            >
              <X /> Volver a{' '}
              {playlist ? 'listas' : artist ? 'artistas' : 'álbumes'}
            </button>
          )}
          {error && <p role="alert">{error}</p>}
          {songs.length > 0 ? (
            view !== 'tracks' ? (
              <div className={'tiles ' + view} aria-busy={pending}>
                {songs.map((song) => (
                  <button
                    key={song.remote!.id}
                    disabled={pending}
                    onClick={() => {
                      browse('tracks')
                      search('')
                      if (view === 'artists') setArtist(song.artist)
                      else focus(song)
                    }}
                  >
                    <Artwork t={song} small />
                    <b>{view === 'artists' ? song.artist : song.album}</b>
                    {view === 'albums' && <p>{song.remote?.album_artist}</p>}
                  </button>
                ))}
              </div>
            ) : (
              <div aria-busy={pending} className="catalog-list">
                <div className="track-row labels">
                  <span>Canción</span>
                  <span>Álbum</span>
                  <span>Formato</span>
                  <span>Duración</span>
                </div>
                {songs.map((song, i) => {
                  const t = song.remote!
                  const selected = p.track.remote?.id === t.id
                  return (
                    <div
                      className={'track-row' + (selected ? ' chosen' : '')}
                      key={t.id}
                    >
                      <button className="song" onClick={() => play(i)}>
                        <Artwork t={song} small />
                        <div>
                          <b>{song.title}</b>
                          <p>{song.artist}</p>
                        </div>
                        {selected && <AudioLines />}
                      </button>
                      <button
                        className="album"
                        title={'Ver álbum ' + song.album}
                        onClick={() => {
                          browse('tracks')
                          focus(song)
                          search('')
                          filter(false)
                          go(0)
                        }}
                      >
                        {song.album}
                      </button>
                      <span className="format" title={quality(song)}>
                        {t.format}
                        {t.bits && t.bits > 16 ? ' · ' + t.bits + ' bits' : ''}
                      </span>
                      <time>{formatTime(song.length)}</time>
                      <button
                        className="tool"
                        aria-label={
                          (t.favorite
                            ? 'Quitar de favoritos '
                            : 'Añadir a favoritos ') + song.title
                        }
                        aria-pressed={t.favorite}
                        onClick={async () => {
                          await setFavorite(p, song)
                          if (favorites) refresh((n) => n + 1)
                        }}
                      >
                        <Star fill={t.favorite ? 'currentColor' : 'none'} />
                      </button>
                    </div>
                  )
                })}
              </div>
            )
          ) : (
            !pending &&
            !error && (
              <section className="empty">
                <Disc3 />
                <h2>
                  {queryActive
                    ? 'Sin coincidencias'
                    : busy
                      ? 'Escaneando tu música'
                      : 'Biblioteca vacía'}
                </h2>
                <p>
                  {queryActive
                    ? 'Prueba con otro filtro.'
                    : busy
                      ? 'Las pistas aparecerán cuando termine el escaneo.'
                      : 'Comprueba la ruta de /music y sus permisos de lectura. Después pulsa Escanear.'}
                </p>
              </section>
            )
          )}
          {results && results.total > 60 && (
            <div className="pagination">
              <button
                aria-label="Página anterior"
                disabled={!offset || pending}
                onClick={() => go(offset - 60)}
              >
                <ChevronLeft />
              </button>
              <span>
                {offset + 1} – {offset + songs.length} de {fmt(results.total)}
              </span>
              <button
                aria-label="Página siguiente"
                disabled={offset + songs.length >= results.total || pending}
                onClick={() => go(offset + 60)}
              >
                <ChevronRight />
              </button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
