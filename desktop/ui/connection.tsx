import { useState } from 'react'
import {
  Cloud,
  ChevronDown,
  Plus,
  X,
  ArrowRight,
  ShieldCheck,
  LoaderCircle,
} from 'lucide-react'
import { Mark } from '../../web/art'

declare const DESKTOP_VERSION: string

export async function request<T>(
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(path, {
    signal,
    ...(body !== undefined
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : {}),
  })
  if (!response.ok)
    throw Error((await response.text()).slice(0, 200) || 'No se pudo conectar.')
  return response.status === 204 ? (undefined as T) : response.json()
}
export type Connection = {
  server: string
  extended: boolean
  online: boolean
  remembered: boolean
}

export function Connect({
  ready,
  issue,
}: {
  ready: (s: Connection) => void
  issue: string
}) {
  const [key, setKey] = useState(false)
  const [error, report] = useState(issue)
  const [running, wait] = useState<'' | 'probe' | 'connect'>('')
  const busy = !!running
  const [checked, show] = useState('')
  const [network, setNetwork] = useState('windows')
  const [headers, setHeaders] = useState<number[]>([])
  const [next, increment] = useState(0)
  const [insecure, warn] = useState(false)
  async function submit(element: HTMLFormElement, mode: 'probe' | 'connect') {
    if (
      busy ||
      !element.querySelector<HTMLInputElement>('[name=url]')!.reportValidity()
    )
      return
    const form = new FormData(element)
    const field = (name: string) => String(form.get(name) || '')
    const extra = headers.map((i) => [field('header' + i), field('value' + i)])
    if (field('cfId') || field('cfSecret'))
      extra.push(
        ['CF-Access-Client-Id', field('cfId')],
        ['CF-Access-Client-Secret', field('cfSecret')],
      )
    const route = {
      url: field('url').trim(),
      headers: extra,
      windows_proxy: network === 'windows',
      ipv4: network === 'ipv4',
    }
    wait(mode)
    report('')
    show('')
    try {
      if (mode === 'probe') {
        const result = await request<{
          elapsed_ms: number
          ipv4: boolean
          windows_proxy: boolean
        }>('probe', route)
        if (result.ipv4) setNetwork('ipv4')
        show(
          'Subsonic respondió en ' +
            result.elapsed_ms.toLocaleString('es-ES') +
            ' ms' +
            (result.windows_proxy
              ? ' mediante Windows'
              : result.ipv4
                ? ' por IPv4'
                : '') +
            '. Pulsa Conectar para validar el dispositivo.',
        )
        return
      }
      ready(
        await request<Connection>('connect', {
          remember: form.has('remember'),
          config: {
            ...route,
            user: field('user'),
            secret: field('secret'),
            key,
          },
        }),
      )
    } catch (e) {
      report((e as Error).message)
    } finally {
      wait('')
    }
  }
  return (
    <div className="app desktop welcome">
      <div className="splash">
        <div className="brand">
          <Mark />
          surko
        </div>
        <div className="record" aria-hidden="true">
          <div>
            <Mark />
          </div>
        </div>
        <div className="edition">Surko Desktop · {DESKTOP_VERSION}</div>
      </div>
      <form
        className="connect glass"
        onSubmit={(event) => {
          event.preventDefault()
          void submit(event.currentTarget, 'connect')
        }}
        autoComplete="off"
        onChange={() => {
          show('')
          report('')
        }}
      >
        <fieldset disabled={busy}>
          <div className="eyebrow">SUBSONIC</div>
          <h1>Conecta tu biblioteca</h1>
          <p>
            En Surko, crea un acceso en <b>Perfil → Dispositivos</b> y usa sus
            credenciales aquí.
          </p>
          <label>
            Servidor
            <input
              name="url"
              type="url"
              required
              placeholder="https://musica.ejemplo.com"
              onChange={(e) => warn(/^http:/i.test(e.target.value))}
            />
          </label>
          {insecure && (
            <p className="warning">
              HTTP sin cifrar. Úsalo solo en una red local de confianza.
            </p>
          )}
          <div className="segments">
            {['Usuario y contraseña', 'Clave API'].map((label, i) => (
              <button
                key={label}
                type="button"
                aria-pressed={key === !!i}
                onClick={() => setKey(!!i)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className={key ? '' : 'pair'} key={String(key)}>
            {!key && (
              <label>
                Usuario
                <input
                  required
                  name="user"
                  spellCheck="false"
                  placeholder="Usuario de dispositivo"
                />
              </label>
            )}
            <label>
              {key ? 'Clave API' : 'Contraseña'}
              <input
                name="secret"
                required
                type="password"
                autoComplete="new-password"
                placeholder="••••••••••"
              />
            </label>
          </div>
          <details>
            <summary>
              <Cloud />
              Cloudflare Access y cabeceras
              <ChevronDown />
            </summary>
            <p>
              Usa un token de servicio autorizado mediante HTTPS. La sesión de
              Cloudflare de tu navegador es independiente.
            </p>
            <label>
              CF-Access-Client-Id
              <input
                name="cfId"
                type="password"
                autoComplete="new-password"
                spellCheck="false"
                placeholder="ID del cliente"
              />
            </label>
            <label>
              CF-Access-Client-Secret
              <input
                name="cfSecret"
                type="password"
                autoComplete="new-password"
                placeholder="Secreto del cliente"
              />
            </label>
            {headers.map((i) => (
              <div className="extra" key={i}>
                <input
                  name={'header' + i}
                  required
                  aria-label="Cabecera"
                  placeholder="Nombre"
                  spellCheck="false"
                />
                <input
                  name={'value' + i}
                  type="password"
                  autoComplete="new-password"
                  required
                  aria-label="Valor"
                  placeholder="Valor"
                />
                <button
                  type="button"
                  aria-label="Quitar cabecera"
                  onClick={() => {
                    show('')
                    report('')
                    setHeaders(headers.filter((n) => n !== i))
                  }}
                >
                  <X />
                </button>
              </div>
            ))}
            <button
              className="add"
              type="button"
              disabled={headers.length >= 10}
              onClick={() => {
                show('')
                report('')
                setHeaders([...headers, next])
                increment(next + 1)
              }}
            >
              <Plus />
              Añadir cabecera
            </button>
          </details>
          <label className="network">
            Conexión
            <select
              name="network"
              value={network}
              onChange={(event) => setNetwork(event.target.value)}
            >
              <option value="windows">Automática · Proxy de Windows</option>
              <option value="compat">Compatibilidad · IPv4 e IPv6</option>
              <option value="ipv4">Compatibilidad · Solo IPv4</option>
            </select>
          </label>
          <label className="remember">
            <input name="remember" type="checkbox" />
            Recordar en este Windows
            <ShieldCheck />
          </label>
          <p className="probe-hint">
            «Probar servidor» envía las cabeceras configuradas sin incluir las
            credenciales del dispositivo.
          </p>
          {checked && (
            <p className="probe-ok" role="status">
              {checked}
            </p>
          )}
          {error && (
            <p className="warning" role="alert">
              {error}
            </p>
          )}
          <div className="connect-actions">
            <button
              type="button"
              className="probe"
              onClick={(e) => void submit(e.currentTarget.form!, 'probe')}
            >
              {running === 'probe' ? (
                <>
                  <LoaderCircle className="spin" />
                  Probando…
                </>
              ) : (
                'Probar servidor'
              )}
            </button>
            <button className="action" disabled={busy}>
              {running === 'connect' ? (
                <>
                  <LoaderCircle className="spin" />
                  Conectando…
                </>
              ) : (
                <>
                  Conectar
                  <ArrowRight />
                </>
              )}
            </button>
          </div>
          {issue && (
            <button
              className="forget"
              type="button"
              disabled={busy}
              onClick={async () => {
                try {
                  await request('forget', {})
                  location.reload()
                } catch (e) {
                  report((e as Error).message)
                }
              }}
            >
              Olvidar conexión guardada
            </button>
          )}
        </fieldset>
      </form>
    </div>
  )
}
