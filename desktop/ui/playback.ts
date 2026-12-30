import type { Summary } from '../../web/activity'
import type { Checkpoint } from '../../web/resume'
import type { Song } from './model'
import { request } from './connection'

// One writer per window. Do not let a timer or an automatic track change
// take the queue back from another player.
export class Playback {
  readonly writer = crypto.randomUUID().replaceAll('-', '')
  private sequence = 0
  private relinquished = false
  private signature = ''
  private lastSave = 0
  private elapsed = 0
  private lastTick = 0
  private lastPosition = 0
  private current?: { ids: number[]; index: number; source: string }
  private savingTime?: Promise<void>
  constructor(
    readonly enabled: boolean,
    private warn: (message: string) => void,
  ) {}

  readPoint = async (full: boolean, signal: AbortSignal) =>
    (
      await request<{ resume: Checkpoint | null }>(
        'surko',
        { action: 'resume', full },
        signal,
      )
    ).resume
  activity = async (signal: AbortSignal) => {
    await this.flushTime()
    return (
      await request<{ activity: Summary }>(
        'surko',
        { action: 'activity' },
        signal,
      )
    ).activity
  }

  // The server keeps up to 3000 distinct tracks. Keep the current one in
  // the snapshot even when a large local playback queue exceeds that limit.
  begin(
    items: Song[],
    index: number,
    position: number,
    source: string,
    claim: boolean,
  ) {
    if (!this.enabled) return
    void this.flushTime()
    this.lastTick = 0
    this.lastPosition = position
    this.signature = ''
    const first = Math.max(0, Math.min(index - 1500, items.length - 3000))
    const ids = [
      ...new Set(items.slice(first, first + 3000).map((t) => Number(t.id))),
    ]
    this.current = {
      ids,
      index: ids.indexOf(Number(items[index].id)),
      source: Array.from(source).slice(0, 160).join(''),
    }
    this.save(position, claim)
  }
  mark(a: HTMLAudioElement) {
    if (!this.enabled) return
    const now = performance.now()
    if (this.lastTick && !a.seeking) {
      // Bound elapsed time by both clocks. Seeking or buffering adds no minutes.
      const advanced = (a.currentTime - this.lastPosition) * 1000
      if (advanced > 0) this.elapsed += Math.min(advanced, now - this.lastTick)
    }
    this.lastTick = a.paused || a.seeking ? 0 : now
    this.lastPosition = a.currentTime
    if (this.elapsed >= 15000) void this.flushTime()
    if (now - this.lastSave >= 10000 && !a.seeking) this.save(a.currentTime)
  }
  stop(a: HTMLAudioElement) {
    if (!this.enabled || !this.current) return
    this.mark(a)
    this.lastTick = 0
    this.save(a.currentTime)
    void this.flushTime()
  }
  flushTime = () => {
    const milliseconds = Math.floor(this.elapsed)
    if (!milliseconds) return this.savingTime
    this.elapsed -= milliseconds
    this.savingTime = request('surko', { action: 'elapsed', milliseconds })
      .then(() => {})
      .catch(() => this.warn('No se pudo sincronizar el tiempo de escucha.'))
    return this.savingTime
  }
  save(position: number, claim = false) {
    if (!this.current || (this.relinquished && !claim)) return
    if (claim) this.relinquished = false
    const position_ms = Math.max(0, Math.round(position * 1000))
    const signature = this.current.index + ':' + position_ms
    if (!claim && signature === this.signature) return
    this.signature = signature
    this.lastSave = performance.now()
    const sequence = ++this.sequence
    const snapshot = {
      ...this.current,
      position_ms,
      writer: this.writer,
      sequence,
      claim,
    }
    void request<{ saved: boolean }>('surko', { action: 'save', snapshot })
      .then(({ saved }) => {
        if (this.sequence === sequence) this.relinquished = !saved
      })
      .catch(() => {
        if (this.sequence !== sequence) return
        this.signature = ''
        this.warn('No se pudo guardar el punto de escucha.')
      })
  }
}
