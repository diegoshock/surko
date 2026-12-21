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
export function fromRow(row: Row): Track {
  const { title, artist, album, length, ...remote } = row
  const art = Array.from(album + row.album_artist).reduce(
    (n, c) => (31 * n + c.charCodeAt(0)) % 4,
    0,
  )
  return { title, artist, album, length, art, remote, lyrics: [] }
}

function applyLyrics(track: Track, text: string) {
  const lines: {
    at: number
    words: string
    parts: { at: number; text: string }[]
  }[] = []
  const offset = Number(text.match(/\[offset:([+-]?\d+)\]/i)?.[1] || 0) / 1000
  const clock = /\[(\d+):(\d{2}(?:[.:]\d+)?)\]/g
  const stamp = (match: RegExpMatchArray) =>
    Number(match[1]) * 60 + Number(match[2].replace(':', '.'))
  for (const line of text.split(/\r?\n/)) {
    const words = line.replace(clock, '').trim()
    if (!words) continue
    const markers = Array.from(words.matchAll(/<(\d+):(\d{2}(?:[.:]\d+)?)>/g))
    const times = Array.from(line.matchAll(clock), stamp)
    for (const time of times) {
      const at = Math.max(0, time - offset)
      if (at >= track.length) continue
      const parts = markers
        .map((marker, i) => ({
          at: Math.max(0, stamp(marker) + time - times[0] - offset),
          text: words.slice(
            marker.index! + marker[0].length,
            markers[i + 1]?.index,
          ),
        }))
        .filter((part) => part.text.length)
      if (markers[0]?.index)
        parts.unshift({ at, text: words.slice(0, markers[0].index) })
      lines.push({
        at,
        parts,
        words: parts.length ? parts.map((part) => part.text).join('') : words,
      })
    }
  }
  lines.sort((a, b) => a.at - b.at)
  track.cues = lines.map((l) => l.at)
  track.lyrics = lines.map((l) => l.words)
  track.syllables = lines.map((l) => l.parts)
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
  private localURL?: string
  private fadeTimer?: number
  private attempted = false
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
    element.onended = element.onerror = element.onloadedmetadata = null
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
    audio.src = track.remote
      ? '/api/tracks/' + track.remote.id + '/audio'
      : this.localURL!
    audio.volume = this.volume
    audio.playbackRate = this.rate
    return audio
  }
  private attach(audio: HTMLAudioElement) {
    this.current = audio
    audio.volume = this.volume
    this.attempted = false
    const track = this.track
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
    if (track.remote && !track.cues) {
      api('tracks/' + track.remote.id + '/lyrics')
        .then((r) => r.text())
        .then((text) => {
          applyLyrics(track, text)
          this.redraw()
        })
        .catch(() => {})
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
  queue(tracks: Track[], index: number) {
    this.tracks = tracks
    this.select(index)
    if (this.localURL) URL.revokeObjectURL(this.localURL)
    this.localURL = undefined
  }
  async open(file: File) {
    if (this.localURL) URL.revokeObjectURL(this.localURL)
    this.localURL = URL.createObjectURL(file)
    this.tracks = [
      {
        file,
        title: file.name,
        artist: 'Este dispositivo',
        album: 'Archivo local',
        length: 1,
        art: 1,
        lyrics: [],
      },
    ]
    this.select(0)
    return true
  }
  dispose() {
    window.clearTimeout(this.timer)
    this.pause()
    this.release(this.current)
    if (this.localURL) URL.revokeObjectURL(this.localURL)
  }
}
