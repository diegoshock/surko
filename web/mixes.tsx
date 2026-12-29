import { useState, useEffect } from 'react'
import {
  ListPlus,
  RefreshCw,
  Check,
  Shuffle,
  Star,
  X,
  Music2,
} from 'lucide-react'
import { Artwork } from './art'
import { api, albumArt } from './stream'

type Genre = { name: string; count: number }
type Pick = {
  id: number
  title: string
  artist: string
  album: string
  album_artist: string
  duration: number
}
const post = (route: string, data: unknown, signal?: AbortSignal) =>
  api(route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal,
  })

export async function saveList(name: string, ids: number[]) {
  await post('playlists', { name: name.trim(), ids })
}

export function Mixes({ open }: { open: (name: string) => void }) {
  const [editing, edit] = useState(false)
  if (editing) return <Builder close={() => edit(false)} open={open} />
  return (
    <div className="mix-banner">
      <div className="mix-symbol">
        <Shuffle />
      </div>
      <div>
        <h2>Crea una mezcla</h2>
        <p>Elige un género o combina artistas de toda tu biblioteca.</p>
      </div>
      <button className="action" onClick={() => edit(true)}>
        <ListPlus />
        Crear lista
      </button>
    </div>
  )
}

function Builder({
  close,
  open,
}: {
  close: () => void
  open: (name: string) => void
}) {
  const [genres, setGenres] = useState<Genre[]>([])
  const [genre, choose] = useState<string | null>(null)
  const [favorites, star] = useState(false)
  const [variety, vary] = useState(true)
  const [limit, size] = useState(20)
  const [name, rename] = useState<string>()
  const [tracks, show] = useState<Pick[]>([])
  const [revision, roll] = useState(0)
  const [loading, load] = useState(true)
  const [saving, save] = useState(false)
  const [error, warn] = useState('')
  const [genreError, failed] = useState(false)
  useEffect(() => {
    const ac = new AbortController()
    api('mixes/genres', { signal: ac.signal })
      .then((r) => r.json())
      .then(setGenres)
      .catch(() => {
        if (!ac.signal.aborted) failed(true)
      })
    return () => ac.abort()
  }, [])
  useEffect(() => {
    const ac = new AbortController()
    load(true)
    warn('')
    post('mixes/preview', { genre, limit, favorites, variety }, ac.signal)
      .then((r) => r.json())
      .then((rows) => {
        if (!ac.signal.aborted) show(rows)
      })
      .catch(() => {
        if (!ac.signal.aborted) {
          show([])
          warn('No se pudo generar la mezcla. Vuelve a intentarlo.')
        }
      })
      .finally(() => {
        if (!ac.signal.aborted) load(false)
      })
    return () => ac.abort()
  }, [genre, limit, favorites, variety, revision])
  const suggested = (
    genre === null
      ? favorites
        ? 'Mis favoritos'
        : 'Mi mezcla'
      : (genre || 'Sin género') + (favorites ? ' · Favoritos' : '')
  ).slice(0, 80)
  const title = name ?? suggested
  const minutes = Math.round(
    tracks.reduce((sum, t) => sum + t.duration, 0) / 60,
  )
  async function submit() {
    if (saving || loading || !title.trim() || !tracks.length) return
    save(true)
    warn('')
    try {
      await saveList(
        title,
        tracks.map((t) => t.id),
      )
      open(title.trim())
    } catch (e) {
      const status = (e as Error).message
      warn(
        status === '409'
          ? 'Ya tienes una lista con ese nombre. Elige otro.'
          : status === '422'
            ? 'Una pista ya no está disponible. Vuelve a mezclar.'
            : 'No se pudo guardar la lista. Revisa el nombre y la conexión.',
      )
    } finally {
      save(false)
    }
  }
  return (
    <div className="mix-builder">
      <section className="mix-options">
        <div className="heading">
          <h2>Nueva lista</h2>
          <button
            disabled={saving}
            className="tool"
            aria-label="Cancelar"
            onClick={close}
          >
            <X />
          </button>
        </div>
        <label>
          Nombre de la lista
          <input
            type="text"
            value={title}
            maxLength={80}
            disabled={saving}
            onChange={(e) => {
              rename(e.target.value)
              warn('')
            }}
          />
        </label>
        <div className="mix-fields">
          <label>
            Género
            <select
              value={genre === null ? '*' : 'g' + genre}
              disabled={saving}
              onChange={(e) =>
                choose(e.target.value === '*' ? null : e.target.value.slice(1))
              }
            >
              <option value="*">Todos los géneros</option>
              {genres.map((g) => (
                <option key={g.name} value={'g' + g.name}>
                  {g.name || 'Sin género'} ({g.count})
                </option>
              ))}
            </select>
          </label>
          <label>
            Máximo
            <select
              value={limit}
              disabled={saving}
              onChange={(e) => size(Number(e.target.value))}
            >
              {[5, 10, 15, 20, 30, 45, 60].map((n) => (
                <option key={n} value={n}>
                  {n} pistas
                </option>
              ))}
            </select>
          </label>
        </div>
        {genreError && <p>No se pudieron cargar los géneros.</p>}
        {!genreError && genres.length === 1 && !genres[0].name && (
          <p>
            Estas canciones no tienen género en sus etiquetas. Puedes mezclarlas
            por artista o usar tus favoritos.
          </p>
        )}
        <button
          className="mix-switch"
          aria-pressed={favorites}
          disabled={saving}
          onClick={() => star(!favorites)}
        >
          <Star />
          Solo favoritos
          <i />
        </button>
        <button
          className="mix-switch"
          aria-pressed={variety}
          disabled={saving}
          onClick={() => vary(!variety)}
        >
          <Shuffle />
          Variar artistas
          <i />
        </button>
        <p>
          {variety
            ? 'Se elige una canción de cada artista antes de repetir.'
            : 'Todas las canciones tienen la misma probabilidad.'}
        </p>
        <button
          className="action"
          onClick={submit}
          disabled={saving || loading || !tracks.length || !title.trim()}
        >
          <Check />
          {saving ? 'Guardando…' : 'Guardar lista'}
        </button>
        {error && <p role="alert">{error}</p>}
      </section>
      <section className="mix-preview" aria-busy={loading}>
        <div className="heading">
          <div>
            <h2>Vista previa</h2>
            <p role="status">
              {loading
                ? 'Mezclando…'
                : tracks.length +
                  ' ' +
                  (tracks.length === 1 ? 'pista' : 'pistas') +
                  (tracks.length
                    ? ' · ' + (minutes ? minutes + ' min' : 'Menos de 1 min')
                    : '')}
            </p>
          </div>
          <button
            className="scan"
            disabled={saving || loading}
            onClick={() => roll((n) => n + 1)}
          >
            <RefreshCw />
            Volver a mezclar
          </button>
        </div>
        {!loading && !tracks.length && (
          <div className="empty">
            <Music2 />
            <h3>Sin canciones</h3>
            <p>Cambia los filtros o vuelve a mezclar.</p>
          </div>
        )}
        <ol>
          {tracks.map((t, i) => (
            <li key={t.id}>
              <small>{i + 1}</small>
              <div className="mix-art">
                <Artwork
                  small
                  t={{ remote: t, art: albumArt(t.album, t.album_artist) }}
                />
              </div>
              <div>
                <b>{t.title}</b>
                <p>{t.artist}</p>
              </div>
              <time>
                {Math.floor(t.duration / 60)}:
                {String(Math.floor(t.duration % 60)).padStart(2, '0')}
              </time>
              <button
                className="tool"
                aria-label={'Quitar ' + t.title}
                disabled={loading || saving}
                onClick={() => show(tracks.filter((song) => song.id !== t.id))}
              >
                <X />
              </button>
            </li>
          ))}
        </ol>
      </section>
    </div>
  )
}
