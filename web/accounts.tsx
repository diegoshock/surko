import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
  type FormEvent,
} from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Activity,
  Check,
  ChevronRight,
  Copy,
  KeyRound,
  LogOut,
  FolderSync,
  Plus,
  ShieldCheck,
  Smartphone,
  Users,
  X,
} from 'lucide-react'
import { PerformancePanel } from './performance'
import { Maintenance, type LibraryScan } from './scan'
import { Mark } from './art'
import { Devices } from './devices'
import { hosted } from './stream'

type User = {
  id: number
  username: string
  theme?: string
  admin: boolean
  enabled: boolean
  two_factor: boolean
}
type Account = { user: User; update: (user: User) => void }
const account = createContext<Account | null>(null)
export function useAccount() {
  return useContext(account)!
}

async function request(
  path: string,
  body?: unknown,
  method = body === undefined ? 'GET' : 'POST',
) {
  const res = await fetch('/api/' + path, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    if (res.status === 401 && (path.startsWith('users') || path === 'logout'))
      window.dispatchEvent(new Event('session-expired'))
    throw Error(String(res.status))
  }
  return res
}
function message(
  e: unknown,
  conflict = 'Los datos han cambiado. Vuelve a intentarlo.',
) {
  switch ((e as Error).message) {
    case '400':
    case '422':
      return 'Revisa el usuario y la contraseña. Usa al menos 12 caracteres para la contraseña.'
    case '401':
      return 'Los datos no coinciden o el código ya caducó. Prueba con un código nuevo.'
    case '403':
      return 'No tienes permisos para realizar esta acción.'
    case '409':
      return conflict
    case '429':
      return 'Demasiados intentos. Espera cinco minutos y vuelve a intentarlo.'
    default:
      return 'No se pudo completar la solicitud. Comprueba la conexión con Surko.'
  }
}
function Username({
  initial = '',
  remember = true,
}: {
  initial?: string
  remember?: boolean
}) {
  return (
    <label>
      Usuario
      <input
        name="username"
        autoComplete={remember ? 'username' : 'off'}
        autoCapitalize="none"
        spellCheck={false}
        required
        maxLength={40}
        pattern="[a-zA-Z0-9._@\-]+"
        title="Letras sin tildes, números, punto, guion, guion bajo o @"
        defaultValue={initial}
      />
    </label>
  )
}
function Password({
  label = 'Contraseña',
  name = 'password',
  fresh = false,
}: {
  label?: string
  name?: string
  fresh?: boolean
}) {
  return (
    <label>
      {label}
      <input
        name={name}
        autoComplete={fresh ? 'new-password' : 'current-password'}
        type="password"
        required
        minLength={fresh ? 12 : 1}
        maxLength={256}
        placeholder={fresh ? 'Mínimo 12 caracteres' : undefined}
      />
    </label>
  )
}
function Code({
  label = 'Código de verificación',
  numeric = false,
}: {
  label?: string
  numeric?: boolean
}) {
  return (
    <label>
      {label}
      <input
        name="code"
        type="text"
        autoCapitalize="none"
        spellCheck={false}
        autoComplete="one-time-code"
        required
        inputMode={numeric ? 'numeric' : 'text'}
        maxLength={numeric ? 6 : 80}
        pattern={numeric ? '[0-9]{6}' : undefined}
      />
    </label>
  )
}

export function AccessGate({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User>()
  const [page, show] = useState<
    'setup' | 'login' | 'recover' | 'otp' | 'loading'
  >('loading')
  const [error, notify] = useState('')
  const [busy, wait] = useState(false)
  const [pending, challenge] = useState<{
    username: string
    password: string
  }>()
  useEffect(() => {
    if (!hosted) return
    const expire = () => location.reload()
    window.addEventListener('session-expired', expire)
    request('auth')
      .then((r) => r.json())
      .then((res) => {
        setUser(res.user)
        show(res.setup ? 'setup' : 'login')
      })
      .catch((e) => notify(message(e)))
    return () => window.removeEventListener('session-expired', expire)
  }, [])
  if (!hosted) return children
  if (user)
    return (
      <account.Provider value={{ user, update: setUser }}>
        {children}
      </account.Provider>
    )
  const setup = page === 'setup',
    recover = page === 'recover',
    otp = page === 'otp',
    login = page === 'login'
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const fields = Object.fromEntries(new FormData(e.currentTarget))
    if ((setup || recover) && fields.password !== fields.repeat) {
      notify('Las contraseñas no coinciden.')
      return
    }
    const credentials = otp
      ? pending!
      : { username: String(fields.username), password: String(fields.password) }
    wait(true)
    notify('')
    try {
      const reply = await request(otp ? 'login' : page, {
        ...credentials,
        code: fields.code,
      })
      if (reply.status === 202) {
        challenge(credentials)
        show('otp')
        return
      }
      const state = await (await request('auth')).json()
      if (!state.user) throw Error('401')
      challenge(undefined)
      setUser(state.user)
    } catch (e) {
      notify(
        message(
          e,
          'La cuenta ya se creó. Recarga la página para iniciar sesión.',
        ),
      )
    } finally {
      wait(false)
    }
  }
  const title = setup
    ? 'Crea tu administrador'
    : recover
      ? 'Recupera tu cuenta'
      : otp
        ? 'Verificación en dos pasos'
        : 'Iniciar sesión'
  return (
    <main className="gate">
      <div className="vinyl" aria-hidden="true">
        <div>
          <Mark />
        </div>
      </div>
      <form key={page} onSubmit={submit} className="credentials">
        <div className="brand">
          <Mark />
          surko
        </div>
        {page === 'loading' ? (
          error ? (
            <button type="button" onClick={() => location.reload()}>
              Reintentar
            </button>
          ) : (
            <p>Conectando…</p>
          )
        ) : (
          <>
            <h1>{title}</h1>
            {setup || recover ? (
              <>
                <p>
                  {setup
                    ? 'Crea la primera cuenta con un código temporal de Unraid.'
                    : 'El cambio desactiva el segundo factor y revoca los accesos de esta cuenta.'}{' '}
                  Ejecuta en la terminal del servidor y pega el código antes de
                  15 minutos.
                </p>
                <code className="command">
                  docker exec surko surko {setup ? 'setup' : 'recover USUARIO'}
                </code>
                <Code label="Código de la consola" />
              </>
            ) : null}
            {otp ? (
              <>
                <p>
                  Introduce el código de tu app de autenticación o uno de tus
                  códigos de recuperación.
                </p>
                <Code />
              </>
            ) : (
              <>
                <Username />
                <Password
                  fresh={!login}
                  label={recover ? 'Nueva contraseña' : 'Contraseña'}
                />
                {!login && (
                  <Password name="repeat" label="Repetir contraseña" fresh />
                )}
              </>
            )}
            <button className="action" disabled={busy}>
              {setup
                ? 'Crear administrador'
                : recover
                  ? 'Restablecer acceso'
                  : otp
                    ? 'Verificar'
                    : 'Entrar'}{' '}
              <ArrowRight />
            </button>
            {error && <p role="alert">{error}</p>}
            {!setup && (
              <button
                type="button"
                disabled={busy}
                className="minor"
                onClick={() => {
                  notify('')
                  challenge(undefined)
                  show(login ? 'recover' : 'login')
                }}
              >
                {login ? 'Recuperar acceso' : 'Volver al inicio de sesión'}
              </button>
            )}
          </>
        )}
      </form>
    </main>
  )
}

function UsersPanel() {
  const { user } = useAccount()
  const [rows, set] = useState<User[]>([])
  const [error, notify] = useState('')
  const [busy, wait] = useState(false)
  const [adding, add] = useState(false)
  const [confirm, ask] = useState(0)
  async function refresh() {
    set(await (await request('users')).json())
  }
  useEffect(() => {
    refresh().catch((e) => notify(message(e)))
  }, [])
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    if (f.get('password') !== f.get('repeat')) {
      notify('Las contraseñas no coinciden.')
      return
    }
    wait(true)
    notify('')
    try {
      await request('users', {
        username: f.get('username'),
        password: f.get('password'),
        admin: f.has('admin'),
      })
      add(false)
      await refresh()
    } catch (e) {
      notify(message(e, 'Ya existe una cuenta con ese nombre.'))
    } finally {
      wait(false)
    }
  }
  async function toggle(u: User) {
    wait(true)
    notify('')
    try {
      await request('users/' + u.id, { enabled: !u.enabled }, 'PATCH')
      ask(0)
      await refresh()
    } catch (e) {
      notify(message(e))
    } finally {
      wait(false)
    }
  }
  return (
    <>
      {adding ? (
        <form className="credentials" onSubmit={save}>
          <Username remember={false} />
          <Password fresh />
          <Password name="repeat" label="Repetir contraseña" fresh />
          <label className="admin-toggle">
            <input type="checkbox" name="admin" />
            Permitir administrar usuarios y escanear música
          </label>
          <div className="form-buttons">
            <button className="action" disabled={busy}>
              Crear usuario
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                add(false)
                notify('')
              }}
            >
              Cancelar
            </button>
          </div>
        </form>
      ) : (
        <>
          <p>
            Todos pueden escuchar la biblioteca. Cada cuenta tiene sus listas,
            favoritos y dispositivos.
          </p>
          <button
            className="action"
            onClick={() => {
              add(true)
              ask(0)
              notify('')
            }}
          >
            <Plus />
            Añadir usuario
          </button>
          {rows.map((u) => (
            <div className="member" key={u.id}>
              <div>
                <b>
                  {u.username}
                  {u.id === user.id ? ' · Tú' : ''}
                </b>
                <small>
                  {u.admin ? 'Administrador' : 'Usuario'} ·{' '}
                  {u.enabled
                    ? u.two_factor
                      ? '2FA activo'
                      : 'Sin 2FA'
                    : 'Suspendido'}
                </small>
              </div>
              {u.id !== 1 &&
                u.id !== user.id &&
                (confirm === u.id ? (
                  <div className="form-buttons">
                    <button
                      disabled={busy}
                      className="warning"
                      onClick={() => toggle(u)}
                    >
                      Confirmar
                    </button>
                    <button
                      aria-label="Cancelar"
                      disabled={busy}
                      onClick={() => ask(0)}
                    >
                      <X />
                    </button>
                  </div>
                ) : (
                  <button disabled={busy} onClick={() => ask(u.id)}>
                    {u.enabled ? 'Suspender' : 'Reactivar'}
                  </button>
                ))}
              {confirm === u.id && (
                <p>
                  {u.enabled
                    ? 'Se cerrarán las sesiones y se bloquearán sus dispositivos.'
                    : 'La cuenta y sus dispositivos volverán a tener acceso.'}
                </p>
              )}
            </div>
          ))}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  )
}

function Security() {
  const { user, update } = useAccount()
  const [mode, select] = useState<'menu' | 'password' | 'confirm' | 'disable'>(
    'menu',
  )
  const [enrollment, enroll] = useState<{ qr: string; secret: string }>()
  const [codes, save] = useState<string[]>([])
  const [error, notify] = useState('')
  const [info, say] = useState('')
  const [busy, wait] = useState(false)
  async function start() {
    wait(true)
    notify('')
    say('')
    try {
      enroll(await (await request('security/enroll', {})).json())
      select('confirm')
    } catch (e) {
      notify(message(e))
    } finally {
      wait(false)
    }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const body = Object.fromEntries(new FormData(e.currentTarget))
    if (mode === 'password' && body.new_password !== body.repeat) {
      notify('Las contraseñas no coinciden.')
      return
    }
    notify('')
    say('')
    wait(true)
    try {
      const response = await (
        await request('security/' + mode, {
          password: body.password,
          new_password: body.new_password,
          code: body.code,
        })
      ).json()
      if (mode !== 'password')
        update({ ...user, two_factor: mode === 'confirm' })
      if (response.codes) save(response.codes)
      else
        say(
          mode === 'password'
            ? 'Contraseña actualizada.'
            : 'Verificación en dos pasos desactivada.',
        )
      enroll(undefined)
      select('menu')
    } catch (e) {
      notify(
        message(e, 'Vuelve a empezar la configuración para generar otro QR.'),
      )
    } finally {
      wait(false)
    }
  }
  if (codes.length)
    return (
      <>
        <h3>Guarda tus códigos de recuperación</h3>
        <p>
          El segundo factor ya está activo. Cada código sirve una sola vez.
          Guárdalos en un gestor de contraseñas antes de cerrar.
        </p>
        <textarea
          className="recovery"
          rows={8}
          aria-label="Códigos de recuperación"
          readOnly
          value={codes.join('\n')}
          onFocus={(e) => e.currentTarget.select()}
        />
        <div className="form-buttons">
          <button className="action" onClick={() => save([])}>
            <Check />
            Guardados
          </button>
          <button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(codes.join('\n'))
                say('Copiados')
              } catch {
                document
                  .querySelector<HTMLTextAreaElement>('.recovery')
                  ?.select()
                say('Usa la opción Copiar.')
              }
            }}
          >
            <Copy />
            Copiar
          </button>
        </div>
        <p role="status">{info}</p>
      </>
    )
  return (
    <>
      {mode === 'menu' ? (
        <>
          <h3>Verificación en dos pasos</h3>
          <p>
            {user.two_factor
              ? 'Activa. Surko te pedirá un código al iniciar sesión en la web.'
              : 'Añade un código temporal de una app como Google Authenticator, Aegis o 2FAS a tu contraseña.'}
          </p>
          <button
            className="action"
            disabled={busy}
            onClick={() => {
              notify('')
              say('')
              user.two_factor ? select('disable') : void start()
            }}
          >
            <ShieldCheck />
            {user.two_factor ? 'Desactivar 2FA' : 'Activar 2FA'}
          </button>
          <button
            className="device-link"
            disabled={busy}
            onClick={() => {
              select('password')
              say('')
              notify('')
            }}
          >
            <KeyRound />
            <span>Cambiar contraseña</span>
            <ChevronRight />
          </button>
        </>
      ) : (
        <form className="credentials" onSubmit={submit}>
          {enrollment && (
            <>
              <p>
                Escanea el QR con tu app o introduce la clave manualmente.
                Tienes 10 minutos para confirmar.
              </p>
              <img
                className="qr"
                src={'data:image/png;base64,' + enrollment.qr}
                alt="Código QR para tu autenticador"
              />
              <code className="command">{enrollment.secret}</code>
            </>
          )}
          <Password label="Contraseña actual" />
          {mode === 'password' && (
            <>
              <Password label="Nueva contraseña" name="new_password" fresh />
              <Password label="Repetir contraseña" name="repeat" fresh />
            </>
          )}
          {(user.two_factor || mode === 'confirm') && (
            <Code numeric={mode === 'confirm'} />
          )}
          {user.two_factor && (
            <p>También puedes usar un código de recuperación.</p>
          )}
          <div className="form-buttons">
            <button className="action" disabled={busy}>
              {mode === 'confirm'
                ? 'Confirmar activación'
                : mode === 'disable'
                  ? 'Desactivar 2FA'
                  : 'Guardar contraseña'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                select('menu')
                notify('')
                enroll(undefined)
              }}
            >
              Cancelar
            </button>
          </div>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {info && <p role="status">{info}</p>}
    </>
  )
}

export function Profile({
  beforeLogout,
  close,
  scan,
}: {
  beforeLogout: () => Promise<void> | undefined
  close: () => void
  scan: LibraryScan
}) {
  const ctx = useAccount()
  const [section, open] = useState<
    'profile' | 'users' | 'devices' | 'security' | 'maintenance' | 'metrics'
  >('profile')
  const [error, notify] = useState('')
  const back = () => open('profile')
  if (!hosted)
    return (
      <>
        <div className="heading">
          <h2>Surko Web</h2>
          <button className="tool" aria-label="Cerrar" onClick={close}>
            <X />
          </button>
        </div>
        <p>
          Demo con cuatro pistas instrumentales. Los archivos que abras se
          quedan en tu navegador.
        </p>
      </>
    )
  const { user } = ctx
  return (
    <>
      <button
        className="tool profile-close"
        aria-label="Cerrar"
        onClick={close}
      >
        <X />
      </button>
      {section === 'devices' ? (
        <Devices close={back} />
      ) : (
        <section className="devices account" key={section}>
          <div className="heading">
            {section !== 'profile' && (
              <button className="tool" aria-label="Volver" onClick={back}>
                <ArrowLeft />
              </button>
            )}
            <h2>
              {section === 'profile'
                ? user.username
                : section === 'users'
                  ? 'Usuarios'
                  : section === 'maintenance'
                    ? 'Archivos faltantes'
                    : section === 'metrics'
                      ? 'Rendimiento'
                      : 'Seguridad'}
            </h2>
          </div>
          {section === 'metrics' && user.admin ? (
            <PerformancePanel />
          ) : section === 'maintenance' && user.admin ? (
            <Maintenance scan={scan} />
          ) : section === 'users' ? (
            <UsersPanel />
          ) : section === 'security' ? (
            <Security />
          ) : (
            <>
              <p>
                {user.admin ? 'Administrador' : 'Usuario'} · Biblioteca privada
              </p>
              <button className="device-link" onClick={() => open('security')}>
                <ShieldCheck />
                <span>
                  <b>Seguridad</b>
                  <small>
                    {user.two_factor ? '2FA activo' : 'Activar 2FA'} · Cambiar
                    contraseña
                  </small>
                </span>
                <ChevronRight />
              </button>
              {user.admin && (
                <button className="device-link" onClick={() => open('users')}>
                  <Users />
                  <span>
                    <b>Usuarios</b>
                    <small>Crear y administrar cuentas</small>
                  </span>
                  <ChevronRight />
                </button>
              )}
              {user.admin && (
                <button
                  className="device-link"
                  onClick={() => open('maintenance')}
                >
                  <FolderSync />
                  <span>
                    <b>Quitar archivos faltantes</b>
                    <small>Reescanear la biblioteca del NAS</small>
                  </span>
                  <ChevronRight />
                </button>
              )}
              {user.admin && (
                <button className="device-link" onClick={() => open('metrics')}>
                  <Activity />
                  <span>
                    <b>Rendimiento</b>
                    <small>CPU, memoria, carátulas y audio</small>
                  </span>
                  <ChevronRight />
                </button>
              )}
              <button className="device-link" onClick={() => open('devices')}>
                <Smartphone />
                <span>
                  <b>Dispositivos</b>
                  <small>Subsonic, Navidrome y ReChord</small>
                </span>
                <ChevronRight />
              </button>
              <button
                className="action"
                onClick={async () => {
                  try {
                    await beforeLogout()
                    await request('logout', {})
                    location.reload()
                  } catch (e) {
                    notify(message(e))
                  }
                }}
              >
                <LogOut />
                Cerrar sesión
              </button>
              {error && <p role="alert">{error}</p>}
            </>
          )}
        </section>
      )}
    </>
  )
}
