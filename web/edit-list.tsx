import { useRef, useState } from 'react'
import { Pencil, X } from 'lucide-react'
import { api } from './stream'

export function EditList({
  name,
  done,
}: {
  name: string
  done: (name?: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [deleting, confirm] = useState(false)
  const [value, set] = useState(name)
  const [pending, wait] = useState(false)
  const [error, warn] = useState('')
  async function submit() {
    if (pending) return
    wait(true)
    try {
      const change = deleting
        ? { action: 'delete', name }
        : { action: 'rename', name, to: value.trim() }
      await api('playlists', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(change),
      })
      dialog.current?.close()
      done(change.to)
    } catch (e) {
      warn(
        (e as Error).message === '409'
          ? 'Ya existe una lista con ese nombre.'
          : 'No se pudo actualizar la lista.',
      )
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <button
        className="clear"
        onClick={() => {
          set(name)
          warn('')
          confirm(false)
          dialog.current?.showModal()
        }}
      >
        <Pencil />
        Editar lista
      </button>
      <dialog
        className="save-queue"
        aria-label="Editar lista"
        ref={dialog}
        onCancel={(e) => {
          if (pending) e.preventDefault()
        }}
      >
        <div className="heading">
          <h2>{deleting ? '¿Eliminar la lista?' : 'Editar lista'}</h2>
          <button
            className="tool"
            disabled={pending}
            aria-label="Cerrar"
            onClick={() => dialog.current?.close()}
          >
            <X />
          </button>
        </div>
        {deleting ? (
          <>
            <p>
              Se eliminará «{name}» de tus listas. Los archivos de música se
              conservarán.
            </p>
            <button className="action" disabled={pending} onClick={submit}>
              Confirmar eliminación
            </button>
            <button
              className="danger-link"
              disabled={pending}
              onClick={() => confirm(false)}
            >
              Cancelar
            </button>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void submit()
            }}
          >
            <label>
              Nombre de la lista
              <input
                required
                maxLength={80}
                value={value}
                onChange={(e) => set(e.target.value)}
              />
            </label>
            <button
              className="action"
              disabled={pending || !value.trim() || value.trim() === name}
            >
              Guardar cambios
            </button>
            <button
              type="button"
              disabled={pending}
              className="danger-link"
              onClick={() => {
                warn('')
                confirm(true)
              }}
            >
              Eliminar lista
            </button>
          </form>
        )}
        {error && <p role="alert">{error}</p>}
      </dialog>
    </>
  )
}
