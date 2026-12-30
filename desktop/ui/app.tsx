import {
  useState,
  useEffect,
  useMemo,
  useCallback,
  useRef,
  memo,
  type CSSProperties,
} from 'react'
import { createRoot } from 'react-dom/client'
import {
  Library,
  AudioLines,
  Play,
  Pause,
  Rewind,
  FastForward,
  Music2,
  ListMusic,
  RefreshCw,
  Search,
  Shuffle,
  Star,
  Volume2,
  VolumeX,
  Quote,
  Settings2,
  Repeat1,
  ChevronLeft,
  X,
  LogOut,
  House,
  ChartNoAxesColumn,
} from 'lucide-react'
import { Mark, sampleColors, CoverUrl } from '../../web/art'
import { PlayerArt, type PlayerFrames } from '../../web/player-art'
import { Connect, request, type Connection } from './connection'

import { Experience } from '../../web/activity'
import { Home, type Album, type SharedPlayer } from './home'
import {
  Artwork,
  media,
  coverUrl,
  fromTrack,
  type Song,
  type Playlist,
} from './model'
import { Playback } from './playback'
import { Lyrics, type Preferences } from './lyrics'

type Catalog = { searchResult3?: { song?: Song[] } }
const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
const format = (song: Song) =>
  [
    song.suffix?.toUpperCase(),
    song.bitDepth && song.bitDepth + ' bits',
    song.samplingRate &&
      (song.samplingRate / 1000).toLocaleString('es') + ' kHz',
  ]
    .filter(Boolean)
    .join(' · ')
const clock = (s: number) =>
  Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0')
const percent = (n: number) => ({ '--value': 100 * n + '%' }) as CSSProperties

// Retain the outgoing artwork until the new image is fully decoded.
function useCover(song?: Song) {
  const [frames, set] = useState<PlayerFrames>([{ key: 'initial', art: 0 }])
  const last = useRef<PlayerFrames>([])
  useEffect(() => {
    if (!song) return
    const ac = new AbortController()
    const art = song.title.length % 4
    async function load() {
      const frame: PlayerFrames[number] = { key: song!.id, art }
      if (song!.coverArt) {
        try {
          const result = await fetch(media('cover', song!.coverArt), {
            signal: ac.signal,
          })
          if (result.ok) {
            const img = new Image()
            img.src = frame.url = URL.createObjectURL(await result.blob())
            await img.decode()
            frame.colors = sampleColors(img, art)
          }
        } catch {
          if (frame.url) URL.revokeObjectURL(frame.url)
          delete frame.url
        }
      }
      if (ac.signal.aborted) {
        if (frame.url) URL.revokeObjectURL(frame.url)
        return
      }
      set((old) =>
        old.at(-1)?.key === frame.key ? [frame] : [old.at(-1)!, frame],
      )
    }
    void load()
    return () => ac.abort()
  }, [song?.id])
  useEffect(() => {
    for (const f of last.current)
      if (f.url && !frames.includes(f)) URL.revokeObjectURL(f.url)
    last.current = frames
    if (frames.length > 1) {
      const t = setTimeout(() => set([frames.at(-1)!]), 650)
      return () => clearTimeout(t)
    }
  }, [frames])
  useEffect(
    () => () =>
      last.current.forEach((f) => f.url && URL.revokeObjectURL(f.url)),
    [],
  )
  return frames
}

const Rows = memo(function Rows({
  songs,
  current,
  start,
}: {
  songs: Song[]
  current?: string
  start: (s: Song[], i: number) => void
}) {
  const [limit, show] = useState(60)
  const next = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!next.current) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) show((n) => n + 60)
      },
      { rootMargin: '420px' },
    )
    observer.observe(next.current)
    return () => observer.disconnect()
  }, [limit, songs])
  return (
    <div className="desk-rows">
      {songs.slice(0, limit).map((song, i) => (
        <button
          className="desk-row"
          key={song.id + '-' + i}
          aria-current={song.id === current || undefined}
          onClick={() => start(songs, i)}
        >
          <Artwork song={song} />
          <div>
            <strong>{song.title}</strong>
            <p>{song.artist}</p>
          </div>
          <span>{song.album}</span>
          <small>{song.suffix?.toUpperCase()}</small>
          {song.id === current ? (
            <AudioLines />
          ) : song.starred ? (
            <Star size={15} fill="currentColor" />
          ) : (
            <i />
          )}
          <time>{clock(song.duration || 0)}</time>
        </button>
      ))}
      {limit < songs.length && (
        <button ref={next} className="more" onClick={() => show(limit + 60)}>
          Cargar más
        </button>
      )}
    </div>
  )
})

function LibraryApp({
  connection,
  leave,
}: {
  connection: Connection
  leave: () => void
}) {
  const { server, extended } = connection
  const [online, setOnline] = useState(connection.online)
  const [savingOnline, setSavingOnline] = useState(false)
  const [preferences] = useState(() => new Map<string, Preferences>())
  const [album, setAlbum] = useState<Album>()
  const source = useRef('')
  const [songs, setSongs] = useState<Song[]>([])
  const [lists, setLists] = useState<Playlist[]>([])
  const [list, selectList] = useState<{ name: string; songs: Song[] }>()
  const [screen, open] = useState<
    'home' | 'library' | 'lists' | 'player' | 'album' | 'experience' | 'search'
  >('home')
  const [panel, tab] = useState<'lyrics' | 'queue'>('lyrics')
  const [query, search] = useState('')
  const [star, filter] = useState(false)
  const [busy, wait] = useState(true)
  const [error, report] = useState('')
  const [playback] = useState(() => new Playback(extended, report))
  const [revision, refresh] = useState(0)
  const [queue, enqueue] = useState<Song[]>([])
  const [index, select] = useState(0)
  const [time, tick] = useState(0)
  const [duration, durationOf] = useState(0)
  const [volume, setVolume] = useState(0.8)
  const [active, playing] = useState(false)
  const [repeat, loop] = useState(false)
  const audio = useRef<HTMLAudioElement>(null)
  const prefs = useRef<HTMLDialogElement>(null)
  const recorded = useRef(false)
  const song = queue[index]
  const frames = useCover(song)
  const colors = frames.at(-1)?.colors
  const currentList =
    screen === 'lists' ? list : screen === 'album' ? album : undefined
  const showSearch = screen === 'search'
  function sync() {
    report('')
    refresh((n) => n + 1)
  }
  function navigate(page: typeof screen) {
    open(page)
    search('')
    filter(false)
    if (page === 'lists') selectList(undefined)
  }
  const showPlayer = useCallback((queue = false) => {
    tab(queue ? 'queue' : 'lyrics')
    open('player')
  }, [])
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [screen])
  async function changeOnline(enabled: boolean) {
    if (savingOnline) return
    setSavingOnline(true)
    try {
      const info = await request<Connection>('surko', {
        action: 'online',
        enabled,
      })
      setOnline(info.online)
      if (!enabled) preferences.clear()
    } catch (e) {
      prefs.current?.close()
      report((e as Error).message)
    } finally {
      setSavingOnline(false)
    }
  }
  const library = currentList?.songs ?? songs
  const matches = useMemo(() => {
    const q = norm(query.trim())
    return library.filter(
      (t) =>
        (!star || t.starred) &&
        (!q || norm([t.title, t.album, t.artist].join(' ')).includes(q)),
    )
  }, [library, query, star])
  useEffect(() => {
    const ac = new AbortController()
    const load = async () => {
      const items = new Map<string, Song>()
      for (let offset = 0; ; ) {
        const data = await request<Catalog>(
          'songs?offset=' + offset,
          undefined,
          ac.signal,
        )
        const batch = data.searchResult3?.song ?? []
        const before = items.size
        for (const t of batch) items.set(String(t.id), t)
        if (!batch.length || items.size === before) break
        offset += batch.length
        if (offset > 100000)
          throw Error('Este catálogo supera el límite de 100.000 canciones.')
      }
      if (ac.signal.aborted) return
      setSongs([...items.values()])
      const result = await request<{ playlists?: { playlist?: Playlist[] } }>(
        'lists',
        undefined,
        ac.signal,
      ).catch(() => null)
      if (!ac.signal.aborted) setLists(result?.playlists?.playlist ?? [])
    }
    wait(true)
    load()
      .catch((e) => {
        if (!ac.signal.aborted) report(e.message)
      })
      .finally(() => {
        if (!ac.signal.aborted) wait(false)
      })
    return () => ac.abort()
  }, [revision])
  useEffect(() => {
    audio.current!.volume = volume
  }, [volume])
  const toggle = () => {
    const a = audio.current!
    if (a.paused) {
      playback.save(a.currentTime, true)
      void a.play().catch(() => report('No se pudo iniciar el audio.'))
    } else a.pause()
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        song &&
        e.code === 'Space' &&
        e.target === document.body &&
        !prefs.current?.open
      ) {
        e.preventDefault()
        toggle()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [song])
  useEffect(() => {
    const a = audio.current!
    const flush = () => playback.stop(a)
    window.addEventListener('pagehide', flush)
    return () => window.removeEventListener('pagehide', flush)
  }, [playback])
  function start(
    items: Song[],
    i: number,
    name = 'Surko Desktop',
    position = 0,
    play = true,
    claim = true,
  ) {
    if (!items.length) return
    const a = audio.current!,
      pos = (i + items.length) % items.length
    if (!a.paused) playback.mark(a)
    source.current = name
    playback.begin(items, pos, position, name, claim)
    enqueue(items)
    select(pos)
    tick(position)
    durationOf(items[pos].duration || 0)
    report('')
    recorded.current = false
    a.src = media('stream', items[pos].id)
    if (position > 0) a.currentTime = position
    if (!play) {
      playing(false)
      return
    }
    void a.play().catch((e) => {
      if (e.name !== 'AbortError')
        report(
          'No se pudo reproducir la pista. Revisa el formato y la conexión.',
        )
    })
  }
  const shared = useMemo<SharedPlayer | undefined>(
    () =>
      extended
        ? {
            tracks: { length: queue.length },
            writer: playback.writer,
            flushTime: playback.flushTime,
            readPoint: playback.readPoint,
            activity: playback.activity,
            queue: (tracks, index) =>
              start(tracks.map(fromTrack), index, 'Historial'),
            resume: (tracks, index, position, name, play) => {
              loop(false)
              start(tracks.map(fromTrack), index, name, position, play)
            },
          }
        : undefined,
    [playback, extended, queue.length],
  )
  function shuffle() {
    const mix = [...matches]
    for (let n = mix.length - 1; n > 0; n--) {
      const j = Math.floor(Math.random() * (n + 1))
      ;[mix[n], mix[j]] = [mix[j], mix[n]]
    }
    start(mix, 0, 'Aleatorio')
    showPlayer()
  }
  const seek = useCallback((seconds: number) => {
    const a = audio.current!
    a.currentTime = seconds
    tick(a.currentTime)
  }, [])
  function progress() {
    const a = audio.current!
    tick(a.currentTime)
    playback.mark(a)
    if (!song || !duration || recorded.current) return
    let played = 0
    for (let i = 0; i < a.played.length; i++)
      played += a.played.end(i) - a.played.start(i)
    if (played >= Math.min(30, duration / 2)) {
      recorded.current = true
      void request(media('played', song.id), {})
        .then(() => window.dispatchEvent(new Event('surko-activity')))
        .catch(() => {})
    }
  }
  async function playlist(item: Playlist) {
    wait(true)
    try {
      const r = await request<{ playlist: { entry?: Song[] } }>(
        media('playlist', item.id),
      )
      selectList({ name: item.name, songs: r.playlist.entry ?? [] })
      search('')
      filter(false)
    } catch (e) {
      report((e as Error).message)
    } finally {
      wait(false)
    }
  }
  // Stable callback keeps large result sets out of the playback clock.
  const choose = useMemo(
    () => (items: Song[], i: number) => {
      start(items, i, currentList?.name || 'Biblioteca')
      showPlayer()
    },
    [currentList, showPlayer],
  )
  const queueList = useMemo(
    () => (items: Song[], i: number) => start(items, i, source.current),
    [],
  )
  const player = screen === 'player' && song
  const showLists = screen === 'lists' && !list
  return (
    <div
      className={'app desktop ' + (player ? 'immersive' : '')}
      style={
        {
          '--sky': colors?.sky ?? '#ab163b',
          '--accent': colors?.accent ?? '#ff8296',
        } as CSSProperties
      }
    >
      {song && (
        <div className="ambience">
          <PlayerArt small frames={frames} />
        </div>
      )}
      <audio
        ref={audio}
        onPlaying={(e) => {
          playing(true)
          playback.mark(e.currentTarget)
        }}
        onSeeking={(e) => playback.mark(e.currentTarget)}
        onSeeked={(e) => {
          playback.mark(e.currentTarget)
          playback.save(e.currentTarget.currentTime)
        }}
        onPause={(e) => {
          playing(false)
          playback.stop(e.currentTarget)
        }}
        onTimeUpdate={progress}
        onLoadedMetadata={(e) => {
          if (Number.isFinite(e.currentTarget.duration))
            durationOf(e.currentTarget.duration)
        }}
        onEnded={() =>
          start(
            queue,
            repeat ? index : index + 1,
            source.current,
            0,
            true,
            false,
          )
        }
        onError={() => {
          playing(false)
          report('No se pudo leer esta pista. Comprueba el acceso al servidor.')
        }}
      />
      <header>
        <div className="bar">
          <div className="brand-area">
            <button
              className="brand"
              aria-label="surko"
              onClick={() => navigate('home')}
            >
              <Mark />
              <span>surko</span>
            </button>
            {(screen === 'home' ||
              showSearch ||
              screen === 'player' ||
              screen === 'experience') && (
              <label className="quick-search">
                <Search />
                <input
                  type="search"
                  aria-label="Buscar"
                  placeholder="Buscar"
                  value={showSearch ? query : ''}
                  onChange={(event) => {
                    const value = event.target.value
                    search(value)
                    filter(false)
                    open(value ? 'search' : 'home')
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') navigate('home')
                  }}
                />
              </label>
            )}
          </div>
          <nav aria-label="Principal">
            {(
              [
                ['home', 'Inicio', House],
                ['library', 'Biblioteca', Library],
                ['lists', 'Listas', ListMusic],
                ['experience', 'Tu experiencia musical', ChartNoAxesColumn],
                ['player', 'Ahora suena', AudioLines],
              ] as const
            ).map(([id, label, Icon]) =>
              id === 'experience' && !extended ? null : (
                <button
                  key={id}
                  aria-label={label}
                  title={label}
                  aria-current={
                    screen === id ||
                    (id === 'library' && (showSearch || screen === 'album')) ||
                    undefined
                  }
                  disabled={id === 'player' && !song}
                  onClick={() => navigate(id)}
                >
                  <Icon />
                  <span>{label}</span>
                </button>
              ),
            )}
          </nav>
          <div className="prefs">
            <span className="host">{server}</span>
            <button
              className="tool"
              title="Conexión"
              onClick={() => prefs.current?.showModal()}
            >
              <Settings2 />
            </button>
          </div>
        </div>
      </header>
      <CoverUrl.Provider value={coverUrl}>
        <main>
          {screen === 'home' ? (
            <Home
              songs={songs}
              lists={lists}
              current={song}
              active={active}
              busy={busy}
              shared={shared}
              library={() => navigate('library')}
              album={(item) => {
                setAlbum(item)
                navigate('album')
              }}
              play={(items, i, name) => {
                start(items, i, name)
                showPlayer()
              }}
              player={showPlayer}
              resume={() => {
                if (audio.current?.paused) toggle()
                showPlayer()
              }}
              sync={sync}
            />
          ) : screen === 'experience' && shared ? (
            <Experience
              p={shared}
              now={() => showPlayer()}
              library={() => navigate('library')}
            />
          ) : player ? (
            <div className="stage">
              <div className="release">
                <div className="hero">
                  <PlayerArt frames={frames} />
                </div>
                <div className="caption">
                  <div className="metadata">
                    <h1>{song.title}</h1>
                    <p>
                      {song.artist} · {song.album}
                    </p>
                    {format(song) && (
                      <span className="fidelity">
                        <AudioLines />
                        {format(song)}
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <aside>
                <div className="segments">
                  <button
                    aria-pressed={panel === 'lyrics'}
                    onClick={() => tab('lyrics')}
                  >
                    <Quote />
                    Letra
                  </button>
                  <button
                    aria-pressed={panel === 'queue'}
                    onClick={() => tab('queue')}
                  >
                    <ListMusic />
                    Cola
                  </button>
                </div>
                {panel === 'lyrics' ? (
                  <Lyrics
                    key={song.id}
                    song={song}
                    time={time}
                    audio={audio.current}
                    seek={seek}
                    extended={extended}
                    online={online}
                    enable={() => void changeOnline(true)}
                    preferences={preferences}
                  />
                ) : (
                  <div className="qscroll">
                    <Rows songs={queue} current={song.id} start={queueList} />
                  </div>
                )}
              </aside>
            </div>
          ) : (
            <section className="desk-catalog">
              <div className="heading">
                <div>
                  {currentList && (
                    <button
                      className="back"
                      onClick={() =>
                        navigate(screen === 'album' ? 'home' : 'lists')
                      }
                    >
                      <ChevronLeft />
                      {screen === 'album' ? 'Inicio' : 'Listas'}
                    </button>
                  )}
                  <h1>
                    {currentList?.name ||
                      (showLists
                        ? 'Listas'
                        : showSearch
                          ? 'Resultados'
                          : 'Biblioteca')}
                  </h1>
                  {screen === 'album' && <p>{album?.artist}</p>}
                  <p role="status">
                    {busy
                      ? 'Sincronizando…'
                      : showLists
                        ? lists.length + ' listas'
                        : matches.length + ' canciones'}
                  </p>
                </div>
                {screen === 'album' && album ? (
                  <Artwork song={album.songs[0]} />
                ) : (
                  <button
                    className="filter"
                    disabled={busy}
                    onClick={() => {
                      sync()
                      if (currentList) selectList(undefined)
                    }}
                  >
                    <RefreshCw className={busy ? 'spin' : ''} />
                    Sincronizar
                  </button>
                )}
              </div>
              {showLists ? (
                <div className="list-grid">
                  {lists.map((item) => (
                    <button
                      className="glass"
                      key={item.id}
                      disabled={busy}
                      onClick={() => playlist(item)}
                    >
                      <ListMusic />
                      <div>
                        <strong>{item.name}</strong>
                        <p>{item.songCount} canciones</p>
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <>
                  <div className="filters">
                    {showSearch ? (
                      <span />
                    ) : (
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
                    <button
                      className="filter"
                      aria-pressed={star}
                      onClick={() => filter(!star)}
                    >
                      <Star />
                      Favoritos
                    </button>
                    <button
                      className="filter"
                      disabled={!matches.length}
                      onClick={shuffle}
                    >
                      <Shuffle />
                      Aleatorio
                    </button>
                    <button
                      className="action"
                      disabled={!matches.length}
                      onClick={() => choose(matches, 0)}
                    >
                      <Play fill="currentColor" />
                      Reproducir
                    </button>
                  </div>
                  {matches.length ? (
                    <Rows
                      key={query + star}
                      songs={matches}
                      current={song?.id}
                      start={choose}
                    />
                  ) : (
                    !busy && (
                      <div className="desk-empty">
                        <Music2 />
                        Sin canciones en esta selección
                      </div>
                    )
                  )}
                </>
              )}
            </section>
          )}
        </main>
      </CoverUrl.Provider>
      {song && (
        <footer>
          <div className="transport">
            <div className="progress">
              <time>{clock(time)}</time>
              <input
                aria-label="Posición"
                type="range"
                min="0"
                max={duration || 1}
                step=".1"
                value={time}
                style={percent(time / (duration || 1))}
                onChange={(e) => seek(+e.target.value)}
              />
              <time>{clock(duration)}</time>
            </div>
            <div className="controls">
              <button
                className="device"
                onClick={() => navigate(player ? 'home' : 'player')}
              >
                <PlayerArt frames={frames} small />
                <div>
                  <strong>{player ? song.artist : song.title}</strong>
                  {!player && <p>{song.artist}</p>}
                </div>
              </button>
              <div className="buttons">
                <button
                  className="tool"
                  title="Anterior"
                  onClick={() => start(queue, index - 1, source.current)}
                >
                  <Rewind fill="currentColor" />
                </button>
                <button
                  className="play"
                  aria-label={active ? 'Pausar' : 'Reproducir'}
                  onClick={toggle}
                >
                  {active ? (
                    <Pause fill="currentColor" />
                  ) : (
                    <Play fill="currentColor" />
                  )}
                </button>
                <button
                  className="tool"
                  title="Siguiente"
                  onClick={() => start(queue, index + 1, source.current)}
                >
                  <FastForward fill="currentColor" />
                </button>
              </div>
              <div className="volume">
                <button
                  className="tool"
                  title="Repetir canción"
                  aria-pressed={repeat}
                  onClick={() => loop(!repeat)}
                >
                  <Repeat1 />
                </button>
                <button
                  className="tool"
                  title="Silenciar"
                  onClick={() => setVolume(volume ? 0 : 0.8)}
                >
                  {volume ? <Volume2 /> : <VolumeX />}
                </button>
                <input
                  aria-label="Volumen"
                  type="range"
                  max="1"
                  step=".01"
                  value={volume}
                  style={percent(volume)}
                  onChange={(e) => setVolume(+e.target.value)}
                />
              </div>
            </div>
          </div>
        </footer>
      )}
      <dialog ref={prefs}>
        <div className="heading">
          <h2>Conexión</h2>
          <button
            className="tool"
            aria-label="Cerrar"
            onClick={() => prefs.current?.close()}
          >
            <X />
          </button>
        </div>
        <p>{server} · Subsonic</p>
        {extended && (
          <div className="desktop-lyrics-option">
            <label className="remember">
              <input
                type="checkbox"
                checked={online}
                disabled={savingOnline}
                onChange={(e) => void changeOnline(e.target.checked)}
              />{' '}
              Buscar letras en línea
            </label>
            <p>
              Si faltan tiempos locales, tu servidor puede enviar el título,
              artista y duración a LyricsPlus y LRCLIB.{' '}
              {connection.remembered
                ? 'Se recuerda con tu conexión.'
                : 'Solo para esta sesión.'}
            </p>
          </div>
        )}
        <p>
          Al desconectar se olvidan las credenciales guardadas en este equipo.
          Podrás configurar otro servidor.
        </p>
        <button
          className="action"
          onClick={async () => {
            try {
              const a = audio.current
              if (a) {
                playback.stop(a)
                a.pause()
              }
              await request('forget', {})
              leave()
            } catch (e) {
              prefs.current?.close()
              report((e as Error).message)
            }
          }}
        >
          <LogOut />
          Desconectar y olvidar
        </button>
      </dialog>
      {error && (
        <button role="alert" className="error" onClick={() => report('')}>
          {error}
          <X />
        </button>
      )}
    </div>
  )
}
function App() {
  const [session, ready] = useState<Connection | null>()
  const [error, report] = useState('')
  useEffect(() => {
    request<Connection | null>('restore', {})
      .then(ready)
      .catch((e) => {
        report(e.message)
        ready(null)
      })
  }, [])
  if (session === undefined)
    return (
      <div className="loading">
        <Mark />
        Conectando…
      </div>
    )
  return session ? (
    <LibraryApp
      connection={session}
      leave={() => {
        report('')
        ready(null)
      }}
    />
  ) : (
    <Connect issue={error} ready={ready} />
  )
}
createRoot(document.getElementById('root')!).render(<App />)
