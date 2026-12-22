import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Check,
  Copy,
  Eye,
  EyeOff,
  Plus,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react'
import { api } from './stream'

type Kind = 'subsonic' | 'apikey' | 'addon'
type Device = { id: string; label: string; kind: Kind; base: string }
type Pairing = {
  device: Device
  password?: string
  apiKey?: string
  manifest?: string
}
const names: Record<Kind, string> = {
  subsonic: 'Subsonic',
  apikey: 'Clave API de OpenSubsonic',
  addon: 'Complemento de ReChord',
}

function Field({
  label,
  value,
  secret = false,
}: {
  label: string
  value: string
  secret?: boolean
}) {
  const [visible, show] = useState(!secret)
  const [copied, setCopied] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const [manual, select] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2200)
    } catch {
      // Clipboard API requires a secure context. On a LAN via HTTP,
      // select the field so the browser can offer its native copy command.
      show(true)
      requestAnimationFrame(() => {
        input.current?.focus()
        input.current?.select()
        select(true)
      })
    }
  }
  return (
    <div className="pair-field">
      <label htmlFor={'pair-' + label.replaceAll(' ', '-')}>{label}</label>
      <div>
        <input
          id={'pair-' + label.replaceAll(' ', '-')}
          ref={input}
          readOnly
          value={value}
          type={visible ? 'text' : 'password'}
          autoComplete="off"
          onFocus={(e) => e.currentTarget.select()}
        />
        {secret && (
          <button
            className="tool"
            aria-label={visible ? 'Ocultar' : 'Mostrar'}
            onClick={() => show(!visible)}
          >
            {visible ? <EyeOff /> : <Eye />}
          </button>
        )}
        <button className="tool" aria-label={'Copiar ' + label} onClick={copy}>
          {copied ? <Check /> : <Copy />}
        </button>
      </div>
      {manual && <small>Usa la opción Copiar de tu dispositivo.</small>}
    </div>
  )
}

export function Devices({ close }: { close: () => void }) {
  const [items, set] = useState<Device[]>([])
  const [error, notify] = useState('')
  const [pending, wait] = useState(false)
  const [kind, change] = useState<Kind>('subsonic')
  const [label, edit] = useState('')
  const [base, address] = useState(location.origin)
  const [pairing, created] = useState<Pairing>()
  const [removing, confirm] = useState<string>()
  const [adding, add] = useState(false)

  useEffect(() => {
    const ac = new AbortController()
    api('devices', { signal: ac.signal })
      .then((res) => res.json())
      .then(set)
      .catch(() => {
        if (!ac.signal.aborted)
          notify('No se pudo cargar la lista de dispositivos.')
      })
    return () => ac.abort()
  }, [])

  async function pair() {
    wait(true)
    notify('')
    try {
      const response: Pairing = await (
        await api('devices', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            label: label.trim(),
            kind,
            base: base.trim(),
          }),
        })
      ).json()
      created(response)
      set((previous) => [response.device, ...previous])
      edit('')
      add(false)
    } catch (e) {
      notify(
        (e as Error).message === '409'
          ? 'Se alcanzó el máximo de 64 dispositivos. Revoca uno para continuar.'
          : 'Comprueba el nombre y la dirección del servidor. Usa la dirección base sin /rest ni parámetros.',
      )
    } finally {
      wait(false)
    }
  }
  async function revoke(id: string) {
    wait(true)
    notify('')
    try {
      await api('devices/' + encodeURIComponent(id), { method: 'DELETE' })
      set((previous) => previous.filter((d) => d.id !== id))
      confirm(undefined)
    } catch {
      notify('No se pudo revocar el acceso.')
    } finally {
      wait(false)
    }
  }
  return (
    <section className="devices">
      <div className="heading">
        {!pairing && (
          <button
            disabled={pending}
            className="tool"
            aria-label="Volver"
            onClick={() => {
              notify('')
              adding ? add(false) : close()
            }}
          >
            <ArrowLeft />
          </button>
        )}
        <h2>
          {pairing
            ? 'Acceso creado'
            : adding
              ? 'Nuevo dispositivo'
              : 'Dispositivos'}
        </h2>
        <Smartphone />
      </div>
      {pairing ? (
        <div>
          <strong>{pairing.device.label}</strong>
          {pairing.manifest ? (
            <>
              <p>
                En ReChord, añade esta URL en Fuentes. El enlace es privado y
                permite buscar y reproducir música.
              </p>
              <Field label="URL" value={pairing.manifest} secret />
            </>
          ) : pairing.apiKey ? (
            <>
              <p>
                En ReChord Navi, abre Fuentes → Navidrome. Guarda los datos
                anteriores antes de cambiar de servidor. Introduce primero la
                URL, deja Usuario vacío y pega la clave en Contraseña o clave
                API. Si usas Cloudflare Access, completa sus dos campos en la
                app.
              </p>
              <Field label="Servidor" value={pairing.device.base} />
              <Field label="Clave API" value={pairing.apiKey} secret />
            </>
          ) : (
            <>
              <p>
                En tu cliente, selecciona Subsonic o Navidrome. Usa estos datos
                y conserva las cabeceras que necesite tu proxy.
              </p>
              <Field label="Servidor" value={pairing.device.base} />
              <Field label="Usuario" value={pairing.device.id} />
              <Field label="Contraseña" value={pairing.password!} secret />
            </>
          )}
          <p>Guarda el acceso ahora. Si lo pierdes, revócalo y crea otro.</p>
          <button className="action" onClick={() => created(undefined)}>
            <Check />
            Listo
          </button>
        </div>
      ) : adding ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void pair()
          }}
        >
          <label>
            Tipo de conexión
            <select
              value={kind}
              onChange={(e) => change(e.target.value as Kind)}
            >
              <option value="subsonic">Subsonic / Navidrome</option>
              <option value="apikey">ReChord Navi · clave API</option>
              <option value="addon">ReChord · URL de complemento</option>
            </select>
          </label>
          <label>
            Nombre del dispositivo
            <input
              required
              maxLength={60}
              value={label}
              onChange={(e) => edit(e.target.value)}
              placeholder="Mi teléfono"
              autoComplete="off"
            />
          </label>
          <label>
            Dirección del servidor
            <input
              type="url"
              required
              value={base}
              onChange={(e) => address(e.target.value)}
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <p>
            {kind === 'addon'
              ? 'La versión oficial de ReChord requiere una dirección HTTPS válida.'
              : kind === 'apikey'
                ? 'En ReChord Navi usa la URL HTTPS final de Surko, sin /rest ni redirecciones. Las cabeceras se configuran en la app.'
                : 'Usa la dirección de Surko accesible desde el teléfono, sin /rest. ReChord Navi requiere HTTPS.'}
          </p>
          {base.trim().toLowerCase().startsWith('http:') && (
            <p className="warning">
              {kind === 'subsonic'
                ? 'HTTP no cifra el tráfico. Úsalo solo en una red privada de confianza.'
                : 'Cambia la dirección a HTTPS para crear el acceso.'}
            </p>
          )}
          <button
            className="action"
            type="submit"
            disabled={
              pending ||
              !label.trim() ||
              !base.trim() ||
              (kind !== 'subsonic' &&
                !base.trim().toLowerCase().startsWith('https://'))
            }
          >
            Crear acceso
          </button>
        </form>
      ) : (
        <>
          <p>
            Crea un acceso por dispositivo para escuchar y descargar música sin
            compartir tu contraseña. Puedes revocarlo cuando quieras.
          </p>
          <button
            className="action"
            onClick={() => {
              confirm(undefined)
              notify('')
              add(true)
            }}
          >
            <Plus />
            Añadir dispositivo
          </button>
          {items.map((d) => (
            <div key={d.id} className="paired">
              <div>
                <b>{d.label}</b>
                <small>
                  {names[d.kind]} · {d.id}
                </small>
              </div>
              {removing === d.id ? (
                <>
                  <button
                    disabled={pending}
                    className="warning"
                    onClick={() => revoke(d.id)}
                  >
                    Revocar
                  </button>
                  <button
                    className="tool"
                    aria-label="Cancelar"
                    onClick={() => confirm(undefined)}
                  >
                    <X />
                  </button>
                </>
              ) : (
                <button
                  className="tool"
                  aria-label={'Revocar acceso de ' + d.label}
                  onClick={() => confirm(d.id)}
                >
                  <Trash2 />
                </button>
              )}
            </div>
          ))}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
