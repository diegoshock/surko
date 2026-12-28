import { useRef, useState, type CSSProperties } from 'react'
import { Check, Layers, Palette, X } from 'lucide-react'
import { useAccount } from './accounts'
import { api, hosted } from './stream'
import { preference, remember } from './lyrics'
import { Mark } from './art'
import { motion, setMotion } from './motion'

declare const SURKO_VERSION: string

const palettes = [
  { id: 'auto', label: 'Según la portada', accent: '', sky: '' },
  { id: 'black', label: 'Negro', accent: '#f4f5f7', sky: '#000000' },
  { id: 'crimson', label: 'Rojo crimson', accent: '#ff788b', sky: '#df123f' },
  {
    id: 'electric',
    label: 'Azul eléctrico',
    accent: '#73b6ff',
    sky: '#145aff',
  },
  { id: 'teal', label: 'Verde teal', accent: '#51e0c9', sky: '#009c8b' },
  { id: 'gold', label: 'Dorado', accent: '#ffd377', sky: '#ca8209' },
  { id: 'purple', label: 'Morado', accent: '#c99aff', sky: '#892df3' },
]

const glassKey = 'surko.glass'
const finishes = [
  ['clear', 'Claro'],
  ['frosted', 'Mate'],
  ['solid', 'Sólido'],
] as const

export function useTheme() {
  const account = useAccount()
  const [glass, setGlass] = useState(() => {
    const saved = preference(glassKey)
    return finishes.find(([id]) => id === saved)?.[0] ?? 'clear'
  })
  const [waves, showWaves] = useState(motion)
  const [id, set] = useState(() =>
    hosted ? account.user.theme || 'auto' : preference('surko.theme') || 'auto',
  )
  const current = palettes.find((p) => p.id === id) ?? palettes[0]
  const [busy, wait] = useState(false)
  const [error, warn] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  async function select(next: string) {
    if (busy || next === id) return
    wait(true)
    warn(false)
    set(next)
    try {
      if (hosted) {
        await api('theme', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(next),
        })
      } else remember('surko.theme', next)
    } catch {
      set(id)
      warn(true)
    } finally {
      wait(false)
    }
  }
  const picker = (
    <>
      <button
        className="tool theme-trigger"
        title="Temas"
        aria-label="Temas"
        onClick={() => dialog.current?.showModal()}
      >
        <Palette />
      </button>
      <dialog className="themes" ref={dialog} aria-label="Temas">
        <div className="heading">
          <h2>Temas</h2>
          <button
            className="tool"
            aria-label="Cerrar"
            onClick={() => dialog.current?.close()}
          >
            <X />
          </button>
        </div>
        <div className="swatches">
          {palettes.map((p) => (
            <button
              key={p.id}
              aria-pressed={p.id === current.id}
              aria-disabled={busy}
              onClick={() => select(p.id)}
              style={
                { '--swatch': p.sky, '--light': p.accent } as CSSProperties
              }
            >
              <span className="swatch" aria-hidden="true" />
              <span>
                {p.label}
                {p.id === 'auto' && (
                  <small>El color cambia con cada álbum.</small>
                )}
              </span>
              {p.id === current.id && <Check />}
            </button>
          ))}
        </div>
        <div className="glass-control">
          <div className="preference-heading">
            <Layers />
            <div>
              <strong>Cristal de los menús</strong>
              <small>Solo en este navegador</small>
            </div>
          </div>
          <div
            className="segments"
            role="group"
            aria-label="Cristal de los menús"
          >
            {finishes.map(([value, label]) => (
              <button
                key={value}
                aria-pressed={glass === value}
                onClick={() => {
                  setGlass(value)
                  remember(glassKey, value)
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <p className="glass-fallback">
          El sistema o el navegador limita la transparencia. Los menús se
          muestran sólidos.
        </p>
        <div className="preference-heading logo-motion">
          <Mark />
          <div>
            <strong>Ondas del logo y la pestaña</strong>
            <small>Solo en este navegador</small>
          </div>
        </div>
        <div
          className="segments wave-options"
          role="group"
          aria-label="Ondas del logo y la pestaña"
        >
          {(
            [
              ['auto', 'Sistema'],
              ['on', 'Animadas'],
              ['off', 'Fijas'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              aria-pressed={waves === value}
              onClick={() => {
                setMotion(value)
                showWaves(value)
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <p role="status">
          {error
            ? 'No se pudo guardar el tema. Inténtalo de nuevo.'
            : busy
              ? 'Guardando…'
              : hosted
                ? 'El tema se guarda en tu cuenta.'
                : 'El tema se guarda en este navegador.'}
        </p>
        <small className="surko-version">Surko {SURKO_VERSION}</small>
      </dialog>
    </>
  )
  return { current, glass, picker }
}
