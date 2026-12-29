import { frequencies, presets, type Mode } from './sound'
import type { StreamPlayer } from './stream'
import { RotateCcw } from 'lucide-react'

export function Equalizer({ p }: { p: StreamPlayer }) {
  const { gain, bands } = p.tuning
  const name = Object.keys(presets).find((key) =>
    presets[key].every((db, i) => bands[i] === db),
  )
  const margin = Math.max(...bands, 0)
  const heights = bands.map((db, i) => [(i + 0.5) * 60, 42 - db * 4])
  const curve = heights
    .map(([x, y], i) =>
      i === 0
        ? 'M' + x + ' ' + y
        : 'C' +
          (x - 30) +
          ' ' +
          heights[i - 1][1] +
          ' ' +
          (x - 30) +
          ' ' +
          y +
          ' ' +
          x +
          ' ' +
          y,
    )
    .join(' ')
  return (
    <section className="equalizer">
      <label>
        ReplayGain
        <select
          aria-label="ReplayGain"
          value={gain}
          onChange={(e) => p.tune({ gain: e.target.value as Mode })}
        >
          <option value="off">Desactivado</option>
          <option value="track">Por pista</option>
          <option value="album">Por álbum</option>
        </select>
      </label>
      <p>
        {gain === 'off'
          ? 'Usa las etiquetas de volumen de tus archivos.'
          : p.gainLabel +
            (gain === 'album' ? ' · Si falta el álbum, se usa la pista.' : '')}
      </p>
      <div className="heading">
        <h3>Ecualizador</h3>
        <button
          onClick={() => p.tune({ bands: presets.Plano })}
          aria-label="Restablecer ecualizador"
        >
          <RotateCcw /> Plano
        </button>
      </div>
      <div className="eq-presets">
        {Object.entries(presets)
          .slice(1)
          .map(([label, values]) => (
            <button
              key={label}
              aria-pressed={label === name}
              onClick={() => p.tune({ bands: values })}
            >
              {label}
            </button>
          ))}
      </div>
      <div className="eq-panel">
        <svg viewBox="0 0 360 84" aria-hidden="true" preserveAspectRatio="none">
          <defs>
            <linearGradient id="eq-fill" x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="currentColor" stopOpacity=".28" />
              <stop offset="1" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path
            d="M0 42H360"
            stroke="currentColor"
            strokeDasharray="3 4"
            opacity=".44"
          />
          <path d={curve + 'V84H30Z'} fill="url(#eq-fill)" />
          <path d={curve} fill="none" stroke="currentColor" strokeWidth="2.5" />
          {heights.map(([x, y]) => (
            <circle key={x} cx={x} cy={y} r="3.5" fill="currentColor" />
          ))}
        </svg>
        <div className="eq-bands">
          {bands.map((db, i) => (
            <label key={i}>
              <span>
                {db > 0 ? '+' : ''}
                {db}
              </span>
              <input
                type="range"
                min="-9"
                max="9"
                step="1"
                aria-label={frequencies[i] + ' Hz'}
                aria-valuetext={db + ' dB'}
                value={db}
                onChange={(e) =>
                  p.tune({
                    bands: bands.map((old, j) =>
                      i === j ? +e.target.value : old,
                    ),
                  })
                }
              />
              {['60', '170', '500', '1,5k', '5k', '12k'][i]}
            </label>
          ))}
        </div>
      </div>
      <p>
        {name || 'Personalizado'} ·{' '}
        {margin ? 'Margen de ' + margin + ' dB' : 'Sin realce'} · Frecuencias en
        Hz
      </p>
    </section>
  )
}
