import type { Track, Metadata } from './music'
import { Continuous } from './continuous'
import { Processing, away, readTuning, gainDb, type Tuning } from './sound'
import { preference, remember } from './lyrics'
import { Player } from './player'

export const queueLimit = 3000
export const hosted = /^https?:$/.test(location.protocol)
export async function api(path: string, init?: RequestInit) {
  const response = await fetch('/api/' + path, init)
  if (response.status === 401 && path !== 'login')
    window.dispatchEvent(new Event('session-expired'))
  if (!response.ok) throw Error(String(response.status))
  return response
}

export type Row = Metadata &
  Pick<Track, 'title' | 'artist' | 'album' | 'length'>
export function albumArt(album: string, artist: string) {
  return Array.from(album + artist).reduce(
    (n, c) => (31 * n + c.charCodeAt(0)) % 4,
    0,
  )
}
export function fromRow(row: Row): Track {
  const { title, artist, album, length, ...remote } = row
  const art = albumArt(album, row.album_artist)
  return { title, artist, album, length, art, remote, lyrics: [] }
}

const idle: Track = {
  title: 'Elige una canción',
  artist: 'Biblioteca',
  album: 'Surko',
  length: 1,
  lyrics: [],
  art: 0,
}

// Use native streaming for NAS tracks. Only the outgoing and incoming media
// elements may be active at once. The offline demo uses a separate PCM engine.
export class StreamPlayer extends Player {
  // A writer belongs to this page instance, not to the browser or account.
  // No device fingerprint or playback data needs to stay in local storage.
  readonly writer = Array.from(
    crypto.getRandomValues(new Uint8Array(16)),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('')
  private sequence = 0
  private savedAt = 0
  private lastSnapshot = ''
  private seekTimer?: number
  private syncError = false
  private relinquished = false
  private disposed = false
  constructor(
    redraw: () => void,
    readonly owner: number,
  ) {
    super(redraw)
    const volume = Number(preference(this.storage + '.volume') ?? this.volume)
    if (volume >= 0 && volume <= 1) this.volume = volume
    this.tuning = readTuning(preference(this.storage))
    this.outside = away(this.tuning)
    this.fade = this.seamless ? 0 : this.tuning.fade
    this.artistInfo = preference(this.storage + '.artists') === 'true'
  }
  private get storage() {
    return 'surko.' + this.owner + '.audio'
  }
  tuning: Tuning
  outside: boolean
  get kbps() {
    return this.outside ? this.tuning.awayRate : 0
  }
  get seamless() {
    return this.tuning.continuous && !this.kbps
  }
  connectionChanged = () => {
    if (this.outside !== away(this.tuning)) this.tune({})
  }
  artistInfo: boolean
  private graph?: Processing
  private connected = new Map<HTMLAudioElement, MediaElementAudioSourceNode>()
  private sequencePlayer?: Continuous
  private playedSeconds = 0
  private recorded = false
  private continuousStamp = 0
  private fallback = false
  get buffered() {
    return !!this.sequencePlayer?.started
  }
  get output() {
    if (
      !this.ctx ||
      (!this.sequencePlayer?.started &&
        (!this.current || !this.connected.has(this.current)))
    )
      return 'Reproductor nativo · Frecuencia no expuesta'
    return (
      (this.ctx.sampleRate / 1000).toLocaleString('es-ES') +
      ' kHz · Web Audio' +
      (this.ctx.state === 'running' ? '' : ' · Suspendido')
    )
  }
  get playbackMode() {
    if (!this.seamless)
      return this.fade ? 'Fundido de ' + this.fade + ' s' : 'Sin fundido'
    if (this.fallback) return 'Transferencia directa · Sin precarga'
    if (this.stopAfter) return 'Detener al terminar'
    return this.sequencePlayer?.scheduled
      ? 'Continua · Siguiente pista preparada'
      : 'Continua · Sin enlace programado'
  }
  get gainLabel() {
    const mode = this.tuning.gain
    if (mode === 'off') return 'Desactivado'
    const db = gainDb(this.track, mode)
    if (db == null) return 'Sin etiqueta · Sin ajuste'
    if (
      !this.graph ||
      (!this.sequencePlayer?.started &&
        (!this.current || !this.connected.has(this.current)))
    )
      return 'Sin aplicar'
    const by =
      mode === 'album' && this.track.remote?.album_gain != null
        ? 'Álbum'
        : 'Pista'
    return (
      by +
      ' · ' +
      db.toLocaleString('es-ES', { maximumFractionDigits: 2 }) +
      ' dB'
    )
  }
  artists(value: boolean) {
    this.artistInfo = value
    remember(this.storage + '.artists', String(value))
    this.redraw()
  }
  tune(change: Partial<Tuning>) {
    const before = this.tuning
    const rate = this.kbps
    const continuous = this.seamless
    this.tuning = { ...before, ...change }
    remember(this.storage, JSON.stringify(this.tuning))
    this.outside = away(this.tuning)
    this.fade = this.seamless ? 0 : this.tuning.fade
    if (this.playing) this.ensureGraph()
    this.graph?.update(this.tuning)
    if (continuous !== this.seamless || rate !== this.kbps) {
      const resume = this.playing
      this.pause(false)
      this.release(this.current)
      this.current = undefined
      this.sequencePlayer?.clear()
      this.sequencePlayer = undefined
      this.fallback = false
      if (resume) void this.play(true)
    } else if (before.fade !== this.tuning.fade) this.restart()
    this.redraw()
  }
  private link(audio: HTMLAudioElement, track: Track) {
    if (
      !this.graph ||
      this.connected.has(audio) ||
      (this.tuning.gain === 'off' && !this.tuning.bands.some(Boolean))
    )
      return
    const source = this.graph.ctx.createMediaElementSource(audio)
    this.graph.connect(source, track)
    this.connected.set(audio, source)
  }
  private ensureGraph() {
    if (
      !this.graph &&
      !this.seamless &&
      this.tuning.gain === 'off' &&
      !this.tuning.bands.some(Boolean)
    )
      return
    try {
      if (!this.graph) {
        this.ctx = new AudioContext()
        this.graph = new Processing(this.ctx, this.tuning)
      }
      if (this.ctx?.state === 'suspended')
        void this.ctx.resume().catch(() => {
          this.message = 'Pulsa reproducir para activar Web Audio.'
          this.redraw()
        })
      if (this.current) this.link(this.current, this.track)
      if (this.incoming) this.link(this.incoming, this.tracks[this.following])
    } catch {
      this.message = 'Web Audio no está disponible en este navegador.'
    }
  }
  private reportPlay(id: number) {
    void api('tracks/' + id + '/played', { method: 'POST', keepalive: true })
      .then(() => window.dispatchEvent(new Event('surko-activity')))
      .catch(() => {
        if (this.track.remote?.id === id) {
          this.message = 'No se pudo registrar esta escucha.'
          this.redraw()
        }
      })
  }
  private tickContinuous(save = true) {
    if (!this.sequencePlayer?.started) return
    const time = this.sequencePlayer.time!
    this.playedSeconds += Math.max(0, time - this.continuousStamp)
    this.continuousStamp = time
    if (
      !this.recorded &&
      this.playedSeconds >= Math.min(30, this.track.length / 2)
    ) {
      this.recorded = true
      this.reportPlay(this.track.remote!.id)
    }
    if (save && performance.now() - this.savedAt >= 10000)
      void this.checkpoint()
    if (this.since !== undefined && performance.now() - this.since >= 15000)
      this.flushTime()
  }
  private prepare() {
    if (this.sequencePlayer?.started)
      this.sequencePlayer.prepare(
        this.stopAfter ? undefined : this.tracks[this.following],
      )
  }
  private advance = (song?: Track) => {
    this.stopClock()
    this.position = 0
    this.playedSeconds = this.continuousStamp = 0
    this.recorded = false
    if (this.stopAfter) {
      this.stopAfter = false
      window.clearInterval(this.fadeTimer)
    } else if (song && this.tracks[this.following] === song) {
      this.index = this.following
      this.startClock()
      this.prepare()
    } else {
      // A slow or unsupported preload must not download the entire file again.
      this.index = this.following
      this.fallback = true
      window.clearInterval(this.fadeTimer)
      void this.play(true)
      return
    }
    void this.checkpoint()
    this.redraw()
  }
  private async continuous(automatic: boolean) {
    if (!this.graph) return false
    const player = (this.sequencePlayer ??= new Continuous(
      this.graph,
      this.advance,
    ))
    player.volume(this.volume)
    const result = player.start(this.track, this.position, this.rate)
    this.redraw()
    const status = await result
    if (
      status === 'canceled' ||
      this.disposed ||
      this.sequencePlayer !== player
    )
      return true
    if (status === 'fallback') return false
    this.continuousStamp = this.position
    this.startClock()
    this.prepare()
    window.clearInterval(this.fadeTimer)
    this.fadeTimer = window.setInterval(() => this.tickContinuous(), 150)
    void this.checkpoint(!automatic)
    this.redraw()
    return true
  }

  private async checkpoint(claim = false) {
    window.clearTimeout(this.seekTimer)
    if (this.disposed || !this.tracks.length || (this.relinquished && !claim))
      return
    if (claim) this.relinquished = false
    const snapshot = {
      ids: this.tracks.map((t) => t.remote!.id),
      index: this.index,
      position_ms: Math.max(0, Math.round(this.time * 1000)),
      source: Array.from(this.source).slice(0, 160).join(''),
    }
    const signature = JSON.stringify(snapshot)
    if (!claim && signature === this.lastSnapshot) return
    this.lastSnapshot = signature
    this.savedAt = performance.now()
    const sequence = ++this.sequence
    try {
      await api('resume', {
        method: 'PUT',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...snapshot,
          owner: this.owner,
          writer: this.writer,
          sequence,
          claim,
        }),
      })
      if (sequence === this.sequence) this.syncError = false
    } catch (e) {
      if (this.disposed || sequence !== this.sequence) return
      this.lastSnapshot = ''
      if ((e as Error).message === '409') {
        this.relinquished = true
      } else if (!this.syncError) {
        this.syncError = true
        this.message = 'No se pudo guardar el punto de escucha.'
        this.redraw()
      }
    }
  }

  flushPlayback = () => {
    this.flushTime()
    void this.checkpoint()
  }

  async beforeLogout() {
    this.pause(false)
    await this.checkpoint()
  }

  private current?: HTMLAudioElement
  private incoming?: HTMLAudioElement
  private fadeTimer?: number
  private attempted = false
  // Only the foreground element owns the timer, even during a crossfade.
  private since?: number
  private startClock = () => {
    if (this.playing && !this.current?.seeking) this.since ??= performance.now()
  }
  private stopClock = () => {
    this.flushTime()
    this.since = undefined
  }
  flushTime = () => {
    if (this.since === undefined) return
    const now = performance.now()
    const milliseconds = Math.round(now - this.since)
    if (milliseconds < 1) return
    this.since = now
    void api('activity', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({ milliseconds }),
    })
      .then(() => window.dispatchEvent(new Event('surko-activity')))
      .catch(() => {
        this.message = 'No se pudo guardar el tiempo de escucha.'
        this.redraw()
      })
  }
  private get following() {
    return this.repeat ? this.index : (this.index + 1) % this.tracks.length
  }
  get track() {
    return this.tracks[this.index] ?? idle
  }
  get playing() {
    return (
      !!this.sequencePlayer?.playing || (!!this.current && !this.current.paused)
    )
  }
  get time() {
    return (
      this.sequencePlayer?.time ?? this.current?.currentTime ?? this.position
    )
  }
  setVolume(value: number) {
    this.volume = value
    remember(this.storage + '.volume', String(value))
    this.sequencePlayer?.volume(value)
    if (this.current) this.current.volume = value
    this.mix()
    this.redraw()
  }
  private release(element?: HTMLAudioElement) {
    if (!element) return
    if (element === this.current) this.stopClock()
    element.onplaying =
      element.onwaiting =
      element.onpause =
      element.onseeking =
        null
    element.onended = element.onerror = element.onloadedmetadata = null
    element.ontimeupdate = null
    const source = this.connected.get(element)
    if (source) {
      this.graph?.disconnect(source)
      this.connected.delete(element)
    }
    element.pause()
    element.removeAttribute('src')
    element.load()
  }
  private cancelFade() {
    this.release(this.incoming)
    this.incoming = undefined
    this.attempted = false
    if (this.current) this.current.volume = this.volume
  }
  private mix() {
    const a = this.current
    if (
      !a ||
      !this.playing ||
      !this.fade ||
      this.stopAfter ||
      !isFinite(a.duration)
    )
      return
    const seconds = Math.min(
      this.fade * this.rate,
      a.duration / 2,
      this.tracks[this.following].length / 2,
    )
    const left = a.duration - a.currentTime
    if (left > seconds || left <= 0 || seconds <= 0) return
    if (!this.attempted) {
      this.attempted = true
      const next = this.makeAudio(this.tracks[this.following])
      this.incoming = next
      next.volume = 0
      next.play().catch(() => {
        if (this.incoming === next) {
          this.release(next)
          this.incoming = undefined
          a.volume = this.volume
        }
      })
    }
    if (
      this.incoming &&
      this.incoming.readyState >= 3 &&
      !this.incoming.paused
    ) {
      const gain = Math.min(1, left / seconds)
      a.volume = gain * this.volume
      this.incoming.volume = (1 - gain) * this.volume
    }
  }
  private makeAudio(track: Track) {
    const audio = new Audio()
    this.link(audio, track)
    audio.src =
      '/api/tracks/' +
      track.remote!.id +
      '/audio' +
      (this.kbps ? '?kbps=' + this.kbps : '')
    audio.volume = this.volume
    audio.playbackRate = this.rate
    return audio
  }
  private attach(audio: HTMLAudioElement) {
    this.current = audio
    audio.onplaying = this.startClock
    audio.onpause = audio.onwaiting = audio.onseeking = this.stopClock
    if (!audio.paused && audio.readyState >= 3) this.startClock()
    audio.volume = this.volume
    this.attempted = false
    const track = this.track
    const id = track.remote?.id
    if (id) {
      // Media ranges exclude skipped sections, including seeks near the end.
      let recorded = false
      // Request a server-side conversion only, with no speculative audio
      // transfer. Never retry a busy encoder on each timeupdate.
      let prepared = ''
      audio.ontimeupdate = () => {
        if (
          this.kbps &&
          this.tuning.prefetch &&
          this.current === audio &&
          !audio.paused &&
          !audio.seeking &&
          !this.incoming &&
          !this.stopAfter &&
          !this.repeat &&
          this.tracks.length > 1 &&
          audio.currentTime >= 2 &&
          audio.duration > audio.currentTime &&
          (audio.duration - audio.currentTime) / this.rate <= this.fade + 16 &&
          (!this.deadline ||
            this.deadline - Date.now() >
              (1000 * (audio.duration - audio.currentTime)) / this.rate)
        ) {
          const key =
            'tracks/' +
            this.tracks[this.following].remote!.id +
            '/prepare?kbps=' +
            this.kbps
          if (prepared !== key) {
            prepared = key
            // A failed warm-up must never stop or replace normal playback.
            void api(key, { method: 'POST' }).catch(() => {})
          }
        }
        if (this.since !== undefined && performance.now() - this.since >= 15000)
          this.flushTime()
        if (
          this.playing &&
          !audio.seeking &&
          performance.now() - this.savedAt >= 10000
        )
          void this.checkpoint()
        if (recorded) return
        if (
          this.current !== audio ||
          !isFinite(audio.duration) ||
          audio.duration <= 0
        )
          return
        const ranges = audio.played
        let seconds = 0
        for (let i = 0; i < ranges.length; i++)
          seconds += ranges.end(i) - ranges.start(i)
        if (seconds < Math.min(30, audio.duration / 2)) return
        recorded = true
        this.reportPlay(id)
      }
    }
    const onMetadata = () => {
      if (isFinite(audio.duration) && audio.duration > 0)
        track.length = audio.duration
      this.redraw()
    }
    audio.onloadedmetadata = onMetadata
    if (audio.readyState) onMetadata()
    audio.onerror = () => {
      if (this.current !== audio) return
      this.pause(false)
      this.release(audio)
      this.current = undefined
      this.message = this.kbps
        ? 'No se pudo preparar el MP3. Reintenta o elige Original en Calidad.'
        : 'No se pudo reproducir. Verifica el formato, el archivo y tu sesión.'
      this.redraw()
    }
    audio.onended = () => {
      if (this.current !== audio) return
      const next = this.incoming
      this.incoming = undefined
      this.release(audio)
      this.current = undefined
      this.position = 0
      if (this.stopAfter) {
        this.stopAfter = false
        window.clearInterval(this.fadeTimer)
        void this.checkpoint()
      } else if (next && !next.paused && !next.error) {
        this.index = this.following
        this.attach(next)
        void this.checkpoint()
      } else {
        this.release(next)
        this.select(this.following, true)
      }
      this.redraw()
    }
  }
  async play(automatic = false) {
    if (!this.tracks.length || this.playing) return
    this.message = ''
    if (this.position >= this.track.length) this.position = 0
    this.ensureGraph()
    if (this.seamless && !this.current && !this.fallback) {
      if (await this.continuous(automatic)) return
      this.fallback = true
    }
    if (!this.current) this.attach(this.makeAudio(this.track))
    const audio = this.current!
    audio.playbackRate = this.rate
    if (Math.abs(audio.currentTime - this.position) > 0.05)
      audio.currentTime = this.position
    try {
      const started = audio.play()
      void this.checkpoint(!automatic)
      this.redraw()
      await started
      if (this.current !== audio) return
      window.clearInterval(this.fadeTimer)
      this.fadeTimer = window.setInterval(() => this.mix(), 70)
    } catch (err) {
      if (this.current === audio && (err as Error).name !== 'AbortError')
        this.message = this.kbps
          ? 'No se pudo iniciar el MP3. Reintenta o elige Original en Calidad.'
          : 'No se pudo iniciar el audio. Comprueba la compatibilidad del navegador.'
    }
    this.redraw()
  }
  pause(save = true) {
    window.clearInterval(this.fadeTimer)
    this.tickContinuous(false)
    this.position = this.time
    this.sequencePlayer?.stop()
    this.stopClock()
    this.current?.pause()
    this.cancelFade()
    if (save) void this.checkpoint()
    this.redraw()
  }
  restart(change?: () => void) {
    const resume = !!this.sequencePlayer?.playing
    if (resume) this.pause(false)
    this.cancelFade()
    change?.()
    if (this.current) this.current.playbackRate = this.rate
    if (resume) void this.play(true)
    this.redraw()
  }
  seek(time: number) {
    const resume = !!this.sequencePlayer?.playing
    if (resume) this.pause(false)
    this.cancelFade()
    this.position = Math.min(this.track.length, Math.max(0, time))
    if (this.current) this.current.currentTime = this.position
    if (resume) void this.play(true)
    window.clearTimeout(this.seekTimer)
    this.seekTimer = window.setTimeout(() => void this.checkpoint(), 250)
    this.redraw()
  }
  select(index: number, automatic = false) {
    if (!this.tracks.length) return
    this.pause(false)
    this.playedSeconds = this.continuousStamp = 0
    this.recorded = this.fallback = false
    this.release(this.current)
    this.current = undefined
    this.index = (index + this.tracks.length) % this.tracks.length
    this.position = 0
    void this.play(automatic)
  }

  resume(
    tracks: Track[],
    index: number,
    position: number,
    source: string,
    play: boolean,
  ) {
    this.pause(false)
    this.playedSeconds = this.continuousStamp = 0
    this.recorded = this.fallback = false
    this.release(this.current)
    this.current = undefined
    this.tracks = tracks
    this.index = index
    this.source = source
    this.position = position
    this.repeat = false
    if (play) void this.play()
    else {
      void this.checkpoint(true)
      this.redraw()
    }
  }
  source = ''
  queue(tracks: Track[], index: number, source = '') {
    if (!tracks.length) return
    this.pause(false)
    this.source = source
    this.tracks = tracks
    this.select(index)
  }

  // Re-index the foreground track without touching its clock, ranges or
  // playback state. Only discard a pending crossfade if its target changed.
  private edit(tracks: Track[]) {
    const index = tracks.indexOf(this.track)
    if (index < 0) return
    const following = this.tracks[this.following]
    this.tracks = tracks
    this.index = index
    if (following !== tracks[this.following]) this.cancelFade()
    this.prepare()
    void this.checkpoint(true)
    this.redraw()
  }

  enqueue(track: Track, next: boolean) {
    if (track.remote?.id === this.track.remote?.id) return
    if (!this.tracks.length) {
      this.tracks = [track]
      this.index = 0
      void this.checkpoint(true)
      this.redraw()
      return true
    }
    const tracks = this.tracks.filter((t) => t.remote?.id !== track.remote?.id)
    if (tracks.length >= queueLimit) {
      this.message = `La cola admite hasta ${queueLimit} canciones. Quita una antes de añadir otra.`
      this.redraw()
      return
    }
    tracks.splice(
      next ? tracks.indexOf(this.track) + 1 : tracks.length,
      0,
      track,
    )
    this.edit(tracks)
    return true
  }

  shuffleUpcoming() {
    const tracks = this.tracks.slice()
    const first = this.index + 1
    if (first >= tracks.length - 1) return
    for (let i = tracks.length - 1; i > first; i--) {
      const j = first + Math.floor(Math.random() * (i - first + 1))
      ;[tracks[i], tracks[j]] = [tracks[j], tracks[i]]
    }
    this.edit(tracks)
  }

  move(index: number, delta: -1 | 1) {
    const tracks = this.tracks.slice()
    if (!tracks[index] || !tracks[index + delta]) return
    tracks.splice(index + delta, 0, ...tracks.splice(index, 1))
    this.edit(tracks)
  }

  remove(index: number) {
    if (index !== this.index)
      this.edit(this.tracks.filter((_, i) => i !== index))
  }

  radio(seed: Track, picks: Track[]) {
    const source = 'Radio de ' + seed.title
    this.repeat = false
    if (this.track.remote?.id !== seed.remote?.id) {
      this.queue([seed, ...picks], 0, source)
    } else {
      this.source = source
      this.cancelFade()
      this.edit([this.track, ...picks])
      if (!this.playing) void this.play()
    }
  }
  dispose() {
    this.disposed = true
    window.clearTimeout(this.seekTimer)
    window.clearTimeout(this.timer)
    this.pause(false)
    this.release(this.current)
    this.sequencePlayer?.clear()
    void this.ctx?.close()
  }
}
