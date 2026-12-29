import { memo, useEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  AudioLines,
  Check,
  ListMusic,
  ListPlus,
  ListEnd,
  ListStart,
  Radio,
  Disc3,
  Mic2,
  X,
} from 'lucide-react'
import { albumPage, artistPage, type Explore } from './discovery'
import { Artwork } from './art'
import { api, fromRow, type Row, type StreamPlayer } from './stream'
import type { Track } from './music'
import { saveList } from './mixes'

type Actions = { p: StreamPlayer; track: Track; openQueue: () => void }

export function RadioButton({ p, track, openQueue }: Actions) {
  const [busy, wait] = useState(false)
  const [error, warn] = useState('')
  const request = useRef<AbortController>()
  useEffect(() => () => request.current?.abort(), [track])
  async function start() {
    const ac = new AbortController()
    request.current = ac
    wait(true)
    warn('')
    try {
      const rows: Row[] = await (
        await api('tracks/' + track.remote!.id + '/radio', {
          signal: ac.signal,
        })
      ).json()
      if (ac.signal.aborted) return
      if (!rows.length) {
        warn('Añade otra canción a la biblioteca para iniciar una radio.')
        return
      }
      p.radio(track, rows.map(fromRow))
      openQueue()
    } catch {
      if (!ac.signal.aborted)
        warn('No se pudo iniciar la radio. Vuelve a intentarlo.')
    } finally {
      if (!ac.signal.aborted) wait(false)
    }
  }
  return (
    <>
      <button
        disabled={busy}
        onClick={(e) => {
          e.stopPropagation()
          void start()
        }}
        title="Reemplaza la cola con música de tu biblioteca"
      >
        <Radio />
        {busy ? 'Preparando radio…' : 'Iniciar radio'}
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  )
}

export function SongActions({
  explore,
  p,
  track,
  openQueue,
  close,
  lists,
  added,
}: Actions & {
  explore: Explore
  added: (next: boolean) => void
  close: () => void
  lists: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  const current = track.remote!.id === p.track.remote?.id
  const queued = p.tracks.some((t) => t.remote!.id === track.remote!.id)
  const add = (next: boolean) => {
    if (p.enqueue(track, next)) added(next)
    close()
  }
  return (
    <dialog
      ref={ref}
      onClose={close}
      className="song-actions"
      aria-label="Opciones de canción"
    >
      <div className="heading">
        <Artwork t={track} small />
        <div>
          <h2>{track.title}</h2>
          <p>{track.artist}</p>
        </div>
        <button className="tool" onClick={close} aria-label="Cerrar">
          <X />
        </button>
      </div>
      {!current && (
        <>
          {p.tracks.length > 0 && (
            <button onClick={() => add(true)}>
              <ListStart />
              Reproducir después
            </button>
          )}
          <button onClick={() => add(false)}>
            <ListEnd />
            {queued ? 'Mover al final' : 'Añadir a la cola'}
          </button>
        </>
      )}
      <button
        onClick={() => {
          close()
          explore(artistPage(track.artist))
        }}
      >
        <Mic2 />
        Ver artista
      </button>
      <button
        onClick={() => {
          close()
          explore(albumPage(track))
        }}
      >
        <Disc3 />
        Ver álbum
      </button>
      <button onClick={lists}>
        <ListPlus />
        Añadir a una lista
      </button>
      <RadioButton
        p={p}
        track={track}
        openQueue={() => {
          close()
          openQueue()
        }}
      />
      <p>La radio reemplaza la cola con una selección de tu biblioteca.</p>
    </dialog>
  )
}

function SaveQueue({
  p,
  close,
  saved,
}: {
  p: StreamPlayer
  close: () => void
  saved: (name: string) => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [name, setName] = useState(p.source.slice(0, 80))
  const [busy, wait] = useState(false)
  const [error, warn] = useState('')
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  async function save() {
    if (!name.trim() || busy) return
    wait(true)
    try {
      await saveList(
        name,
        p.tracks.map((t) => t.remote!.id),
      )
      saved(name.trim())
    } catch (e) {
      const code = (e as Error).message
      warn(
        code === '409'
          ? 'Ya tienes una lista con ese nombre.'
          : code === '422'
            ? 'Hay pistas que ya no están disponibles.'
            : 'No se pudo guardar la lista.',
      )
      wait(false)
    }
  }
  return (
    <dialog
      className="save-queue"
      ref={ref}
      onClose={close}
      aria-label="Guardar cola"
    >
      <div className="heading">
        <h2>Guardar cola</h2>
        <button className="tool" onClick={close} aria-label="Cerrar">
          <X />
        </button>
      </div>
      <p>Guarda la selección completa en Biblioteca → Listas, en este orden.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <label>
          Nombre de la lista
          <input
            value={name}
            required
            maxLength={80}
            placeholder="Mi selección"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <button
          className="action"
          type="submit"
          disabled={busy || !name.trim()}
        >
          <ListPlus />
          Guardar lista
        </button>
      </form>
    </dialog>
  )
}

// Do not redraw the list on each update of the playback clock.
// The player replaces the tracks array on every edit.
export const Queue = memo(function Queue({
  p,
  tracks,
  index,
}: {
  p: StreamPlayer
  tracks: Track[]
  index: number
}) {
  const [editing, edit] = useState(false)
  const [saving, save] = useState(false)
  const [notice, notify] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const minutes = Math.round(tracks.reduce((n, t) => n + t.length, 0) / 60)
  const current = p.track.remote!.id
  useEffect(() => {
    if (!editing)
      list.current
        ?.querySelector('[aria-current]')
        ?.scrollIntoView({ block: 'nearest' })
  }, [current, editing])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => notify(''), 3500)
    return () => window.clearTimeout(timer)
  }, [notice])
  return (
    <section className="queue">
      <div className="queue-head">
        <div>
          <strong title={p.source}>{p.source || 'Cola de reproducción'}</strong>
          <small>
            {index + 1} de {tracks.length} · {minutes || '< 1'} min
          </small>
        </div>
        <button
          className="filter"
          aria-pressed={editing}
          onClick={() => edit(!editing)}
        >
          {editing ? (
            <>
              <Check />
              Listo
            </>
          ) : (
            'Editar'
          )}
        </button>
        <button
          className="tool"
          title="Guardar cola como lista"
          aria-label="Guardar cola como lista"
          onClick={() =>
            tracks.length > 300
              ? notify(
                  'Para guardar una lista, reduce la cola a 300 canciones o menos.',
                )
              : save(true)
          }
        >
          <ListMusic />
        </button>
      </div>
      {notice && <p role="status">{notice}</p>}
      <div className="songs" ref={list}>
        {tracks.map((t, i) => (
          <div className="queue-row" key={t.remote!.id}>
            <button
              className={i === index ? 'chosen' : ''}
              aria-current={i === index ? 'true' : undefined}
              onClick={() => p.select(i)}
            >
              <Artwork small t={t} />
              <div>
                <strong>{t.title}</strong>
                <p>{t.artist}</p>
              </div>
              {i === index && <AudioLines />}
              {!editing && (
                <small>
                  {Math.floor(t.length / 60)}:
                  {String(Math.floor(t.length % 60)).padStart(2, '0')}
                </small>
              )}
            </button>
            {editing && (
              <div className="queue-tools">
                <button
                  aria-label={'Subir ' + t.title}
                  disabled={i === 0}
                  onClick={() => p.move(i, -1)}
                >
                  <ArrowUp />
                </button>
                <button
                  aria-label={'Bajar ' + t.title}
                  disabled={i === tracks.length - 1}
                  onClick={() => p.move(i, 1)}
                >
                  <ArrowDown />
                </button>
                <button
                  aria-label={'Quitar ' + t.title + ' de la cola'}
                  disabled={i === index}
                  onClick={() => p.remove(i)}
                >
                  <X />
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
      {saving && (
        <SaveQueue
          p={p}
          close={() => save(false)}
          saved={(name) => {
            save(false)
            notify('Lista guardada · ' + name)
          }}
        />
      )}
    </section>
  )
})
