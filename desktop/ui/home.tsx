import { memo, useEffect, useMemo, useState } from 'react'
import { ChevronRight, Disc3, RefreshCw } from 'lucide-react'
import { Feature, MixBanner } from '../../web/home-cards'
import { ListeningRows } from '../../web/activity'
import { Resume } from '../../web/resume'
import type { Track } from '../../web/music'
import { request } from './connection'
import { Artwork, type Song, type Playlist, media } from './model'
import type { Playback } from './playback'

export type Album = { name: string; artist: string; songs: Song[] }
const key = (s: Song) =>
  s.albumId || JSON.stringify([s.album, s.albumArtist || s.artist])
export type SharedPlayer = Pick<
  Playback,
  'writer' | 'readPoint' | 'activity' | 'flushTime'
> & {
  tracks: { length: number }
  resume: (
    tracks: Track[],
    index: number,
    position: number,
    source: string,
    play: boolean,
  ) => void
  queue: (tracks: Track[], index: number) => void
}
type Props = {
  songs: Song[]
  lists: Playlist[]
  current?: Song
  active: boolean
  busy: boolean
  shared?: SharedPlayer
  library: () => void
  album: (item: Album) => void
  play: (items: Song[], index: number, source: string) => void
  player: (queue?: boolean) => void
  resume: () => void
  sync: () => void
}
export const Home = memo(function Home({
  songs,
  lists,
  current,
  active,
  busy,
  shared,
  library,
  album,
  play,
  player,
  resume,
  sync,
}: Props) {
  const [recent, setRecent] = useState<string[]>([])
  const [mix, setMix] = useState<Song[]>([])
  const [failed, setFailed] = useState(false)
  const daily = lists.some((l) => l.id === 'smart-daily')
  useEffect(() => {
    if (!songs.length) return
    const ac = new AbortController()
    const { signal } = ac
    request<{ albumList2?: { album?: { id: string }[] } }>(
      'newest',
      undefined,
      signal,
    )
      .then((data) => {
        if (!signal.aborted)
          setRecent(data.albumList2?.album?.map((a) => a.id) ?? [])
      })
      .catch(() => {
        if (!signal.aborted) setRecent([])
      })
    return () => ac.abort()
  }, [songs])
  useEffect(() => {
    if (!daily) {
      setMix([])
      return
    }
    const ac = new AbortController()
    let timer: number
    async function update() {
      try {
        const result = await request<{ playlist: { entry?: Song[] } }>(
          media('playlist', 'smart-daily'),
          undefined,
          ac.signal,
        )
        if (!ac.signal.aborted) {
          setMix(result.playlist.entry ?? [])
          setFailed(false)
        }
      } catch {
        if (!ac.signal.aborted) setFailed(true)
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
  }, [daily, lists])
  const { albums, hasRecent } = useMemo(() => {
    const groups = new Map<string, Album>()
    for (const t of songs) {
      const id = key(t)
      if (!groups.has(id))
        groups.set(id, {
          name: t.album,
          artist: t.albumArtist || t.artist,
          songs: [],
        })
      groups.get(id)!.songs.push(t)
    }
    const ordered = recent.flatMap((id) => groups.get(id) ?? [])
    const picks = ordered.length ? ordered : [...groups.values()].slice(0, 13)
    for (const a of picks)
      a.songs.sort(
        (a, b) =>
          (a.discNumber || 1) - (b.discNumber || 1) ||
          (a.track || 0) - (b.track || 0),
      )
    return { albums: picks, hasRecent: ordered.length > 0 }
  }, [songs, recent])
  const latest = albums[0]
  const feature = current || latest?.songs[0]
  const art = [...new Map(mix.map((t) => [key(t), t])).values()]
  return (
    <section className="home">
      <div className="heading">
        <h1>Inicio</h1>
        <div className="desk-shortcuts">
          <button
            className="scan"
            disabled={busy}
            onClick={sync}
            title="Sincronizar"
          >
            <RefreshCw className={busy ? 'spin' : ''} />
            {busy ? 'Sincronizando…' : 'Sincronizar'}
          </button>
          <button className="scan" onClick={library}>
            Ver biblioteca <ChevronRight />
          </button>
        </div>
      </div>
      {shared && <Resume p={shared} openQueue={() => player(true)} />}
      {feature && (current || hasRecent) ? (
        <Feature
          title={current?.title ?? latest.name}
          artist={current?.artist ?? latest.artist}
          playing={current ? active : undefined}
          onPlay={() =>
            current ? resume() : play(latest.songs, 0, latest.name)
          }
        >
          <Artwork song={feature} eager />
        </Feature>
      ) : (
        !feature && (
          <div className="empty">
            <Disc3 />
            <h2>
              {busy
                ? 'Sincronizando tu biblioteca…'
                : 'Tu biblioteca está vacía'}
            </h2>
            {!busy && (
              <button className="action" onClick={sync}>
                Volver a sincronizar
              </button>
            )}
          </div>
        )
      )}
      {mix.length > 0 && (
        <MixBanner
          tracks={mix}
          onPlay={() => {
            play(mix, 0, 'Tu mix diario')
            player(true)
          }}
        >
          {art.slice(0, art.length >= 4 ? 4 : 1).map((t) => (
            <Artwork key={t.id} song={t} />
          ))}
        </MixBanner>
      )}
      {failed && (
        <button className="scan" onClick={sync}>
          No se pudo cargar el mix. Reintentar
        </button>
      )}
      {shared ? (
        <ListeningRows p={shared} now={() => player()} />
      ) : (
        <p className="desk-note">
          Con Surko 1.5.1 o posterior podrás ver tu historial, retomar la cola y
          activar las letras en línea.
        </p>
      )}
      {albums.length > 0 && (
        <>
          <h2>{hasRecent ? 'Recién añadidos' : 'Álbumes'}</h2>
          <div className="tiles">
            {albums.map((a) => (
              <button key={key(a.songs[0])} onClick={() => album(a)}>
                <Artwork song={a.songs[0]} />
                <b>{a.name}</b>
                <p>{a.artist}</p>
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  )
})
