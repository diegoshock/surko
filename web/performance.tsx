import { useEffect, useState } from 'react'
import { api } from './stream'

type Report = {
  version: string
  rss_kib: number | null
  cpu_seconds: number | null
  child_seconds: number | null
  entries: number
  bytes: number
  busy: boolean
  hits: number
  conversions: number
  failures: number
  prepared: number
  elapsed_ms: number
  thumbnails: {
    bytes: number
    entries: number
    hits: number
    generated: number
    failures: number
    original_bytes: number
    served_bytes: number
  }
}
const decimal = (n: number) =>
  n.toLocaleString('es-ES', { maximumFractionDigits: 2 })
const cpu = (value: number | null) =>
  value === null ? 'Sin datos' : decimal(value) + ' s'
function formatBytes(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1048576) return decimal(bytes / 1024) + ' KiB'
  return decimal(bytes / 1048576) + ' MiB'
}
function Readings({ rows }: { rows: (string | number)[][] }) {
  return (
    <dl>
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}
export function PerformancePanel() {
  const [data, set] = useState<Report>()
  const [error, fail] = useState(false)
  useEffect(() => {
    const ac = new AbortController()
    let timer: number
    async function update() {
      try {
        const response = await api('metrics', { signal: ac.signal })
        set(await response.json())
        fail(false)
      } catch {
        if (!ac.signal.aborted) fail(true)
      }
      if (!ac.signal.aborted) timer = window.setTimeout(update, 5000)
    }
    void update()
    return () => {
      ac.abort()
      window.clearTimeout(timer)
    }
  }, [])
  if (error)
    return <p role="alert">No se pudo consultar el servidor. Reintentando…</p>
  if (!data) return <p>Consultando el servidor…</p>
  const covers = data.thumbnails
  const saved = covers.original_bytes - covers.served_bytes
  const server = [
    [
      'Memoria de Surko',
      data.rss_kib === null
        ? 'Sin datos'
        : decimal(data.rss_kib / 1024) + ' MiB',
    ],
    ['CPU de Surko', cpu(data.cpu_seconds)],
    ['CPU de procesos finalizados', cpu(data.child_seconds)],
  ]
  const thumbnails = [
    ['Transferencia de miniaturas', formatBytes(covers.served_bytes)],
    [
      saved >= 0 ? 'Transferencia ahorrada' : 'Transferencia adicional',
      formatBytes(Math.abs(saved)) +
        (covers.original_bytes
          ? ' · ' +
            decimal((Math.abs(saved) * 100) / covers.original_bytes) +
            ' %'
          : ''),
    ],
    ['Caché de imágenes', formatBytes(covers.bytes) + ' / 24 MiB'],
    ['Miniaturas en caché', covers.entries],
    ['Reutilizaciones', covers.hits],
    ['Errores de imagen', covers.failures],
  ]
  const audio = [
    ['Conversor MP3', data.busy ? 'En uso' : 'Disponible'],
    [
      'Caché de audio',
      data.entries + ' / 4 · ' + decimal(data.bytes / 1048576) + ' MiB',
    ],
    ['Conversiones completadas', data.conversions],
    ['Preparadas por adelantado', data.prepared],
    ['Lecturas desde la caché', data.hits],
    [
      'Tiempo medio de conversión',
      data.conversions
        ? decimal(data.elapsed_ms / data.conversions / 1000) + ' s'
        : '—',
    ],
    ['Conversiones fallidas', data.failures],
  ]
  return (
    <div className="metrics">
      <p>Surko {data.version} · Actualización cada 5 s</p>
      <Readings rows={server} />
      <h3>Carátulas</h3>
      <Readings rows={thumbnails} />
      <p>
        El ahorro compara los bytes de las miniaturas con los originales para
        las mismas solicitudes de la web.
      </p>
      <h3>Audio</h3>
      <Readings rows={audio} />
      <p>
        La memoria corresponde al proceso de Surko. Los tiempos de CPU y los
        contadores se acumulan desde el arranque. La CPU de FFmpeg se suma al
        terminar cada conversión.
      </p>
    </div>
  )
}
