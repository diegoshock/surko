import { useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { api } from './stream'

interface Status {
  busy: boolean
  visited: number
  updated: number
  skipped: number
  issues?: { path: string; reason: string }[]
  missing: number
  failed: boolean
  revision: number
}

// Keep the profile, home and catalog on the same scan, even if the dialog closes.
export function useLibraryScan(active: boolean) {
  const [info, update] = useState<Status>()
  // Do not reload artwork during the initial poll or while a rescan is running.
  const previous = useRef<number>()
  const [artRevision, refreshArt] = useState(0)
  const [starting, start] = useState(false)
  const watch = active || !!info?.busy
  const [error, notify] = useState('')
  const [startError, report] = useState('')
  useEffect(() => {
    if (!watch || starting) return
    const ac = new AbortController()
    const { signal } = ac
    let timer: number
    async function poll() {
      let delay = 15000
      try {
        const status: Status = await (await api('status', { signal })).json()
        if (signal.aborted) return
        if (
          previous.current !== undefined &&
          previous.current !== status.revision
        )
          refreshArt((value) => value + 1)
        previous.current = status.revision
        update(status)
        notify('')
        if (status.busy) delay = 1200
      } catch {
        if (signal.aborted) return
        notify('No se pudo consultar el escaneo. Se volverá a intentar.')
        delay = 4000
      }
      timer = window.setTimeout(poll, delay)
    }
    poll()
    return () => {
      ac.abort()
      clearTimeout(timer)
    }
  }, [watch, starting])
  const busy = starting || !!info?.busy
  async function rescan() {
    if (busy) return
    report('')
    notify('')
    start(true)
    try {
      await api('scan', { method: 'POST' })
    } catch (e) {
      if ((e as Error).message !== '409') {
        report(
          'No se pudo iniciar el escaneo. Revisa la conexión y tus permisos.',
        )
        start(false)
        return
      }
    }
    // Keep polling if the profile closes before the scan finishes in the player.
    update((last) => last && { ...last, busy: true })
    start(false)
  }
  return {
    info,
    artRevision,
    busy: busy || (!info && !error && active),
    error: startError || error,
    rescan,
  }
}

export type LibraryScan = ReturnType<typeof useLibraryScan>
export function missingText(n: number) {
  if (!n) return 'No se encontraron nuevos archivos faltantes.'
  return n === 1
    ? 'Se retiró 1 pista faltante del catálogo.'
    : 'Se retiraron ' +
        n.toLocaleString('es-ES') +
        ' pistas faltantes del catálogo.'
}

export function ScanIssues({ info }: { info: Status }) {
  if (!info.issues?.length) return null
  return (
    <details className="scan-issues">
      <summary>
        {info.skipped === 1
          ? 'Se omitió un elemento'
          : 'Se omitieron ' + info.skipped + ' elementos'}{' '}
        · Ver detalles
      </summary>
      <ul>
        {info.issues.map(({ path, reason }, i) => (
          <li key={i}>
            <bdi>{path || '/music'}</bdi> · {reason}
          </li>
        ))}
      </ul>
      {info.skipped > info.issues.length && (
        <p>
          Se muestran los primeros diez. Consulta el registro del contenedor
          para más información.
        </p>
      )}
    </details>
  )
}

export function Maintenance({ scan }: { scan: LibraryScan }) {
  const { info, busy, error, rescan } = scan
  return (
    <div className="maintenance">
      <p>
        El escaneo retira del catálogo las pistas que ya no están en la carpeta
        de música. También incorpora los archivos nuevos.
      </p>
      <p>
        Los archivos del NAS quedan intactos. Si una pista vuelve a la misma
        ruta, recupera sus favoritos, listas e historial.
      </p>
      <div className="scan-result" role="status">
        <b>
          {busy
            ? 'Revisando biblioteca…'
            : info?.failed
              ? 'Escaneo incompleto'
              : 'Último escaneo'}
        </b>
        {info && (
          <>
            <p>
              {info.visited.toLocaleString('es-ES')} revisados ·{' '}
              {info.updated.toLocaleString('es-ES')} actualizados ·{' '}
              {info.skipped.toLocaleString('es-ES')} omitidos
            </p>
            {!busy && (
              <p>
                {info.failed
                  ? 'Se canceló la limpieza de faltantes. Revisa el montaje y los permisos de /music.'
                  : missingText(info.missing)}
              </p>
            )}
          </>
        )}
      </div>
      {info && <ScanIssues info={info} />}
      {error && <p role="alert">{error}</p>}
      <button className="action" disabled={busy} onClick={rescan}>
        <RefreshCw />
        {busy ? 'Escaneando…' : 'Reescanear y quitar faltantes'}
      </button>
    </div>
  )
}
