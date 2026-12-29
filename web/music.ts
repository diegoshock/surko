// Miniaturas instrumentales originales. Los versos son marcadores de demostración.
const verse = [
  'Al filo de la tarde',
  'Se disuelve la ciudad',
  'Nos perdimos en el aire',
  'Sin mirar atrás',
  'Sobre el agua quieta',
  'El cielo cambia de color',
  'Todo vuelve a girar',
  'Donde cae el sol',
  'La noche se despierta',
  'Y el ruido queda atrás',
  'Solo queda el eco',
  'De lo que fuimos ayer',
  'En la orilla del tiempo',
  'Una luz sobre el mar',
  'Todo vuelve a girar',
  'Donde cae el sol',
]
export const themes = [
  ['#ffae76', '#f35728', '#ffd577', '#9c2620', '#1a121a'],
  ['#93dcd5', '#036379', '#adebd7', '#244268', '#041a2a'],
  ['#e0afff', '#692e93', '#ffb0ad', '#6d356d', '#210f2e'],
  ['#bfd88c', '#455c26', '#ecdb88', '#68734c', '#101e1d'],
]
export interface Metadata {
  id: number
  number: number
  disc: number
  track_gain: number | null
  album_gain: number | null
  track_peak: number | null
  album_peak: number | null
  channels: number | null
  album_artist: string
  format: string
  favorite: boolean
  hz: number | null
  bits: number | null
  bitrate: number | null
  genre: string | null
  year: number | null
}
export interface Track {
  remote?: Metadata
  cues?: number[]
  syllables?: { at: number; text: string }[][]

  title: string
  artist: string
  album: string
  art: number
  length: number
  lyrics: string[]
  buffer?: AudioBuffer
  file?: File
}
export const library: Track[] = [
  ['Donde cae el sol', 'Vera Norte', 'A contraluz'],
  ['Mar de fondo', 'Isla Sur', 'La deriva'],
  ['Gravedad', 'Nilo Ámbar', 'Órbita'],
  ['Raíces', 'Monte Claro', 'Bosque adentro'],
].map(([title, artist, album], art) => ({
  title,
  artist,
  album,
  art,
  length: 96,
  lyrics: art === 0 ? verse : [],
}))

// One eight-bar loop. Use a small wavetable to keep synthesis cheap on phones.
export function compose(art: number) {
  const rate = 44100,
    sound = new AudioBuffer({
      sampleRate: rate,
      length: 16 * rate,
      numberOfChannels: 1,
    })
  const pcm = sound.getChannelData(0)
  const sin = Float32Array.from({ length: 4096 }, (_, i) =>
    Math.sin((i * Math.PI) / 2048),
  )
  function note(
    key: number,
    start: number,
    duration: number,
    level: number,
    attack: number,
  ) {
    const step = (440 * 2 ** ((key - 69) / 12) * 4096) / rate
    const first = Math.round(start * rate)
    for (let i = 0; i < duration * rate; i++) {
      const p = step * i,
        u = i / (rate * duration)
      const envelope = Math.min(1, i / (rate * attack)) * (1 - u) ** 3
      pcm[(first + i) % pcm.length] +=
        level *
        envelope *
        (sin[p & 4095] +
          0.18 * sin[(p * 2.002) & 4095] +
          0.08 * sin[(p * 3) & 4095])
    }
  }
  const chords = [
    [41, 57, 60, 64, 67],
    [40, 55, 59, 62, 67],
    [38, 53, 57, 60, 64],
    [36, 52, 55, 59, 62],
  ]
  for (let bar = 0; bar < 8; bar++) {
    const [bass, ...chord] = chords[(bar + art) % 4].map(
      (x) => x + [0, 3, -2, 5][art],
    )
    const start = bar * 2
    note(bass, start, 3, 0.26, 0.03)
    chord.forEach((pitch, i) => note(pitch, start + 0.025 * i, 4, 0.085, 0.12))
    const melody = [0, 2, 1, 3, 1, 2, 3, 2]
    for (let j = 0; j < 8; j++) {
      if ((j + art + bar) % 3 === 0) continue
      const pitch = chord[melody[(j + art * 2) % 8]] + 12
      note(pitch, start + 0.25 * j, 1.3, 0.083, 0.009)
      note(pitch, start + 0.25 * j + 0.375, 1.6, 0.032, 0.018)
    }
    for (let j = 0; j < 2; j++) note(35, start + j, 0.32, 0.21, 0.005)
  }
  for (let i = 0; i < pcm.length; i++) {
    const phase = (2 * Math.PI * i) / pcm.length
    pcm[i] *= 0.72 + 0.19 * Math.sin(phase * 2) + 0.09 * Math.cos(phase * 5)
  }
  return sound
}
