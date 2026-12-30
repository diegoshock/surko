import { Fragment, useMemo, useState, useRef, useEffect } from 'react'
import {
  AudioLines,
  ListFilter,
  Ellipsis,
  ChevronLeft,
  ChevronRight,
  Disc3,
  Check,
  Plus,
  ListMusic,
  Shuffle,
  Star,
  Play,
  RefreshCw,
  Search,
  X,
} from 'lucide-react'
import { type LibraryScan, missingText, ScanIssues } from './scan'
import { ListeningRows } from './activity'
import {
  Discovery,
  Portrait,
  albumPage,
  artistPage,
  type Explore,
  type Destination,
  type SongList,
} from './discovery'
import { Resume } from './resume'
import { EditList } from './edit-list'
import { Refine, defaults } from './refine'
import { TrackWindow } from './track-window'
import { SongActions } from './queue'
import { DailyMix, SmartLists, smartLists, type Smart } from './smart'
import { Mixes } from './mixes'
import { useAccount } from './accounts'
import { Artwork } from './art'
import {
  api,
  fromRow,
  hosted,
  queueLimit,
  StreamPlayer,
  type Row,
} from './stream'
import type { Player } from './player'
import type { Track } from './music'

interface Page {
  items: Row[]
  songs: number
  total: number
  albums: number
  artists: number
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
  explore,
  p,
  openQueue,
  now,
  library,
  scan,
}: {
  explore: Explore
  scan: LibraryScan
  p: Player
  openQueue: () => void
  now: () => void
  library: () => void
}) {
  const [recent, show] = useState<Track[]>(hosted ? [] : p.tracks)
  const [failed, fail] = useState(false)
  const busy = scan.busy
  useEffect(() => {
    if (!hosted) return
    const ac = new AbortController()
    const { signal } = ac
    api('tracks?view=recent', { signal })
      .then((r) => r.json())
      .then((data: Page) => {
        if (signal.aborted) return
        show(data.items.slice(0, 13).map(fromRow))
        fail(false)
      })
      .catch(() => {
        if (!signal.aborted) fail(true)
      })
    return () => ac.abort()
  }, [scan.info?.revision, scan.info?.busy])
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
      {p instanceof StreamPlayer && (
        <Resume p={p} openQueue={openQueue} revision={scan.info?.revision} />
      )}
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
              : 'Revisa la ruta de /music en Unraid y vuelve a escanear la biblioteca.'}
          </p>
          <button className="action" onClick={library}>
            Abrir biblioteca
          </button>
        </div>
      )}
      {p instanceof StreamPlayer && (
        <>
          {feature && (
            <DailyMix
              p={p}
              openQueue={openQueue}
              revision={scan.info?.revision}
            />
          )}
          <ListeningRows p={p} now={now} revision={scan.info?.revision} />
        </>
      )}
      {recent.length > 0 && (
        <>
          <h2>{hosted ? 'Recién añadidos' : 'Álbumes de muestra'}</h2>
          <div className="tiles">
            {recent.map((t, i) => (
              <button
                key={i}
                onClick={() => (t.remote ? explore(albumPage(t)) : play(t))}
              >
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

// A new footer is mounted for each offset. Only one request may append to it.
function MoreSongs({
  params,
  count,
  total,
  append,
}: {
  params: string
  count: number
  total: number
  append: (page: Page) => void
}) {
  const marker = useRef<HTMLDivElement>(null)
  const [state, set] = useState<'ready' | 'loading' | 'failed'>('ready')
  const request = useRef<AbortController>()
  async function load() {
    if (request.current || count >= total) return
    const ac = new AbortController()
    request.current = ac
    set('loading')
    try {
      const page: Page = await (
        await api('tracks?' + params + '&offset=' + count, {
          signal: ac.signal,
        })
      ).json()
      if (!ac.signal.aborted) append(page)
    } catch {
      if (!ac.signal.aborted) {
        request.current = undefined
        set('failed')
      }
    }
  }
  useEffect(() => {
    if (count >= total || !window.IntersectionObserver) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          observer.disconnect()
          void load()
        }
      },
      { rootMargin: '0px 0px 600px' },
    )
    observer.observe(marker.current!)
    return () => observer.disconnect()
  }, [])
  useEffect(() => () => request.current?.abort(), [])
  return (
    <div className="pagination more-songs" ref={marker}>
      <span role="status">
        {count} de {total} canciones
      </span>
      {count < total && (
        <button
          className="filter"
          onClick={load}
          disabled={state === 'loading'}
        >
          {state === 'failed'
            ? 'Reintentar'
            : state === 'loading'
              ? 'Cargando…'
              : 'Cargar más'}
        </button>
      )}
    </div>
  )
}

export function Catalog({
  explore,
  detail,
  back,
  p,
  openQueue,
  now,
  visible,
  searching,
  query,
  search,
  scan,
}: {
  explore: Explore
  detail?: Destination
  back: () => void
  scan: LibraryScan
  p: StreamPlayer
  openQueue: () => void
  now: () => void
  visible: boolean
  searching: boolean
  query: string
  search: (value: string) => void
}) {
  const { user } = useAccount()
  const [view, setView] = useState<'tracks' | 'artists' | 'albums' | 'lists'>(
    'tracks',
  )
  const [smart, setSmart] = useState<Smart>()
  const [playlist, setPlaylist] = useState<string>()
  const pageSize = playlist ? 300 : 60
  const [queued, setQueued] = useState<{ message: string }>()
  useEffect(() => {
    if (!queued) return
    const timer = window.setTimeout(() => setQueued(undefined), 3600)
    return () => window.clearTimeout(timer)
  }, [queued])
  const [lists, setLists] = useState<Playlist[]>([])
  const [expanded, expand] = useState(false)
  const [selectionFilters, refine] = useState(defaults)
  const active =
    selectionFilters.genre !== '*' ||
    !!selectionFilters.format ||
    !!selectionFilters.year ||
    selectionFilters.sort !== 'library'
  const [favorites, filter] = useState(false)
  const [offset, go] = useState(0)
  const { info, busy, rescan } = scan
  const [options, setOptions] = useState<Track>()
  const [listTrack, setListTrack] = useState<Track>()
  const [results, show] = useState<Page>()
  const [songs, setSongs] = useState<Track[]>([])
  const [load, refresh] = useState(0)
  const [error, notify] = useState('')
  const [pending, wait] = useState(true)
  const params = new URLSearchParams({
    view,
    q: query,
    favorites: String(favorites),
  })
  if (view === 'tracks') {
    const { genre, format, year, sort } = selectionFilters
    if (genre !== '*') params.set('genre', genre.slice(1))
    if (format) params.set('format', format)
    if (year) params.set('year', year)
    if (sort !== 'library') params.set('sort', sort)
  }
  if (smart) params.set('smart', smart)
  if (playlist) params.set('playlist', playlist)
  const scope = params.toString()
  const selection = JSON.stringify([scope, load, info?.revision, info?.busy])
  const loaded = useRef<string>()
  const playback = useRef<AbortController>()
  const [starting, start] = useState(false)
  const [changed, repaint] = useState(0)
  useEffect(() => {
    start(false)
    return () => playback.current?.abort()
  }, [selection, visible, detail])
  function browse(next: typeof view) {
    if (view !== next) setSongs([])
    refine(defaults)
    expand(false)
    setPlaylist(undefined)
    setSmart(undefined)
    setView(next)
    go(0)
  }
  useEffect(() => {
    if (searching) {
      browse('tracks')
      filter(false)
    }
  }, [searching])
  useEffect(() => {
    go(0)
    if (searching && query && view === 'lists') browse('tracks')
  }, [query])
  useEffect(() => {
    if (!visible) {
      loaded.current = undefined
      return
    }
    if (detail || (view === 'tracks' && loaded.current === selection)) return
    loaded.current = undefined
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
          const data: Page = await (
            await api('tracks?' + scope + '&offset=' + offset, {
              signal: ac.signal,
            })
          ).json()
          if (ac.signal.aborted) return
          if (offset && offset >= data.total) {
            go(0)
            return
          }
          loaded.current = selection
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
  }, [visible, detail, selection, offset])
  const source = smart ? smartLists[smart].title : playlist || ''
  const queryActive = !!(playlist || favorites || query || active)
  async function play(i: number, shuffle = false) {
    if (pending || loaded.current !== selection || !songs[i]) return
    playback.current?.abort()
    if (
      !shuffle &&
      songs.length === results?.total &&
      songs.length <= queueLimit
    ) {
      p.repeat = false
      p.queue(songs, i, source)
      now()
      return
    }
    const ac = new AbortController()
    playback.current = ac
    start(true)
    notify('')
    try {
      const offset = i >= queueLimit ? i : 0
      const mode = shuffle ? 'shuffle' : 'ordered'
      const data: Page = await (
        await api(
          'tracks?' + scope + '&playback=' + mode + '&offset=' + offset,
          { signal: ac.signal },
        )
      ).json()
      if (ac.signal.aborted) return
      const index = shuffle
        ? 0
        : data.items.findIndex((t) => t.id === songs[i].remote!.id)
      if (index < 0 || !data.items.length) throw Error()
      p.repeat = false
      p.queue(data.items.map(fromRow), index, source)
      now()
    } catch {
      if (!ac.signal.aborted)
        notify('No se pudo preparar la cola. Vuelve a intentarlo.')
    } finally {
      if (!ac.signal.aborted) start(false)
    }
  }
  const amountPlays = (count: number) =>
    count === 1
      ? '1 reproducción'
      : count.toLocaleString('es-ES') + ' reproducciones'
  function renderRows({ tracks, source, counts, album }: SongList) {
    const multidisc = album && tracks.some((t) => t.remote!.disc > 1)
    function row(i: number) {
      const song = tracks[i]
      const t = song.remote!
      const selected = p.track.remote?.id === t.id
      return (
        <Fragment key={t.id}>
          {album && multidisc && t.disc !== tracks[i - 1]?.remote?.disc && (
            <h3 className="disc-number">
              <Disc3 />
              Disco {t.disc}
            </h3>
          )}
          <div className={'track-row' + (selected ? ' chosen' : '')}>
            <button
              className="song"
              onClick={() => {
                if (!detail) return void play(i)
                p.repeat = false
                p.queue(tracks, i, source)
                now()
              }}
            >
              {album ? (
                <span className="track-number">{t.number || i + 1}</span>
              ) : (
                <Artwork t={song} small />
              )}
              <div>
                <b>{song.title}</b>
                <p>{counts ? amountPlays(counts[i]) : song.artist}</p>
              </div>
              {selected && <AudioLines />}
            </button>
            <button
              className="album"
              title={
                album ? 'Ver artista ' + song.artist : 'Ver álbum ' + song.album
              }
              onClick={() =>
                explore(album ? artistPage(song.artist) : albumPage(song))
              }
            >
              {album ? song.artist : song.album}
            </button>
            <span className="format" title={quality(song)}>
              {album
                ? quality(song)
                : t.format +
                  (t.bits && t.bits > 16 ? ' · ' + t.bits + ' bits' : '')}
            </span>
            <time>{formatTime(song.length)}</time>
            <button
              className="tool"
              aria-label={
                (t.favorite ? 'Quitar de favoritos ' : 'Añadir a favoritos ') +
                song.title
              }
              aria-pressed={t.favorite}
              onClick={async () => {
                await setFavorite(p, song)
                repaint((n) => n + 1)
                if (favorites || smart === 'millennial') refresh((n) => n + 1)
              }}
            >
              <Star fill={t.favorite ? 'currentColor' : 'none'} />
            </button>
            <button
              className="song-more"
              disabled={!detail && pending}
              aria-label={'Opciones de ' + song.title}
              onClick={() => setOptions(song)}
            >
              <Ellipsis />
            </button>
          </div>
        </Fragment>
      )
    }
    return (
      <div aria-busy={!detail && pending} className="catalog-list">
        {!detail && (
          <div className="track-row labels">
            <span>Canción</span>
            <span>Álbum</span>
            <span>Formato</span>
            <span>Duración</span>
          </div>
        )}
        {detail ? (
          tracks.map((_, i) => row(i))
        ) : (
          <TrackWindow count={tracks.length} row={row} />
        )}
      </div>
    )
  }
  // The playback clock redraws the app several times per second.
  const list = useMemo(
    () =>
      visible && !detail && view === 'tracks'
        ? renderRows({ tracks: songs, source })
        : null,
    [
      visible,
      detail,
      view,
      songs,
      source,
      selection,
      pending,
      changed,
      p.track.remote?.id,
      results,
    ],
  )
  if (!visible) return null
  const fmt = (n: number) => n.toLocaleString('es-ES')
  return (
    <section className="catalog">
      {queued && (
        <div role="status" className="queued-notice">
          {queued.message}
          <button
            onClick={() => {
              setQueued(undefined)
              openQueue()
            }}
          >
            Ver cola <ChevronRight />
          </button>
        </div>
      )}
      {options && (
        <SongActions
          explore={explore}
          p={p}
          track={options}
          added={(next) =>
            setQueued({ message: next ? 'Suena después' : 'En la cola' })
          }
          close={() => setOptions(undefined)}
          openQueue={openQueue}
          lists={() => {
            setListTrack(options)
            setOptions(undefined)
          }}
        />
      )}
      {listTrack && (
        <PlaylistPicker
          track={listTrack}
          close={() => {
            setListTrack(undefined)
            refresh((n) => n + 1)
          }}
        />
      )}
      {detail && (
        <Discovery
          key={JSON.stringify(detail)}
          dest={detail}
          back={back}
          explore={explore}
          p={p}
          now={now}
          openQueue={openQueue}
          rows={renderRows}
          revision={info?.revision}
        />
      )}
      {/* The loaded artist grid survives profile navigation, including its decoded images. */}
      {(!detail || view === 'artists') && (
        <div hidden={!!detail}>
          <div className="heading">
            <div>
              <h1>
                {(smart && smartLists[smart].title) ||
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
            {user.admin && (
              <button className="scan" onClick={rescan} disabled={busy}>
                <RefreshCw />
                {busy ? 'Escaneando…' : 'Escanear'}
              </button>
            )}
          </div>
          {scan.error && <p role="alert">{scan.error}</p>}
          {info &&
            (busy ||
              (info.skipped > 0 && !info.issues) ||
              info.failed ||
              info.missing > 0) && (
              <p className="report" role="status">
                {info.failed
                  ? 'Escaneo incompleto. Revisa los permisos y el registro. '
                  : ''}
                {busy ? info.visited + ' archivos revisados. ' : ''}
                {!busy && info.missing > 0
                  ? missingText(info.missing) + ' '
                  : ''}
                {info.skipped > 0 &&
                  !info.issues &&
                  'Se omitieron archivos. Consulta al administrador.'}
              </p>
            )}
          {info && user.admin && <ScanIssues info={info} />}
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
              <SmartLists
                open={(kind) => {
                  browse('tracks')
                  search('')
                  filter(false)
                  setSmart(kind)
                }}
              />
              <Mixes
                open={(name) => {
                  browse('tracks')
                  search('')
                  filter(false)
                  setPlaylist(name)
                }}
              />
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
              {error && <p role="alert">{error}</p>}
            </div>
          ) : (
            <>
              <div className="filters">
                {!searching && (
                  <label>
                    <Search />
                    <input
                      type="search"
                      placeholder="Buscar canción, álbum o artista"
                      aria-label="Buscar"
                      value={query}
                      onChange={(e) => search(e.target.value)}
                    />
                  </label>
                )}
                {view === 'tracks' && (
                  <button
                    className="filter refine-toggle"
                    aria-expanded={expanded}
                    aria-controls="refine"
                    aria-label="Filtros y orden"
                    title="Filtros y orden"
                    aria-pressed={active}
                    onClick={() => expand(!expanded)}
                  >
                    <ListFilter />
                    <span>Filtros</span>
                  </button>
                )}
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
                      disabled={!songs.length || pending || starting}
                      onClick={() => void play(0, true)}
                    >
                      <Shuffle />
                      <span>Aleatorio</span>
                    </button>
                    <button
                      className="action"
                      onClick={() => play(0)}
                      disabled={!songs.length || pending || starting}
                      aria-label="Reproducir selección"
                    >
                      <Play fill="currentColor" />
                      <span>{starting ? 'Preparando…' : 'Reproducir'}</span>
                    </button>
                  </>
                )}
              </div>
              {view === 'tracks' && expanded && (
                <Refine
                  value={selectionFilters}
                  change={refine}
                  revision={info?.revision}
                />
              )}
              {smart && <p className="smart-hint">{smartLists[smart].hint}</p>}
              {(playlist || smart) && (
                <div className="list-toolbar">
                  <button className="clear" onClick={() => browse('lists')}>
                    <X /> Volver a listas
                  </button>
                  {playlist && (
                    <EditList
                      key={playlist}
                      name={playlist}
                      done={(name) =>
                        name ? setPlaylist(name) : browse('lists')
                      }
                    />
                  )}
                </div>
              )}
              {error && <p role="alert">{error}</p>}
              {songs.length > 0 ? (
                view !== 'tracks' ? (
                  <div
                    key={view}
                    className={'tiles ' + view}
                    aria-busy={pending}
                  >
                    {songs.map((song) => (
                      <button
                        key={song.remote!.id + ':' + info?.revision}
                        disabled={pending}
                        onClick={() => {
                          explore(
                            view === 'artists'
                              ? artistPage(song.artist)
                              : albumPage(song),
                          )
                        }}
                      >
                        {view === 'artists' ? (
                          <Portrait track={song} name={song.artist} />
                        ) : (
                          <Artwork t={song} small />
                        )}
                        <b>{view === 'artists' ? song.artist : song.album}</b>
                        {view === 'albums' && (
                          <p>{song.remote?.album_artist}</p>
                        )}
                      </button>
                    ))}
                  </div>
                ) : (
                  list
                )
              ) : (
                !pending &&
                !error && (
                  <section className="empty">
                    <Disc3 />
                    <h2>
                      {smart && !query && !favorites
                        ? 'Sin canciones por ahora'
                        : queryActive
                          ? 'Sin coincidencias'
                          : busy
                            ? 'Escaneando tu música'
                            : 'Biblioteca vacía'}
                    </h2>
                    <p>
                      {smart && !query && !favorites
                        ? smartLists[smart].empty
                        : queryActive
                          ? 'Prueba con otro filtro.'
                          : busy
                            ? 'Las pistas aparecerán cuando termine el escaneo.'
                            : user.admin
                              ? 'Comprueba la ruta de /music y sus permisos de lectura. Después pulsa Escanear.'
                              : 'Pide al administrador que revise la biblioteca.'}
                    </p>
                  </section>
                )
              )}
              {results &&
                view === 'tracks' &&
                !pending &&
                loaded.current === selection &&
                results.total > pageSize && (
                  <MoreSongs
                    key={selection + ':' + songs.length + ':' + results.total}
                    params={scope}
                    count={songs.length}
                    total={results.total}
                    append={(page) => {
                      if (loaded.current !== selection) return
                      const ids = new Set(songs.map((t) => t.remote!.id))
                      if (
                        page.total !== results.total ||
                        !page.items.length ||
                        page.items.some((t) => ids.has(t.id))
                      ) {
                        refresh((n) => n + 1)
                        return
                      }
                      setSongs([...songs, ...page.items.map(fromRow)])
                    }}
                  />
                )}
              {results && view !== 'tracks' && results.total > pageSize && (
                <div className="pagination">
                  <button
                    aria-label="Página anterior"
                    disabled={!offset || pending}
                    onClick={() => go(offset - pageSize)}
                  >
                    <ChevronLeft />
                  </button>
                  <span>
                    {offset + 1} – {offset + songs.length} de{' '}
                    {fmt(results.total)}
                  </span>
                  <button
                    aria-label="Página siguiente"
                    disabled={offset + songs.length >= results.total || pending}
                    onClick={() => go(offset + pageSize)}
                  >
                    <ChevronRight />
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  )
}
