import type { Track, Metadata } from './music'
import { Player } from './player'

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
    return !!this.current && !this.current.paused
  }
  get time() {
    return this.current?.currentTime ?? this.position
  }
  setVolume(value: number) {
    this.volume = value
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
    audio.src = '/api/tracks/' + track.remote!.id + '/audio'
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
      audio.ontimeupdate = () => {
        if (this.since !== undefined && performance.now() - this.since >= 15000)
          this.flushTime()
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
        api('tracks/' + id + '/played', {
          method: 'POST',
          keepalive: true,
        })
          .then(() => window.dispatchEvent(new Event('surko-activity')))
          .catch(() => {
            if (this.current === audio) {
              this.message = 'No se pudo registrar esta escucha.'
              this.redraw()
            }
          })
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
      this.pause()
      this.release(audio)
      this.current = undefined
      this.message =
        'No se pudo reproducir. Verifica el formato, el archivo y tu sesión.'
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
      } else if (next && !next.paused && !next.error) {
        this.index = this.following
        this.attach(next)
      } else {
        this.release(next)
        this.select(this.following)
      }
      this.redraw()
    }
  }
  async play() {
    if (!this.tracks.length || this.playing) return
    if (!this.current) this.attach(this.makeAudio(this.track))
    const audio = this.current!
    audio.playbackRate = this.rate
    if (this.position >= this.track.length) this.position = 0
    if (Math.abs(audio.currentTime - this.position) > 0.05)
      audio.currentTime = this.position
    this.message = ''
    try {
      const started = audio.play()
      this.redraw()
      await started
      if (this.current !== audio) return
      window.clearInterval(this.fadeTimer)
      this.fadeTimer = window.setInterval(() => this.mix(), 70)
    } catch (err) {
      if (this.current === audio && (err as Error).name !== 'AbortError')
        this.message =
          'No se pudo iniciar el audio. Comprueba la compatibilidad del navegador.'
    }
    this.redraw()
  }
  pause() {
    window.clearInterval(this.fadeTimer)
    this.position = this.time
    this.stopClock()
    this.current?.pause()
    this.cancelFade()
    this.redraw()
  }
  restart(change?: () => void) {
    this.cancelFade()
    change?.()
    if (this.current) this.current.playbackRate = this.rate
    this.redraw()
  }
  seek(time: number) {
    this.cancelFade()
    this.position = Math.min(this.track.length, Math.max(0, time))
    if (this.current) this.current.currentTime = this.position
    this.redraw()
  }
  select(index: number) {
    if (!this.tracks.length) return
    this.pause()
    this.release(this.current)
    this.current = undefined
    this.index = (index + this.tracks.length) % this.tracks.length
    this.position = 0
    this.play()
  }
  source = ''
  queue(tracks: Track[], index: number, source = '') {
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
    this.redraw()
  }

  enqueue(track: Track, next: boolean) {
    if (track.remote?.id === this.track.remote?.id) return
    if (!this.tracks.length) {
      this.tracks = [track]
      this.index = 0
      this.redraw()
      return true
    }
    const tracks = this.tracks.filter((t) => t.remote?.id !== track.remote?.id)
    if (tracks.length >= 300) {
      this.message =
        'La cola admite hasta 300 canciones. Quita una antes de añadir otra.'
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
    window.clearTimeout(this.timer)
    this.pause()
    this.release(this.current)
  }
}
