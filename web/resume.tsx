import { useEffect, useRef, useState } from 'react'
import { ChevronRight, History, ListMusic, Play, X } from 'lucide-react'
import { Artwork } from './art'
import { api, fromRow, type Row, type StreamPlayer } from './stream'

export type Checkpoint = {
  writer: string
  updated: number
  source: string
  index: number
  count: number
  position_ms: number
  skipped: number
  replaced: boolean
  items: Row[]
}

const clock = (s: number) =>
  Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0')
const savedAt = new Intl.DateTimeFormat('es-ES', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
})

export function Resume({
  p,
  openQueue,
  revision,
}: {
  p: Pick<StreamPlayer, 'writer' | 'resume'> & {
    tracks: { length: number }
  } & (
      | { owner: number }
      | {
          readPoint: (
            full: boolean,
            signal: AbortSignal,
          ) => Promise<Checkpoint | null>
        }
    )
  openQueue: () => void
  revision?: number
}) {
  const [preview, show] = useState<Checkpoint>()
  const [ready, review] = useState<Checkpoint>()
  const [busy, wait] = useState(false)
  const [error, warn] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const request = useRef<AbortController>()
  async function load(full: boolean) {
    request.current?.abort()
    const ac = new AbortController()
    request.current = ac
    wait(full)
    try {
      const data: Checkpoint | null =
        'readPoint' in p
          ? await p.readPoint(full, ac.signal)
          : await (
              await api('resume?owner=' + p.owner + '&full=' + full, {
                signal: ac.signal,
              })
            ).json()
      if (ac.signal.aborted) return
      warn('')
      if (!data || data.writer === p.writer) {
        show(undefined)
        if (full) warn('Este punto de escucha ya no está disponible.')
        return
      }
      if (full) {
        review(data)
        show({ ...data, items: [data.items[data.index]] })
      } else show(data)
    } catch {
      if (!ac.signal.aborted && full)
        warn('No se pudo recuperar la cola. Inténtalo de nuevo.')
    } finally {
      if (!ac.signal.aborted) {
        request.current = undefined
        wait(false)
      }
    }
  }
  // Keep Home up to date without changing the selection under a confirmation.
  useEffect(() => {
    if (ready) return
    const refresh = () => {
      if (!document.hidden && !request.current) void load(false)
    }
    refresh()
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    const timer = window.setInterval(refresh, 15000)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
      request.current?.abort()
      request.current = undefined
    }
  }, [p, revision, ready])
  useEffect(() => {
    if (ready) dialog.current?.showModal()
  }, [ready])

  function restore(play: boolean) {
    if (!ready) return
    p.resume(
      ready.items.map(fromRow),
      ready.index,
      ready.position_ms / 1000,
      ready.source,
      play,
    )
    openQueue()
  }
  const track = preview && fromRow(preview.items[0])
  const position = preview ? preview.position_ms / 1000 : 0
  return (
    <>
      {track && preview && (
        <button
          className="resume-card"
          aria-label="Retomar escucha"
          disabled={busy}
          onClick={() => void load(true)}
        >
          <Artwork t={track} small />
          <span className="resume-title">
            <small>
              <History /> Continúa donde lo dejaste
            </small>
            <strong>{track.title}</strong>
            <span>
              {track.artist} · {clock(position)} de {clock(track.length)}
            </span>
          </span>
          <span className="resume-line">
            <span style={{ width: (100 * position) / track.length + '%' }} />
          </span>
          <span className="resume-cta">
            {busy ? 'Cargando…' : 'Retomar'} <ChevronRight />
          </span>
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {ready && track && (
        <dialog
          ref={dialog}
          onClose={() => review(undefined)}
          aria-label="Retomar escucha"
          className="resume-dialog"
        >
          <div className="heading">
            <h2>¿Continuar aquí?</h2>
            <button
              className="tool"
              aria-label="Cerrar"
              onClick={() => dialog.current?.close()}
            >
              <X />
            </button>
          </div>
          <div className="resume-detail">
            <Artwork t={track} small />
            <div>
              <strong>{track.title}</strong>
              <p>{track.artist}</p>
              <span>
                {clock(position)} / {clock(track.length)}
              </span>
            </div>
          </div>
          <div className="resume-line">
            <span style={{ width: (100 * position) / track.length + '%' }} />
          </div>
          <strong>{ready.source || 'Cola de reproducción'}</strong>
          <p>
            Pista {ready.index + 1} de {ready.count} ·{' '}
            {savedAt.format(ready.updated * 1000)}
          </p>
          {ready.skipped > 0 && (
            <p className="resume-skipped">
              {ready.skipped === 1
                ? 'Se omitió una pista no disponible.'
                : 'Se omitieron ' +
                  ready.skipped +
                  ' pistas no disponibles.'}{' '}
              {ready.replaced &&
                'La canción anterior ya no está disponible. La selección comenzará desde el inicio de esta pista.'}
            </p>
          )}
          <p>
            {p.tracks.length > 0 && 'Esto reemplazará la cola actual. '}
            La posición se guardará desde aquí. Esto no detiene la reproducción
            en otros dispositivos.
          </p>
          <button className="action" onClick={() => restore(true)}>
            <Play fill="currentColor" />
            Reproducir aquí
          </button>
          <button className="filter" onClick={() => restore(false)}>
            <ListMusic />
            Cargar en pausa
          </button>
        </dialog>
      )}
    </>
  )
}
