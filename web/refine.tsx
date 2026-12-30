import { useState, useEffect } from 'react'
import { RotateCcw } from 'lucide-react'
import { api } from './stream'

export type Selection = {
  sort: string
  genre: string
  year: string
  format: string
}
export const defaults: Selection = {
  sort: 'library',
  genre: '*',
  year: '',
  format: '',
}
type Options = {
  formats: string[]
  years: number[]
  genres: { name: string; count: number }[]
}
export function Refine({
  value,
  change,
  revision,
}: {
  value: Selection
  change: (value: Selection) => void
  revision?: number
}) {
  const [options, show] = useState<Options>()
  const [error, fail] = useState(false)
  const [retry, attempt] = useState(0)
  useEffect(() => {
    const ac = new AbortController()
    fail(false)
    Promise.all(
      ['facets', 'mixes/genres'].map((path) =>
        api(path, { signal: ac.signal }).then((r) => r.json()),
      ),
    )
      .then(([fields, genres]) => {
        if (!ac.signal.aborted) show({ ...fields, genres })
      })
      .catch(() => {
        if (!ac.signal.aborted) fail(true)
      })
    return () => ac.abort()
  }, [revision, retry])
  return (
    <div className="refine" id="refine">
      <label>
        Ordenar por
        <select
          value={value.sort}
          onChange={(e) => change({ ...value, sort: e.target.value })}
        >
          <option value="library">Orden original</option>
          <option value="added">Recién añadidas</option>
          <option value="title">Título</option>
          <option value="artist">Artista</option>
          <option value="album">Álbum</option>
          <option value="year">Año más reciente</option>
          <option value="longest">Mayor duración</option>
          <option value="shortest">Menor duración</option>
        </select>
      </label>
      <label>
        Género
        <select
          value={value.genre}
          onChange={(e) => change({ ...value, genre: e.target.value })}
        >
          <option value="*">Todos</option>
          {options?.genres.map((g) => (
            <option key={g.name} value={'g' + g.name}>
              {g.name || 'Sin género'} · {g.count}
            </option>
          ))}
        </select>
      </label>
      <label>
        Formato
        <select
          value={value.format}
          onChange={(e) => change({ ...value, format: e.target.value })}
        >
          <option value="">Todos</option>
          {options?.formats.map((f) => (
            <option key={f}>{f}</option>
          ))}
        </select>
      </label>
      <label>
        Año
        <select
          value={value.year}
          onChange={(e) => change({ ...value, year: e.target.value })}
        >
          <option value="">Todos</option>
          {options?.years.map((y) => (
            <option key={y}>{y}</option>
          ))}
          <option value="0">Sin año</option>
        </select>
      </label>
      <button className="filter" onClick={() => change(defaults)}>
        <RotateCcw />
        Restablecer
      </button>
      {error && (
        <button className="filter" onClick={() => attempt(retry + 1)}>
          Reintentar
        </button>
      )}
    </div>
  )
}
