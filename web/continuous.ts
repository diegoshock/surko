import type { Track } from './music'
import type { Processing } from './sound'

type Voice = {
  volume: GainNode
  node: AudioBufferSourceNode
  start: number
  offset: number
  end: number
  track: Track
}
const MiB = 1024 * 1024

// Only this optional mode decodes whole tracks. Never hold more than the
// current and following songs. Fall back to native streaming on large files.
export class Continuous {
  private active?: Voice
  private next?: Voice
  private pending?: AbortController
  private target?: Track
  private queued?: AbortController
  private level = 1
  private ctx: AudioContext
  private rate = 1
  private cached?: { track: Track; buffer: AudioBuffer }
  constructor(
    private graph: Processing,
    private advance: (song?: Track) => void,
  ) {
    this.ctx = graph.ctx
  }
  get playing() {
    return !!(this.active || this.pending)
  }
  get started() {
    return !!this.active
  }
  get scheduled() {
    return !!this.next
  }
  get time() {
    if (!this.active) return undefined
    const v = this.active
    return (
      v.offset +
      Math.max(0, Math.min(this.ctx.currentTime, v.end) - v.start) * this.rate
    )
  }
  volume(value: number) {
    this.level = value
    for (const voice of [this.active, this.next])
      if (voice)
        voice.volume.gain.setTargetAtTime(value, this.ctx.currentTime, 0.01)
  }
  private async decode(track: Track, signal: AbortSignal) {
    const channels = track.remote!.channels || 2
    if (
      channels > 2 ||
      track.length * this.ctx.sampleRate * channels * 4 > 96 * MiB
    )
      throw Error('PCM size')
    const response = await fetch('/api/tracks/' + track.remote!.id + '/audio', {
      signal,
    })
    const bytes = Number(response.headers.get('Content-Length'))
    if (!response.ok || !bytes || bytes > 64 * MiB) {
      void response.body?.cancel()
      throw Error('File size')
    }
    const buffer = await this.ctx.decodeAudioData(await response.arrayBuffer())
    if (!buffer.length || signal.aborted) throw Error('Canceled')
    return buffer
  }
  private make(
    track: Track,
    buffer: AudioBuffer,
    start: number,
    offset = 0,
  ): Voice {
    const node = this.ctx.createBufferSource()
    node.buffer = buffer
    node.playbackRate.value = this.rate
    const volume = this.ctx.createGain()
    volume.gain.value = this.level
    node.connect(volume)
    this.graph.connect(volume, track)
    const voice = {
      node,
      volume,
      start,
      offset,
      end: start + (buffer.duration - offset) / this.rate,
      track,
    }
    node.onended = () => {
      if (this.active !== voice) return
      this.drop(voice)
      this.cached = undefined
      this.active = this.next
      this.next = undefined
      this.target = undefined
      this.queued?.abort()
      this.queued = undefined
      this.advance(this.active?.track)
    }
    node.start(start, offset)
    return voice
  }
  async start(track: Track, position: number, rate: number) {
    this.stop()
    this.rate = rate
    const ac = new AbortController()
    this.pending = ac
    if (this.cached?.track !== track) this.cached = undefined
    try {
      const buffer =
        this.cached?.buffer ?? (await this.decode(track, ac.signal))
      if (ac.signal.aborted) return 'canceled'
      this.cached = undefined
      track.length = buffer.duration
      this.active = this.make(
        track,
        buffer,
        this.ctx.currentTime + 0.025,
        position >= buffer.duration ? 0 : position,
      )
      return 'started'
    } catch {
      return ac.signal.aborted ? 'canceled' : 'fallback'
    } finally {
      if (this.pending === ac) this.pending = undefined
    }
  }
  prepare(track?: Track) {
    if (this.target === track) return
    this.queued?.abort()
    this.drop(this.next)
    this.next = undefined
    this.target = track
    const current = this.active
    if (!track || !current) return
    const ac = new AbortController()
    this.queued = ac
    const buffer =
      track === current.track
        ? Promise.resolve(current.node.buffer!)
        : this.decode(track, ac.signal)
    void buffer
      .then((decoded) => {
        if (
          ac.signal.aborted ||
          this.active !== current ||
          this.ctx.currentTime >= current.end
        )
          return
        track.length = decoded.duration
        // Scheduling on the audio clock avoids waiting for a JS ended event.
        this.next = this.make(track, decoded, current.end)
      })
      .catch(() => {
        /* The native player takes over if decoding isn't ready. */
      })
  }
  private drop(v?: Voice) {
    if (!v) return
    v.node.onended = null
    v.node.stop()
    v.node.disconnect()
    this.graph.disconnect(v.volume)
  }
  stop() {
    this.pending?.abort()
    this.pending = undefined
    this.prepare(undefined)
    if (this.active)
      this.cached = {
        track: this.active.track,
        buffer: this.active.node.buffer!,
      }
    this.drop(this.active)
    this.active = undefined
  }
  clear() {
    this.stop()
    this.cached = undefined
  }
}
