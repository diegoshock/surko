import { preference, remember } from './lyrics'

const key = 'surko.logoMotion'
const media = matchMedia('(prefers-reduced-motion: reduce)')
const saved = preference(key)
export type Motion = 'auto' | 'on' | 'off'
export let motion: Motion = saved === 'on' || saved === 'off' ? saved : 'auto'

const listeners = new Set<(active: boolean) => void>()
function enabled() {
  return motion === 'auto' ? !media.matches : motion === 'on'
}
function refresh() {
  for (const listener of listeners) listener(enabled())
}
media.addEventListener?.('change', refresh)

export function setMotion(next: Motion) {
  motion = next
  remember(key, next)
  refresh()
}

export function watchMotion(listener: (active: boolean) => void) {
  listeners.add(listener)
  listener(enabled())
  return () => {
    listeners.delete(listener)
  }
}
