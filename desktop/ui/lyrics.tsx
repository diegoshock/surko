import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  AudioLines,
  ChevronDown,
  LoaderCircle,
  Mic2,
  Minus,
  Plus,
} from 'lucide-react'
import { parseLyrics, type Choice } from '../../web/lyrics'
import { request } from './connection'
import { media, type Song } from './model'

type Line = { start?: number; value: string }
type Document = { synced?: boolean; offset?: number; line?: Line[] }
type Sheet = {
  text: string[]
  cues?: number[]
  parts?: { text: string; at: number }[][]
  source: string
}
const sources = {
  local: 'LRC local',
  lyricsplus: 'LyricsPlus',
  lrclib: 'LRCLIB',
}
export type Preferences = { source: Choice; offset: number }
type Props = {
  song: Song
  time: number
  audio: HTMLAudioElement | null
  seek: (n: number) => void
  extended: boolean
  online: boolean
  enable: () => void
  preferences: Map<string, Preferences>
}

function plain(raw: string, source: string): Sheet | undefined {
  const text = raw
    .trim()
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s && !/^\[[a-z]+:.*\]$/i.test(s))
    .slice(0, 1500)
  if (text.length) return { text, source }
}

async function standard(song: Song, signal: AbortSignal) {
  const data = await request<{
    lyricsList?: { structuredLyrics?: Document[] }
  }>(media('lyrics', song.id), undefined, signal)
  let fallback: Sheet | undefined
  for (const item of data.lyricsList?.structuredLyrics ?? []) {
    const lines =
      item.line
        ?.filter((l) => typeof l.value === 'string' && l.value.trim())
        .slice(0, 1500) ?? []
    if (!lines.length) continue
    const timed = lines
      .filter((l) => Number.isFinite(l.start))
      .sort((a, b) => a.start! - b.start!)
    if (item.synced !== false && timed.length) {
      return {
        text: timed.map((l) => l.value),
        cues: timed.map((l) =>
          Math.max(0, (l.start! - (item.offset || 0)) / 1000),
        ),
        source: 'Subsonic',
      }
    }
    fallback ??= { text: lines.map((l) => l.value), source: 'Subsonic' }
  }
  return fallback
}

async function lookup(
  song: Song,
  extended: boolean,
  choice: Choice,
  signal: AbortSignal,
) {
  if (!extended) return standard(song, signal)
  const order: Exclude<Choice, 'auto'>[] =
    choice === 'auto' ? ['local', 'lyricsplus', 'lrclib'] : [choice]
  let fallback: Sheet | undefined
  let failed = false
  for (const source of order) {
    if (signal.aborted) return
    try {
      const { lyrics } = await request<{ lyrics: string }>(
        'surko',
        { action: 'lyrics', source, id: song.id },
        signal,
      )
      if (!lyrics.trim()) continue
      const parsed = parseLyrics(
        song.duration ? song.duration + 1 : Infinity,
        lyrics,
      )
      if (
        parsed.lyrics.length &&
        (source === 'local' ||
          parsed.cues.length === 1 ||
          parsed.cues[0] !== parsed.cues.at(-1))
      ) {
        return {
          text: parsed.lyrics,
          cues: parsed.cues,
          parts: parsed.syllables,
          source: sources[source],
        } as Sheet
      }
      if (source === 'local') fallback = plain(lyrics, sources[source])
    } catch {
      failed = true
    }
  }
  if (!fallback && failed) throw Error()
  return fallback
}

export function Lyrics({
  song,
  time,
  audio,
  seek,
  extended,
  online,
  enable,
  preferences,
}: Props) {
  const [prefs, update] = useState<Preferences>(
    () => preferences.get(song.id) ?? { source: 'auto', offset: 0 },
  )
  const { offset } = prefs
  const choice = online ? prefs.source : 'local'
  function change(patch: Partial<Preferences>) {
    const next = { ...prefs, ...patch }
    preferences.set(song.id, next)
    update(next)
  }
  const [adjust, adjusting] = useState(false)
  const [attempt, retry] = useState(0)
  const [pending, wait] = useState(true)
  const [failed, fail] = useState(false)
  const [sheet, set] = useState<Sheet>()
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const ac = new AbortController()
    wait(true)
    fail(false)
    set(undefined)
    lookup(song, extended, choice, ac.signal)
      .then((result) => {
        if (!ac.signal.aborted) set(result)
      })
      .catch(() => {
        if (!ac.signal.aborted) fail(true)
      })
      .finally(() => {
        if (!ac.signal.aborted) wait(false)
      })
    return () => ac.abort()
  }, [song, choice, extended, attempt])
  const at = time + offset
  const current = sheet?.cues?.findLastIndex((n) => n <= at) ?? -1
  const parts = sheet?.parts?.[current]
  // Native timeupdate may tick only four times a second. Schedule just
  // the next syllable, measuring against the audio clock again on wake.
  const [sung, highlight] = useState(-1)
  useLayoutEffect(() => {
    let timer: number | undefined
    function sync() {
      const position = (audio?.currentTime ?? time) + offset
      const index = parts?.findLastIndex((part) => part.at <= position) ?? -1
      highlight(index)
      const next = parts?.[index + 1]
      if (next && audio && !audio.paused && !audio.seeking) {
        timer = window.setTimeout(
          sync,
          Math.max(16, (next.at - position) * 1000),
        )
      }
    }
    sync()
    return () => window.clearTimeout(timer)
  }, [parts, audio, time, offset])
  const rows = useMemo(
    () =>
      sheet?.text.map((line, i) => {
        const cue = sheet.cues?.[i]
        if (cue == null) return <p key={i}>{line}</p>
        return (
          <button
            key={i}
            className={current === i ? 'lit' : i < current ? 'spent' : ''}
            aria-current={current === i || undefined}
            onClick={() => seek(Math.max(0, cue - offset + 0.01))}
          >
            {i === current && parts?.length
              ? parts.map((part, j) => (
                  <span key={j} className={j <= sung ? 'sung' : ''}>
                    {part.text}
                  </span>
                ))
              : line}
          </button>
        )
      }),
    [sheet, current, parts, sung, offset, seek],
  )
  useLayoutEffect(() => {
    const el = panel.current
    if (!el || !sheet?.cues) return
    const align = () =>
      el.scrollTo({
        top: el.querySelector<HTMLElement>('.lit')?.offsetTop ?? 0,
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches
          ? 'instant'
          : 'smooth',
      })
    const observer = new ResizeObserver(align)
    observer.observe(el)
    align()
    return () => observer.disconnect()
  }, [sheet, current])
  const picker = online ? (
    <label className="provider">
      {sheet?.source ?? (choice === 'auto' ? 'Automático' : sources[choice])}
      <ChevronDown />
      <select
        aria-label="Fuente de la letra"
        value={choice}
        onChange={(e) => change({ source: e.target.value as Choice })}
      >
        <option value="auto">Automático</option>
        <option value="local">Solo local</option>
        <option value="lyricsplus">LyricsPlus</option>
        <option value="lrclib">LRCLIB</option>
      </select>
    </label>
  ) : (
    <span>{sheet?.source}</span>
  )
  if (!sheet)
    return (
      <section className="empty no-lyrics" aria-live="polite">
        {pending ? <LoaderCircle className="spin" /> : <Mic2 />}
        <h2>
          {pending
            ? 'Buscando letra…'
            : failed
              ? 'No se pudo consultar la letra'
              : 'Sin letra sincronizada'}
        </h2>
        {!pending && (
          <>
            {extended && !online ? (
              <>
                <p>
                  Tu servidor puede consultar LyricsPlus y LRCLIB con el título,
                  el artista y la duración.
                </p>
                <button className="action" onClick={enable}>
                  Activar letras en línea
                </button>
              </>
            ) : (
              <p>
                {extended
                  ? 'Prueba otra fuente o añade un .lrc junto a la canción.'
                  : 'El servidor necesita ofrecer letras Subsonic. En Surko, actualiza a 1.5.1 para activar las letras en línea.'}
              </p>
            )}
            <div className="sync">
              {picker}
              <button className="scan" onClick={() => retry((n) => n + 1)}>
                Reintentar
              </button>
            </div>
          </>
        )}
      </section>
    )
  return (
    <>
      <div className="lyrics" ref={panel}>
        <div className={sheet.cues ? 'scroll verses' : 'plain-lyrics'}>
          {current < 0 && sheet.cues?.length ? (
            <small className="intro">
              Primera línea en {Math.ceil(sheet.cues[0] - at)} s
            </small>
          ) : null}
          {rows}
        </div>
      </div>
      <div className="sync">
        {sheet.cues ? (
          <button onClick={() => adjusting(!adjust)}>
            <AudioLines />
            {adjust
              ? 'Sincronía'
              : sheet.parts?.some((line) => line.length)
                ? 'Palabra a palabra'
                : 'Línea a línea'}
          </button>
        ) : (
          <span>Sin tiempos</span>
        )}
        {adjust && sheet.cues ? (
          <>
            <button
              className="tool"
              aria-label="Retrasar letra"
              onClick={() => change({ offset: Math.max(-4, offset - 0.25) })}
            >
              <Minus />
            </button>
            <button title="Restablecer" onClick={() => change({ offset: 0 })}>
              {offset.toFixed(2)} s
            </button>
            <button
              className="tool"
              aria-label="Adelantar letra"
              onClick={() => change({ offset: Math.min(4, offset + 0.25) })}
            >
              <Plus />
            </button>
          </>
        ) : (
          picker
        )}
      </div>
    </>
  )
}
