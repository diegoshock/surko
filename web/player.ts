import { compose, library, type Track } from './music'

type Voice = {
  node: AudioBufferSourceNode
  fader: GainNode
  start: number
  offset: number
  index: number
}

export abstract class Player {
  tracks: Track[] = []
  index = 0
  position = 0
  ctx?: AudioContext
  abstract get playing(): boolean
  abstract get time(): number
  abstract setVolume(value: number): void
  abstract pause(): void
  abstract play(): Promise<void>
  abstract restart(change?: () => void): void
  abstract seek(time: number): void
  abstract select(index: number): void
  abstract open(file: File): Promise<boolean>
  constructor(public redraw: () => void) {}
  get track() {
    return this.tracks[this.index]
  }
  fade = 4
  rate = 1
  volume = 0.75
  repeat = false
  stopAfter = false
  timer?: number
  deadline = 0
  message = ''
  setTimer(minutes: number) {
    window.clearTimeout(this.timer)
    this.stopAfter = minutes === -1
    this.deadline = minutes > 0 ? Date.now() + minutes * 60000 : 0
    if (this.deadline)
      this.timer = window.setTimeout(() => {
        this.deadline = 0
        this.pause()
      }, minutes * 60000)
    this.restart()
  }
}

export class DemoPlayer extends Player {
  master?: GainNode
  active?: Voice
  next?: Voice
  private request = 0
  constructor(redraw: () => void) {
    super(redraw)
    this.tracks = [...library]
    this.position = 38.8
    this.track.buffer = compose(0)
  }
  get playing() {
    return !!this.active
  }
  get time() {
    if (!this.active) return this.position
    return Math.min(
      this.track.length,
      this.active.offset +
        (this.ctx!.currentTime - this.active.start) * this.rate,
    )
  }
  context() {
    if (!this.ctx) {
      this.ctx = new AudioContext()
      this.master = this.ctx.createGain()
      this.master.gain.value = this.volume
      this.master.connect(this.ctx.destination)
    }
    return this.ctx
  }
  setVolume(value: number) {
    this.volume = value
    if (this.master)
      this.master.gain.setTargetAtTime(value, this.ctx!.currentTime, 0.015)
    this.redraw()
  }
  private voice(index: number, start: number, offset: number) {
    const ctx = this.context(),
      track = this.tracks[index]
    const node = ctx.createBufferSource(),
      fader = ctx.createGain()
    node.buffer = track.buffer ??= compose(track.art)
    node.loop = !track.file
    node.playbackRate.value = this.rate
    node.connect(fader).connect(this.master!)
    node.start(start, offset % node.buffer.duration)
    node.stop(start + (track.length - offset) / this.rate)
    return { index, node, fader, start, offset }
  }
  private schedule() {
    const now = this.active!
    const end = now.start + (this.track.length - now.offset) / this.rate
    if (!this.stopAfter) {
      const i = this.repeat ? this.index : (this.index + 1) % this.tracks.length
      const fade = Math.min(
        this.fade,
        (end - now.start) / 2,
        this.tracks[i].length / (2 * this.rate),
      )
      this.next = this.voice(i, end - fade, 0)
      if (fade > 0) {
        now.fader.gain
          .setValueAtTime(1, end - fade)
          .linearRampToValueAtTime(0, end)
        this.next.fader.gain
          .setValueAtTime(0, end - fade)
          .linearRampToValueAtTime(1, end)
      }
    }
    now.node.onended = () => {
      if (this.active !== now) return
      this.active = this.next
      this.next = undefined
      this.position = 0
      if (this.active) {
        this.index = this.active.index
        this.schedule()
      } else this.stopAfter = false
      this.redraw()
    }
  }
  pause() {
    this.request++
    this.position = this.time
    for (const voice of [this.active, this.next]) {
      if (!voice) continue
      voice.node.onended = null
      voice.node.stop()
      voice.node.disconnect()
    }
    this.active = this.next = undefined
    this.redraw()
  }
  async play() {
    if (this.playing) return
    const id = ++this.request
    try {
      await this.context().resume()
      if (id !== this.request) return
      if (this.position >= this.track.length) this.position = 0
      this.active = this.voice(this.index, this.ctx!.currentTime, this.position)
      this.schedule()
      this.message = ''
    } catch {
      this.pause()
      this.message = 'No se pudo iniciar el audio en este navegador.'
    }
    this.redraw()
  }
  restart(change?: () => void) {
    const resume = this.playing
    this.pause()
    change?.()
    if (resume) this.play()
  }
  seek(time: number) {
    this.restart(
      () => (this.position = Math.min(this.track.length, Math.max(0, time))),
    )
  }
  select(index: number) {
    this.pause()
    this.index = (index + this.tracks.length) % this.tracks.length
    this.track.buffer ??= compose(this.track.art)
    this.position = 0
    this.play()
  }
  async open(file: File) {
    try {
      if (file.size > 48 * 1024 * 1024) throw Error()
      const ctx = this.context()
      await ctx.resume()
      const buffer = await ctx.decodeAudioData(await file.arrayBuffer())
      if (buffer.duration < 1) throw Error()
      // Limit the demo to a single user recording in memory.
      const entry: Track = {
        title: file.name.replace(/\.[^.]+$/, ''),
        album: 'Archivo local',
        artist: 'Este dispositivo',
        length: buffer.duration,
        lyrics: [],
        art: 1,
        buffer,
        file,
      }
      this.tracks = [...library, entry]
      this.select(library.length)
      return true
    } catch {
      this.message =
        'Prueba con un audio compatible de 1 segundo o más y hasta 48 MB.'
      this.redraw()
      return false
    }
  }
}
