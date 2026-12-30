import type { Track } from './music'

export const frequencies = [60, 170, 500, 1500, 5000, 12000]
export const presets: Record<string, number[]> = {
  Plano: [0, 0, 0, 0, 0, 0],
  Cálido: [3, 2, 1, 0, -1, -1],
  Voces: [-3, -1, 1, 3, 2, 0],
  Rock: [4, 2, -1, 1, 3, 2],
  Electrónica: [5, 2, -1, 0, 2, 4],
}
export type Mode = 'off' | 'track' | 'album'
export type Tuning = {
  gain: Mode
  bands: number[]
  continuous: boolean
  fade: number
  connection: 'auto' | 'home' | 'away'
  awayRate: number
  prefetch: boolean
}

export function readTuning(raw: string | null): Tuning {
  const defaults: Tuning = {
    gain: 'off',
    bands: [...presets.Plano],
    continuous: false,
    fade: 4,
    connection: 'auto',
    awayRate: 0,
    prefetch: true,
  }
  try {
    const v = JSON.parse(raw || '{}')
    if (v.gain === 'track' || v.gain === 'album') defaults.gain = v.gain
    if (
      Array.isArray(v.bands) &&
      v.bands.length === frequencies.length &&
      v.bands.every((n: number) => Number.isInteger(n) && Math.abs(n) <= 9)
    )
      defaults.bands = v.bands
    if (v.connection === 'home' || v.connection === 'away')
      defaults.connection = v.connection
    if ([96, 160, 256].includes(v.awayRate)) defaults.awayRate = v.awayRate
    defaults.prefetch = v.prefetch !== false
    defaults.continuous = v.continuous === true
    if (Number.isInteger(v.fade) && v.fade >= 0 && v.fade <= 12)
      defaults.fade = v.fade
  } catch {
    /* Ignore damaged local preferences. */
  }
  return defaults
}

// A hint for choosing audio quality, never an access-control decision.
// Private destinations can also be reached through a VPN, hence the override.
export const network = (
  navigator as Navigator & {
    connection?: EventTarget & { type?: string; saveData?: boolean }
  }
).connection
export function away(settings: Tuning) {
  if (settings.connection !== 'auto') return settings.connection === 'away'
  if (network?.type === 'cellular' || network?.saveData) return true
  const host = location.hostname
  return !(
    host === 'localhost' ||
    host === '[::1]' ||
    /\.(local|lan)$/.test(host) ||
    (/^(?:127|10|192\.168|172\.(?:1[6-9]|2\d|3[01]))\./.test(host) &&
      /^\d+\.\d+\.\d+\.\d+$/.test(host)) ||
    /^\[(?:f[cd]|fe[89ab])/.test(host)
  )
}

// Positive gains require a known matching peak. Never amplify untagged audio.
export function gainDb(track: Track, mode: Mode) {
  const m = track.remote
  if (!m || mode === 'off') return null
  const album = mode === 'album' && m.album_gain != null
  const gain = album ? m.album_gain : m.track_gain
  const peak = album ? m.album_peak : m.track_peak
  if (gain == null) return null
  return Math.min(gain, peak ? -20 * Math.log10(peak) : 0)
}

const linear = (db: number) => 10 ** (db / 20)
export class Processing {
  private input: GainNode
  private filters: BiquadFilterNode[]
  private sources = new Map<AudioNode, { track: Track; level: GainNode }>()
  constructor(
    readonly ctx: AudioContext,
    private settings: Tuning,
  ) {
    this.input = ctx.createGain()
    let tail: AudioNode = this.input
    this.filters = frequencies.map((hz, i) => {
      const node = ctx.createBiquadFilter()
      node.type =
        i === 0
          ? 'lowshelf'
          : i === frequencies.length - 1
            ? 'highshelf'
            : 'peaking'
      node.frequency.value = Math.min(hz, ctx.sampleRate * 0.45)
      node.Q.value = 1
      tail.connect(node)
      tail = node
      return node
    })
    tail.connect(ctx.destination)
    this.update(settings)
  }
  connect(node: AudioNode, track: Track) {
    const level = this.ctx.createGain()
    level.gain.value = linear(gainDb(track, this.settings.gain) ?? 0)
    this.sources.set(node, { track, level })
    node.connect(level).connect(this.input)
  }
  disconnect(node: AudioNode) {
    node.disconnect()
    this.sources.get(node)?.level.disconnect()
    this.sources.delete(node)
  }
  update(settings: Tuning) {
    this.settings = settings
    const now = this.ctx.currentTime
    const adjust = (param: AudioParam, value: number) =>
      param.setTargetAtTime(value, now, 0.015)
    adjust(this.input.gain, linear(-Math.max(0, ...settings.bands)))
    this.filters.forEach((filter, i) => adjust(filter.gain, settings.bands[i]))
    for (const { level, track } of this.sources.values())
      adjust(level.gain, linear(gainDb(track, settings.gain) ?? 0))
  }
}
