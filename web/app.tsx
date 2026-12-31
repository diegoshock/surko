import { network, type Tuning } from './sound'
import { installFavicon } from './favicon'
import { createRoot } from 'react-dom/client'
import {
  useState,
  useEffect,
  useReducer,
  useLayoutEffect,
  useMemo,
  useRef,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react'
import {
  Library,
  AudioLines,
  House,
  Music2,
  UserRound,
  Ellipsis,
  Quote,
  ChevronDown,
  LoaderCircle,
  Maximize,
  Minimize,
  ListPlus,
  Info,
  SlidersHorizontal,
  Star,
  Disc3,
  ListMusic,
  Mic2,
  Rewind,
  FastForward,
  FileAudio,
  Tags,
  Play,
  Pause,
  Repeat1,
  Volume2,
  VolumeX,
  Timer,
  FolderOpen,
  Gauge,
  Search,
  X,
  Minus,
  Plus,
  AudioWaveform,
  Headphones,
} from 'lucide-react'
import { Equalizer } from './equalizer'
import { AccessGate, Profile, useAccount } from './accounts'
import { Mark, Artwork, ArtRevision } from './art'
import { PlayerArt, usePlayerArt, type PlayerFrames } from './player-art'
import { useLibraryScan } from './scan'
import { Experience } from './activity'
import { useTheme } from './themes'
import { themes } from './music'
import { preference, remember, useTimedLyrics, type Choice } from './lyrics'
import { DemoPlayer, Player } from './player'
import { StreamPlayer, hosted } from './stream'
import { Queue, RadioButton } from './queue'
import {
  albumPage,
  artistPage,
  type Explore,
  type Destination,
} from './discovery'
import { Catalog, Home, PlaylistPicker, quality, setFavorite } from './catalog'

const time = (s: number) =>
  Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0')
const khz = (hz: number) => (hz / 1000).toLocaleString('es-ES') + ' kHz'
const pc = (n: number) => ({ '--value': n * 100 + '%' }) as CSSProperties

// Restart only the highlight on repeated taps. Keep the existing glass rim.
function glassClick(event: ReactMouseEvent) {
  if (!(event.target instanceof Element)) return
  const control = event.target.closest<HTMLButtonElement>(
    'nav button, .tabs button, .segments button, .tool, .play, .action, .filter, .scan, .swatches button, .device-link, .smart-card',
  )
  if (
    !control?.animate ||
    matchMedia('(prefers-reduced-motion: reduce)').matches
  )
    return
  control
    .getAnimations()
    .find((effect) => effect.id === 'surko-glint')
    ?.cancel()
  const shadow = getComputedStyle(control).boxShadow
  const base = shadow === 'none' ? '' : shadow + ', '
  const rest = base + 'inset 0 0 0 #fff0, inset 0 0 0 #fff0'
  control.animate(
    [
      { scale: '0.95', boxShadow: rest },
      {
        scale: '1.025',
        boxShadow:
          base + 'inset 0 1px 1px #ffffff75, inset 0 6px 15px #ffffff21',
        offset: 0.32,
      },
      { scale: '1', boxShadow: rest },
    ],
    { id: 'surko-glint', duration: 340, easing: 'ease-out' },
  )
}

function Tool({
  label,
  onClick,
  active,
  children,
}: {
  label: string
  onClick: () => void
  active?: boolean
  children: ReactNode
}) {
  return (
    <button
      className="tool"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

function ArtPanel({
  explore,
  p,
  frames,
  fav,
  like,
  showAudio,
  openQueue,
  settings,
}: {
  explore: Explore
  p: Player
  frames: PlayerFrames
  fav: boolean
  like: () => void
  showAudio: () => void
  openQueue: () => void
  settings: () => void
}) {
  const t = p.track
  const hiRes =
    t.remote?.format === 'FLAC' &&
    (t.remote.bits ?? 0) >= 24 &&
    (t.remote.hz ?? 0) > 48000
  const [menu, setMenu] = useState(false)
  const [lists, setLists] = useState(false)
  const more = useRef<HTMLDivElement>(null)
  const cover = useRef<HTMLDialogElement>(null)
  const [expanded, expand] = useState(false)
  const trackKey = t.remote?.id ?? p.index
  useLayoutEffect(() => {
    setMenu(false)
    setLists(false)
  }, [trackKey])
  useEffect(() => {
    if (!menu) return
    const close = (e: PointerEvent) => {
      if (!more.current?.contains(e.target as Node)) setMenu(false)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(false)
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', escape)
    }
  }, [menu])
  return (
    <section className="release">
      <button
        className="hero"
        aria-label="Ampliar portada"
        onClick={() => {
          expand(true)
          cover.current?.showModal()
        }}
      >
        <PlayerArt frames={frames} />
      </button>
      <dialog
        className="art-dialog"
        aria-label="Portada"
        ref={cover}
        onClose={() => expand(false)}
        onClick={() => cover.current?.close()}
      >
        {expanded && <PlayerArt frames={frames} />}
        <Tool label="Cerrar portada" onClick={() => cover.current?.close()}>
          <X />
        </Tool>
      </dialog>
      <div className="caption">
        <div className="metadata" key={trackKey}>
          <h1 title={t.title}>{t.title}</h1>
          <p title={t.album}>
            {t.remote ? (
              <>
                <button onClick={() => explore(artistPage(t.artist))}>
                  {t.artist}
                </button>
                {t.album && (
                  <span>
                    {' '}
                    ·{' '}
                    <button onClick={() => explore(albumPage(t))}>
                      {t.album}
                    </button>
                  </span>
                )}
              </>
            ) : (
              t.artist
            )}
          </p>
          {t.remote && (
            <button
              className="fidelity"
              onClick={showAudio}
              title={'Calidad del archivo · ' + quality(t)}
              aria-label={'Ver calidad del archivo · ' + quality(t)}
            >
              <AudioWaveform />
              {hiRes && 'Hi-Res · '}
              {t.remote.format}
              {t.remote.bits ? ' · ' + t.remote.bits + ' bits' : ''}
              {t.remote.hz && <span> · {khz(t.remote.hz)}</span>}
            </button>
          )}
        </div>
        <Tool
          label={fav ? 'Quitar de favoritos' : 'Añadir a favoritos'}
          active={fav}
          onClick={like}
        >
          <Star fill={fav ? 'currentColor' : 'none'} />
        </Tool>
        <div className="more" ref={more}>
          <Tool
            label="Más opciones"
            active={menu}
            onClick={() => setMenu(!menu)}
          >
            <Ellipsis />
          </Tool>
          {menu && (
            <div className="popup" onClick={() => setMenu(false)}>
              {p instanceof StreamPlayer && (
                <RadioButton
                  p={p}
                  track={t}
                  openQueue={() => {
                    setMenu(false)
                    openQueue()
                  }}
                />
              )}
              {t.remote && (
                <button onClick={() => setLists(true)}>
                  <ListPlus />
                  Añadir a una lista
                </button>
              )}
              <button
                aria-pressed={p.repeat}
                onClick={() => p.restart(() => (p.repeat = !p.repeat))}
              >
                <Repeat1 />
                {p.repeat ? 'Desactivar repetición' : 'Repetir canción'}
              </button>
              <button onClick={showAudio}>
                <Info />
                Información de la canción
              </button>
              <button onClick={settings}>
                <Timer />
                Temporizador
              </button>
              <button onClick={settings}>
                <SlidersHorizontal />
                Ajustes de audio
              </button>
            </div>
          )}
        </div>
      </div>
      {lists && t.remote && (
        <PlaylistPicker track={t} close={() => setLists(false)} />
      )}
    </section>
  )
}

// The owner inherits the preferences of the pre-account installation.
function useLyricsPrefix() {
  const owner = useAccount()?.user.id
  return owner && owner !== 1 ? 'surko.' + owner + '.lyrics.' : 'surko.lyrics.'
}

function Lyrics({
  p,
  online,
  enable,
}: {
  p: Player
  online: boolean
  enable: () => void
}) {
  const id = p.track.remote?.id
  const prefix = useLyricsPrefix()
  const offsetKey = prefix + 'offset.' + id
  const [offset, changeOffset] = useState(() =>
    id ? Number(preference(offsetKey)) || 0 : 0,
  )
  const setOffset = (value: number) => {
    changeOffset(value)
    if (id) remember(offsetKey, String(value))
  }
  const [adjust, setAdjust] = useState(false)
  const sourceKey = prefix + 'provider.' + id
  const [choice, choose] = useState<Choice>(() => {
    const saved = id && online ? preference(sourceKey) : null
    return saved === 'local' || saved === 'lrclib' || saved === 'lyricsplus'
      ? saved
      : 'auto'
  })
  const [attempt, retry] = useReducer((n) => n + 1, 0)
  const { lyrics, cues, syllables, status, source, plain } = useTimedLyrics(
    p.track,
    online,
    choice,
    attempt,
  )
  const picker =
    online && id ? (
      <label className="provider">
        {source ||
          (
            {
              auto: 'Automático',
              lyricsplus: 'LyricsPlus',
              lrclib: 'LRCLIB',
              local: 'Solo local',
            } as const
          )[choice]}
        <ChevronDown />
        <select
          aria-label="Fuente de la letra"
          value={choice}
          onChange={(e) => {
            choose(e.target.value as Choice)
            remember(sourceKey, e.target.value)
          }}
        >
          <option value="auto">Automático</option>
          <option value="local">Solo local</option>
          <option value="lyricsplus">LyricsPlus</option>
          <option value="lrclib">LRCLIB</option>
        </select>
      </label>
    ) : (
      <span>{source}</span>
    )
  const lineDuration = p.track.length / Math.max(1, lyrics.length)
  const at = p.time + offset
  const current = Math.max(0, at / lineDuration)
  const index = cues
    ? cues.findLastIndex((start) => start <= at)
    : Math.min(lyrics.length - 1, Math.floor(current))
  // Only the active line needs word spans. Keep the other rows stable
  // while the playback clock advances between timestamps.
  const active = syllables?.[index]
  const sung = active?.length
    ? active.findLastIndex((part) => part.at <= at)
    : cues
      ? -1
      : Math.floor((current - index) * (lyrics[index]?.split(' ').length ?? 0))
  const rows = useMemo(
    () =>
      lyrics.map((line, i) => {
        const words =
          i !== index
            ? null
            : active?.length
              ? active.map((part) => part.text)
              : !cues
                ? line.split(' ')
                : null
        return (
          <button
            key={i}
            tabIndex={i === Math.max(0, index) ? 0 : -1}
            className={i === index ? 'lit' : i < index ? 'spent' : ''}
            onClick={() =>
              p.seek((cues?.[i] ?? i * lineDuration) - offset + 0.01)
            }
          >
            {words
              ? words.map((word, j) => (
                  <span key={j} className={j <= sung ? 'sung' : ''}>
                    {word}
                    {active?.length ? '' : ' '}
                  </span>
                ))
              : line}
          </button>
        )
      }),
    [lyrics, index, active, sung, p, cues, lineDuration, offset],
  )
  const scroll = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = scroll.current
    if (!el) return
    const panel = el.parentElement!
    const align = () => {
      const row = el.querySelector<HTMLElement>('.lit')
      panel.scrollTo({
        top: row?.offsetTop ?? 0,
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
          ? 'instant'
          : 'smooth',
      })
    }
    align()
    const observer = new ResizeObserver(align)
    observer.observe(el)
    return () => observer.disconnect()
  }, [index, lyrics])
  if (plain) {
    return (
      <>
        <div
          className="lyrics plain-lyrics"
          tabIndex={0}
          aria-label="Letra sin sincronizar"
        >
          <p>{plain}</p>
        </div>
        <div className="sync">
          <b>Sin sincronizar</b>
          {picker}
        </div>
      </>
    )
  }
  if (!lyrics.length) {
    const loading = status === 'loading'
    const problem = status === 'error'
    return (
      <section className="empty no-lyrics" aria-live="polite">
        {loading ? <LoaderCircle className="spinner" /> : <Mic2 />}
        <h2>
          {loading
            ? 'Buscando letra…'
            : problem
              ? 'No se pudo consultar la letra'
              : id && !online
                ? 'Letras en línea'
                : 'Sin letra sincronizada'}
        </h2>
        {loading ? (
          <p>{source}</p>
        ) : !hosted ? (
          <>
            <p>Prueba el resaltado por palabra con «Donde cae el sol».</p>
            <button className="action" onClick={() => p.select(0)}>
              <Play /> Escuchar demo
            </button>
          </>
        ) : !id ? (
          <p>
            Para buscar letras, reproduce una canción de la biblioteca del
            servidor.
          </p>
        ) : !online ? (
          <>
            <p>
              Sin letra local. Surko puede buscar en LyricsPlus y LRCLIB usando
              el título, el artista y la duración.
            </p>
            <button className="action" onClick={enable}>
              Activar letras en línea
            </button>
            <small>
              Solo para este navegador. Puedes desactivarlo en Ajustes.
            </small>
          </>
        ) : (
          <>
            <p>
              {problem
                ? 'Revisa la conexión de tu servidor o elige otra fuente.'
                : choice === 'local'
                  ? 'Añade la letra en las etiquetas del audio o en un archivo .lrc o .elrc con el mismo nombre base.'
                  : 'Revisa el título y el artista o añade un .lrc junto a la canción.'}
            </p>
            <div className="sync">
              {picker}
              <button className="scan" onClick={retry}>
                Reintentar
              </button>
            </div>
          </>
        )}
      </section>
    )
  }
  return (
    <>
      <div className="lyrics">
        <div className="scroll" ref={scroll}>
          {index < 0 && cues?.length ? (
            <small className="intro">
              Primera línea en {Math.ceil(cues[0] - at)} s
            </small>
          ) : null}
          {rows}
        </div>
      </div>
      <div className="sync">
        <button onClick={() => setAdjust(!adjust)}>
          <AudioLines />
          {adjust
            ? 'Sincronía'
            : cues && !syllables?.[Math.max(0, index)]?.length
              ? 'Línea a línea'
              : 'Palabra a palabra'}
        </button>
        {adjust ? (
          <>
            <Tool
              label="Retrasar letra"
              onClick={() => setOffset(Math.max(-4, offset - 0.25))}
            >
              <Minus />
            </Tool>
            <button onClick={() => setOffset(0)} title="Restablecer">
              {offset.toFixed(2)} s
            </button>
            <Tool
              label="Adelantar letra"
              onClick={() => setOffset(Math.min(4, offset + 0.25))}
            >
              <Plus />
            </Tool>
          </>
        ) : (
          picker
        )}
      </div>
    </>
  )
}

function Signal({ p }: { p: Player }) {
  const t = p.track
  const server = p instanceof StreamPlayer ? p : null
  const rows = [
    [Disc3, t.album, t.artist],
    ...(t.remote
      ? [
          [
            Tags,
            'Género y año',
            (t.remote.genre || 'Sin género') +
              ' · ' +
              (t.remote.year || 'Sin año'),
          ] as const,
        ]
      : []),
    [
      FileAudio,
      'Fuente',
      t.remote
        ? quality(t)
        : t.file
          ? t.file.name
          : 'Sintetizador local · PCM a 44,1 kHz',
    ],
    [
      AudioWaveform,
      hosted ? 'Transferencia' : 'Procesamiento',
      hosted
        ? server?.kbps
          ? 'MP3 · ' + server.kbps + ' kbps · 44,1 kHz · HTTP Range'
          : (server?.buffered
              ? 'Original · Decodificado en memoria'
              : 'Original · HTTP Range') +
            (t.remote?.bitrate ? ' · ' + t.remote.bitrate + ' kbps' : '')
        : khz(t.buffer!.sampleRate) +
          ' · Float32 · ' +
          t.buffer!.numberOfChannels +
          ' canal(es)',
    ],
    [
      Gauge,
      'Reproducción',
      p.rate +
        '× · ' +
        (server
          ? server.playbackMode
          : p.fade
            ? 'Fundido de ' + p.fade + ' s'
            : 'Sin fundido'),
    ],
    ...(server
      ? [
          [SlidersHorizontal, 'ReplayGain', server.gainLabel] as const,
          [
            AudioLines,
            'Ecualizador',
            server.tuning.bands.some(Boolean) ? '6 bandas · Activo' : 'Plano',
          ] as const,
        ]
      : []),
    [
      Headphones,
      'Salida del navegador',
      server
        ? server.output
        : p.ctx
          ? khz(p.ctx.sampleRate) + ' · Web Audio'
          : 'Pendiente de iniciar audio',
    ],
  ] as const
  return (
    <div className="signal">
      {rows.map(([Icon, title, detail]) => (
        <div key={title}>
          <Icon />
          <div>
            <b>{title}</b>
            <p>{detail}</p>
          </div>
        </div>
      ))}
      <small>
        El navegador no puede verificar la salida bit a bit del DAC.
      </small>
    </div>
  )
}

function TrackList({
  p,
  choose,
  onlyFav = false,
  liked = [],
  query = '',
}: {
  p: Player
  choose: (i: number) => void
  onlyFav?: boolean
  liked?: number[]
  query?: string
}) {
  const matches = p.tracks
    .map((t, i) => ({ t, i }))
    .filter(
      ({ t, i }) =>
        (!onlyFav || liked.includes(i)) &&
        [t.title, t.artist, t.album]
          .join(' ')
          .toLowerCase()
          .includes(query.toLowerCase().trim()),
    )
  return (
    <div className="songs">
      {matches.map(({ t, i }) => (
        <button
          key={i}
          className={i === p.index ? 'chosen' : ''}
          onClick={() => choose(i)}
        >
          <Artwork small t={t} />
          <div>
            <strong>{t.title}</strong>
            <p>{t.artist}</p>
          </div>
          {i === p.index && <AudioLines />}
          <small>{time(t.length)}</small>
        </button>
      ))}
      {!matches.length && <p>No hay canciones con este filtro.</p>}
    </div>
  )
}

function Progress({ p }: { p: Player }) {
  const length = p.track.length
  const now = Math.min(p.time, length)
  return (
    <div className="progress">
      <div className="wave">
        <input
          type="range"
          aria-label="Posición"
          min="0"
          max={length}
          step=".1"
          style={pc(now / (length || 1))}
          value={now}
          onChange={(e) => p.seek(+e.target.value)}
        />
      </div>
      <time>{time(now)}</time>
      <time>−{time(length - now)}</time>
    </div>
  )
}
const tabs = [
  ['Letra', Quote],
  ['Cola', ListMusic],
  ['Audio', SlidersHorizontal],
] as const
type Screen = 'home' | 'library' | 'playing' | 'search' | 'experience'

function App() {
  const account = useAccount()
  const [, refresh] = useReducer((n) => n + 1, 0)
  const [p] = useState<Player>(() =>
    hosted
      ? new StreamPlayer(refresh, account.user.id)
      : new DemoPlayer(refresh),
  )
  const server = p instanceof StreamPlayer ? p : null
  const [page, setPage] = useState<Screen>(hosted ? 'home' : 'playing')
  const [trail, setTrail] = useState<
    { dest: Destination; from: Screen; scroll: number }[]
  >([])
  function navigate(screen: Screen) {
    setTrail([])
    setPage(screen)
  }
  function explore(dest: Destination) {
    setTrail([...trail, { dest, from: page, scroll: window.scrollY }])
    setPage(page === 'search' ? 'search' : 'library')
  }
  function back() {
    const last = trail.at(-1)
    if (!last) return
    setTrail(trail.slice(0, -1))
    setPage(last.from)
    requestAnimationFrame(() => window.scrollTo(0, last.scroll))
  }
  const playing = page === 'playing'
  const browsing = page === 'library' || page === 'search'
  const [full, setFull] = useState(false)
  const onlineKey = useLyricsPrefix() + 'online'
  const [online, setOnline] = useState(() => preference(onlineKey) === 'true')
  function toggleOnline(enabled: boolean) {
    setOnline(enabled)
    remember(onlineKey, String(enabled))
  }
  const profile = useRef<HTMLDialogElement>(null)
  const [profileOpen, setProfileOpen] = useState(false)
  const scan = useLibraryScan(hosted && (!playing || profileOpen))
  const [profileId, resetProfile] = useReducer((n) => n + 1, 0)
  useEffect(() => {
    const change = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', change)
    return () => document.removeEventListener('fullscreenchange', change)
  }, [])

  const [tab, setTab] = useState(0)
  function openQueue() {
    navigate('playing')
    setTab(1)
  }
  const [liked, like] = useState<number[]>([])
  const [onlyFav, filter] = useState(false)
  const [query, search] = useState('')
  function startSearch(value: string) {
    setTrail([])
    if (page !== 'search') {
      filter(false)
      navigate('search')
    }
    search(value)
  }

  const file = useRef<HTMLInputElement>(null)
  const prefs = useRef<HTMLDialogElement>(null)
  const choose = (i: number) => {
    if (!p.tracks.length) {
      navigate('library')
      return
    }
    p.select(i)
    navigate('playing')
  }
  const toggle = () =>
    !p.tracks.length ? navigate('library') : p.playing ? p.pause() : p.play()
  useEffect(() => {
    const tick = window.setInterval(() => {
      if (p.playing || p.deadline) refresh()
    }, 100)
    function keys(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        document.querySelector('dialog[open]') ||
        (e.target instanceof HTMLElement &&
          (e.target.isContentEditable ||
            e.target.closest('input,textarea,select')))
      )
        return
      if (e.code === 'Space' && e.target === document.body) {
        e.preventDefault()
        if (!e.repeat) toggle()
        return
      }
      if (!server || !p.tracks.length) return
      switch (e.code) {
        case 'KeyJ':
          p.seek(p.time - 10)
          break
        case 'KeyL':
          p.seek(p.time + 10)
          break
        case 'KeyK':
          if (!e.repeat) toggle()
          break
        case 'KeyM':
          if (!e.repeat) mute()
          break
        case 'KeyN':
          if (!e.repeat) p.select(p.index + 1)
          break
        case 'KeyP':
          if (!e.repeat) p.select(p.index - 1)
          break
        default:
          return
      }
      e.preventDefault()
    }
    if (server) {
      network?.addEventListener('change', server.connectionChanged)
      window.addEventListener('pagehide', server.flushPlayback)
      document.addEventListener('visibilitychange', server.flushPlayback)
    }
    window.addEventListener('keydown', keys)
    return () => {
      clearInterval(tick)
      window.clearTimeout(p.timer)
      if (server) {
        window.removeEventListener('pagehide', server.flushPlayback)
        document.removeEventListener('visibilitychange', server.flushPlayback)
        network?.removeEventListener('change', server.connectionChanged)
        server.dispose()
      }
      window.removeEventListener('keydown', keys)
    }
  }, [])
  const { current, glass, picker } = useTheme()
  const { frames, finishCover } = usePlayerArt(p.track, scan.artRevision)
  const artwork = frames[frames.length - 1]
  const [base, shade] = themes[artwork.art]
  const accent = current.accent || artwork.colors?.accent || base
  const sky = current.sky || artwork.colors?.sky || shade
  useEffect(() => {
    if (!('mediaSession' in navigator) || !p.tracks.length) return
    const ms = navigator.mediaSession
    const { title, album, artist, remote } = p.track
    ms.metadata = new MediaMetadata({
      title,
      album,
      artist,
      artwork: remote ? [{ src: '/api/tracks/' + remote.id + '/cover' }] : [],
    })
    const handlers: Partial<
      Record<MediaSessionAction, MediaSessionActionHandler>
    > = {
      play: () => void p.play(),
      pause: () => p.pause(),
      nexttrack: () => p.select(p.index + 1),
      previoustrack: () => p.select(p.index - 1),
      seekbackward: ({ seekOffset }) => p.seek(p.time - (seekOffset ?? 10)),
      seekforward: ({ seekOffset }) => p.seek(p.time + (seekOffset ?? 10)),
      seekto: ({ seekTime }) => {
        if (seekTime !== undefined) p.seek(seekTime)
      },
    }
    const actions = Object.keys(handlers) as MediaSessionAction[]
    for (const action of actions) {
      try {
        ms.setActionHandler(action, handlers[action]!)
      } catch {
        /* Unsupported on this device. */
      }
    }
    return () => {
      ms.metadata = null
      ms.playbackState = 'none'
      ms.setPositionState?.()
      for (const action of actions) {
        try {
          ms.setActionHandler(action, null)
        } catch {}
      }
    }
  }, [p, p.track])
  useEffect(() => {
    if (!server || !('mediaSession' in navigator) || !p.tracks.length) return
    const ms = navigator.mediaSession
    ms.playbackState = p.playing ? 'playing' : 'paused'
    const duration = p.track.length
    if (Number.isFinite(duration) && duration > 0 && Number.isFinite(p.time)) {
      ms.setPositionState?.({
        duration,
        position: Math.max(0, Math.min(p.time, duration)),
        playbackRate: p.rate,
      })
    }
  }, [server, p.track, p.playing, p.rate, Math.floor(p.time)])
  const fav = p.track.remote?.favorite ?? liked.includes(p.index)
  const [category, section] = useState('General')
  const settings = () => {
    section('General')
    prefs.current!.showModal()
  }
  const open = () => file.current!.click()
  const recentVolume = useRef(0.75)
  function mute() {
    if (p.volume) recentVolume.current = p.volume
    p.setVolume(p.volume ? 0 : recentVolume.current)
  }
  const content = (
    <div
      className={
        'app ' +
        (hosted ? 'hosted ' : '') +
        (playing ? 'immersive ' : '') +
        (p.playing ? 'on' : '')
      }
      onClickCapture={glassClick}
      onAnimationEnd={finishCover}
      data-theme={current.id}
      data-glass={glass}
      data-dark-cover={(playing && artwork.colors?.dark) || undefined}
      style={
        {
          '--accent': accent,
          '--sky': sky,
          '--reflection': artwork.colors?.accent ?? '#dbeaff',
        } as CSSProperties
      }
    >
      {p.tracks.length > 0 && (
        <div className="ambience" aria-hidden="true">
          <PlayerArt small frames={frames} />
        </div>
      )}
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
            {page !== 'library' && (
              <label className="quick-search">
                <Search />
                <input
                  type="search"
                  aria-label="Buscar"
                  placeholder="Buscar"
                  title="Buscar canción, álbum o artista"
                  enterKeyHint="search"
                  value={page === 'search' ? query : ''}
                  onChange={(e) => startSearch(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      startSearch(e.currentTarget.value)
                    }
                  }}
                />
              </label>
            )}
          </div>
          <nav aria-label="Principal">
            <button
              aria-current={page === 'home' || playing ? 'page' : undefined}
              onClick={() => navigate('home')}
            >
              <House />
              Inicio
            </button>
            <button
              aria-current={page === 'library' ? 'page' : undefined}
              onClick={() => navigate('library')}
            >
              <Library />
              Biblioteca
            </button>
            {!hosted && (
              <button onClick={open}>
                <Music2 />
                Música local
              </button>
            )}
            {server && (
              <button
                className="experience-link"
                aria-label="Tu experiencia musical"
                aria-current={page === 'experience' ? 'page' : undefined}
                onClick={() => navigate('experience')}
              >
                <AudioLines />
                <span>Tu experiencia musical</span>
                <span>Experiencia</span>
              </button>
            )}
          </nav>
          <div className="prefs">
            {picker}
            <Tool label="Ajustes de reproducción" onClick={settings}>
              <SlidersHorizontal />
            </Tool>
            <Tool
              label="Perfil"
              onClick={() => {
                setProfileOpen(true)
                profile.current!.showModal()
              }}
            >
              <UserRound />
            </Tool>
          </div>
        </div>
      </header>
      <dialog
        ref={profile}
        aria-label="Perfil"
        className="profile"
        onClose={() => {
          setProfileOpen(false)
          resetProfile()
        }}
      >
        <Profile
          beforeLogout={() => server?.beforeLogout()}
          scan={scan}
          key={profileId}
          close={() => profile.current?.close()}
        />
      </dialog>
      {p instanceof DemoPlayer && (
        <input
          hidden
          type="file"
          accept="audio/*,.flac,.m4a,.opus"
          ref={file}
          onChange={async (e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f && (await p.open(f))) {
              like(liked.filter((i) => i !== 4))
              navigate('playing')
              setTab(2)
            }
          }}
        />
      )}
      <main>
        {server && page === 'experience' && (
          <Experience
            p={server}
            now={() => {
              navigate('playing')
              setTab(0)
            }}
            library={() => navigate('library')}
            revision={scan.info?.revision}
          />
        )}
        {page === 'home' && (
          <Home
            explore={explore}
            openQueue={openQueue}
            scan={scan}
            p={p}
            library={() => navigate('library')}
            now={() => navigate('playing')}
          />
        )}
        {server && (
          <div className="browser" hidden={!browsing}>
            <Catalog
              explore={explore}
              detail={trail.at(-1)?.dest}
              back={back}
              openQueue={openQueue}
              scan={scan}
              p={server}
              visible={browsing}
              searching={page === 'search'}
              query={query}
              search={search}
              now={() => {
                navigate('playing')
                setTab(0)
              }}
            />
          </div>
        )}
        {playing && !p.tracks.length && (
          <section className="empty">
            <Disc3 />
            <h2>Elige tu primera pista</h2>
            <p>Reproduce una canción de tu biblioteca.</p>
            <button className="action" onClick={() => navigate('library')}>
              Ver biblioteca
            </button>
          </section>
        )}
        {playing && !!p.tracks.length && (
          <div className="stage">
            <ArtPanel
              explore={explore}
              p={p}
              frames={frames}
              showAudio={() => setTab(2)}
              openQueue={openQueue}
              settings={settings}
              fav={fav}
              like={() =>
                server && p.track.remote
                  ? void setFavorite(server, p.track)
                  : like(
                      fav
                        ? liked.filter((i) => i !== p.index)
                        : [...liked, p.index],
                    )
              }
            />
            <aside>
              <div className="tabs">
                {tabs.map(([label, Icon], i) => (
                  <button
                    key={i}
                    aria-pressed={tab === i}
                    onClick={() => setTab(i)}
                  >
                    <Icon />
                    {label}
                  </button>
                ))}
              </div>
              {tab === 0 ? (
                <Lyrics
                  key={[
                    p.track.remote?.id ?? p.index,
                    online,
                    scan.artRevision,
                  ].join(':')}
                  p={p}
                  online={online}
                  enable={() => toggleOnline(true)}
                />
              ) : tab === 1 ? (
                server ? (
                  <Queue p={server} tracks={p.tracks} index={p.index} />
                ) : (
                  <TrackList p={p} choose={choose} />
                )
              ) : (
                <Signal p={p} />
              )}
            </aside>
          </div>
        )}
        {browsing && !hosted && (
          <section className="subpage">
            <div className="heading">
              <h1>Biblioteca</h1>
              <button className="action" onClick={open}>
                <FolderOpen />
                Abrir audio
              </button>
            </div>
            <div className="filters">
              {page === 'library' && (
                <label>
                  <Search />
                  <input
                    type="search"
                    placeholder="Busca una canción, artista o álbum"
                    aria-label="Buscar"
                    value={query}
                    onChange={(e) => search(e.target.value)}
                  />
                </label>
              )}
              <Tool
                label="Solo favoritos"
                active={onlyFav}
                onClick={() => filter(!onlyFav)}
              >
                <Star />
              </Tool>
            </div>
            <TrackList
              p={p}
              choose={choose}
              onlyFav={onlyFav}
              liked={liked}
              query={query}
            />
            <p>
              Cuatro instrumentales de muestra. Puedes añadir un archivo local
              por sesión y cambiarlo cuando quieras.
            </p>
          </section>
        )}
      </main>
      {p.tracks.length > 0 && (
        <footer>
          <div className="transport">
            <Progress p={p} />
            <div className="controls">
              <button
                className="device"
                aria-label={
                  !playing
                    ? 'Ahora suena'
                    : p.track.remote
                      ? 'Ver artista ' + p.track.artist
                      : 'Información de audio'
                }
                title={playing ? p.track.artist : p.track.title}
                onClick={() => {
                  if (!playing) navigate('playing')
                  else if (p.track.remote) explore(artistPage(p.track.artist))
                  else setTab(2)
                }}
              >
                <PlayerArt small frames={frames} />
                <div>
                  <strong>{playing ? p.track.artist : p.track.title}</strong>
                  {!playing && <p>{p.track.artist}</p>}
                </div>
              </button>
              <div className="buttons">
                <Tool label="Anterior" onClick={() => choose(p.index - 1)}>
                  <Rewind fill="currentColor" />
                </Tool>
                <button
                  className="play"
                  aria-label={p.playing ? 'Pausar' : 'Reproducir'}
                  onClick={toggle}
                >
                  {p.playing ? (
                    <Pause fill="currentColor" />
                  ) : (
                    <Play fill="currentColor" />
                  )}
                </button>
                <Tool label="Siguiente" onClick={() => choose(p.index + 1)}>
                  <FastForward fill="currentColor" />
                </Tool>
              </div>
              <div className="volume">
                <Tool
                  label={p.volume ? 'Silenciar' : 'Activar sonido'}
                  onClick={mute}
                >
                  {p.volume ? <Volume2 /> : <VolumeX />}
                </Tool>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step=".01"
                  style={pc(p.volume)}
                  value={p.volume}
                  aria-label="Volumen"
                  onChange={(e) => p.setVolume(+e.target.value)}
                />
                {document.fullscreenEnabled && (
                  <Tool
                    label={
                      full ? 'Salir de pantalla completa' : 'Pantalla completa'
                    }
                    onClick={async () => {
                      try {
                        if (document.fullscreenElement)
                          await document.exitFullscreen()
                        else await document.documentElement.requestFullscreen()
                      } catch {
                        p.message = 'El navegador bloqueó la pantalla completa.'
                        refresh()
                      }
                    }}
                  >
                    {full ? <Minimize /> : <Maximize />}
                  </Tool>
                )}
              </div>
            </div>
          </div>
        </footer>
      )}
      {p.message && (
        <button
          role="alert"
          className="error"
          onClick={() => {
            p.message = ''
            refresh()
          }}
        >
          {p.message}
          <X />
        </button>
      )}
      <dialog
        ref={prefs}
        className={server ? 'sound-settings' : undefined}
        aria-label="Ajustes de reproducción"
      >
        <div className="heading">
          <h2>Reproducción</h2>
          <Tool label="Cerrar" onClick={() => prefs.current!.close()}>
            <X />
          </Tool>
        </div>
        {server && (
          <div className="segments audio-tabs">
            {['General', 'Sonido', 'Calidad', 'En línea'].map((item) => (
              <button
                key={item}
                aria-pressed={category === item}
                onClick={() => section(item)}
              >
                {item}
              </button>
            ))}
          </div>
        )}
        {server && category === 'Sonido' ? (
          <Equalizer p={server} />
        ) : server && category === 'Calidad' ? (
          <div className="connection-quality">
            <label>
              Conexión
              <select
                value={server.tuning.connection}
                onChange={(e) =>
                  server.tune({
                    connection: e.target.value as Tuning['connection'],
                  })
                }
              >
                <option value="auto">Automática</option>
                <option value="home">En casa</option>
                <option value="away">Fuera de casa</option>
              </select>
            </label>
            <label>
              Calidad fuera de casa
              <select
                value={server.tuning.awayRate}
                onChange={(e) =>
                  server.tune({ awayRate: Number(e.target.value) })
                }
              >
                <option value="0">Original</option>
                {[96, 160, 256].map((rate) => (
                  <option key={rate} value={rate}>
                    MP3 · {rate} kbps · ≈ {Math.round(rate * 0.45)} MB/h
                  </option>
                ))}
              </select>
            </label>
            <div className="delivery" role="status">
              <AudioWaveform />
              <div>
                <strong>{server.outside ? 'Fuera de casa' : 'En casa'}</strong>
                <p>
                  {server.kbps
                    ? 'MP3 · ' + server.kbps + ' kbps'
                    : 'Calidad original'}
                </p>
              </div>
            </div>
            <p>
              En casa se conserva el original. El modo automático usa la
              dirección del servidor y los datos de red disponibles. Si usas un
              dominio propio o una VPN, puedes elegir la conexión.
            </p>
            {server.tuning.awayRate > 0 && (
              <div className="lyrics-option">
                <label>
                  <input
                    type="checkbox"
                    checked={server.tuning.prefetch}
                    onChange={(e) =>
                      server.tune({ prefetch: e.target.checked })
                    }
                  />
                  Preparar el siguiente MP3
                </label>
                <p>
                  El NAS adelanta la conversión si está libre. La primera pista
                  puede tardar unos segundos. El modo continuo se pausa con MP3.
                </p>
              </div>
            )}
          </div>
        ) : server && category === 'En línea' ? (
          <>
            {hosted && (
              <div className="lyrics-option">
                <label>
                  <input
                    type="checkbox"
                    checked={online}
                    onChange={(e) => toggleOnline(e.target.checked)}
                  />
                  Buscar letras en línea
                </label>
                <p>
                  Si falta la letra local, consulta LyricsPlus y LRCLIB con
                  título, artista y duración. Solo para este navegador.
                </p>
              </div>
            )}
            <div className="lyrics-option">
              <label>
                <input
                  type="checkbox"
                  checked={server.artistInfo}
                  onChange={(e) => server.artists(e.target.checked)}
                />
                Fotos y biografías
              </label>
              <p>
                Al abrir una ficha, tu servidor busca el nombre del artista en
                Wikipedia y solicita la foto a Wikimedia Commons si falta la
                local. No envía tus canciones. Solo para esta cuenta y
                navegador.
              </p>
            </div>
          </>
        ) : (
          <>
            {server && (
              <div className="lyrics-option">
                <label>
                  <input
                    type="checkbox"
                    checked={server.seamless}
                    disabled={!!server.kbps}
                    onChange={(e) =>
                      server.tune({ continuous: e.target.checked })
                    }
                  />
                  Reproducción continua
                </label>
                <p>
                  {server.kbps
                    ? 'Disponible al elegir calidad original.'
                    : 'Prepara la pista siguiente sin fundido. Usa más memoria y datos. Si un archivo es demasiado grande o incompatible, se reproduce por transferencia directa.'}
                </p>
              </div>
            )}
            {!server?.seamless && (
              <>
                {' '}
                <label>
                  Fundido entre pistas{' '}
                  <b>{p.fade ? p.fade + ' s' : 'Desactivado'}</b>
                  <input
                    type="range"
                    min="0"
                    max="12"
                    value={p.fade}
                    style={pc(p.fade / 12)}
                    onChange={(e) =>
                      server
                        ? server.tune({ fade: +e.target.value })
                        : p.restart(() => (p.fade = +e.target.value))
                    }
                  />
                </label>
              </>
            )}
            <label>
              {hosted ? 'Velocidad' : 'Velocidad y tono'} <b>{p.rate}×</b>
              <input
                type="range"
                min=".5"
                max="2"
                step=".1"
                value={p.rate}
                style={pc((p.rate - 0.5) / 1.5)}
                onChange={(e) => p.restart(() => (p.rate = +e.target.value))}
              />
            </label>
            <label>
              Temporizador
              <select
                value={p.stopAfter ? -1 : p.deadline ? 1 : 0}
                onChange={(e) => p.setTimer(+e.target.value)}
              >
                <option value="0">Desactivado</option>
                {p.deadline > 0 && (
                  <option value="1" disabled>
                    Quedan {time(Math.max(0, (p.deadline - Date.now()) / 1000))}
                  </option>
                )}
                <option value="-1">Al terminar esta canción</option>
                {[15, 30, 60].map((n) => (
                  <option key={n} value={n}>
                    {n} min
                  </option>
                ))}
              </select>
            </label>
            <label>
              Volumen <b>{Math.round(p.volume * 100)} %</b>
              <input
                type="range"
                min="0"
                max="1"
                step=".01"
                value={p.volume}
                style={pc(p.volume)}
                onChange={(e) => p.setVolume(+e.target.value)}
              />
            </label>
            <p>
              {hosted
                ? server?.seamless
                  ? 'En Audio puedes ver si la siguiente canción ya está programada.'
                  : 'El fundido depende del navegador y de la conexión. Con 0 s la siguiente pista empieza al finalizar la actual.'
                : 'Demo instrumental. La letra ilustra la sincronización y no incluye voz.'}
            </p>
            {server && (
              <details className="shortcuts">
                <summary>Atajos de teclado</summary>
                <p>
                  J / L · Retroceder o avanzar 10 s<br />K · Reproducir o pausar
                  <br />P / N · Pista anterior o siguiente
                  <br />M · Silenciar o activar sonido
                </p>
              </details>
            )}
          </>
        )}
      </dialog>
    </div>
  )
  return (
    <ArtRevision.Provider value={scan.artRevision}>
      {content}
    </ArtRevision.Provider>
  )
}
installFavicon()
createRoot(document.getElementById('root')!).render(
  <AccessGate>
    <App />
  </AccessGate>,
)
