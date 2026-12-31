import { useEffect, useState } from 'react'
import { api } from './stream'
import type { Track } from './music'

export function parseLyrics(length: number, text: string) {
  const lines: {
    at: number
    words: string
    parts: { at: number; text: string }[]
  }[] = []
  const offset = Number(text.match(/\[offset:([+-]?\d+)\]/i)?.[1] || 0) / 1000
  const clock = /\[(\d+):(\d{2}(?:[.:]\d+)?)\]/g
  const stamp = (match: RegExpMatchArray) =>
    Number(match[1]) * 60 + Number(match[2].replace(':', '.'))
  let remaining = 256 * 1024
  for (const line of text.split(/\r?\n/)) {
    const words = line.replace(clock, '').trim()
    if (!words) continue
    const markers = Array.from(words.matchAll(/<(\d+):(\d{2}(?:[.:]\d+)?)>/g))
    const times = Array.from(line.matchAll(clock), stamp)
    for (const time of times) {
      if (lines.length >= 1500 || remaining < words.length) break
      remaining -= words.length
      const at = Math.max(0, time - offset)
      if (at >= length || !Number.isFinite(at)) continue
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
  return {
    cues: lines.map((l) => l.at),
    lyrics: lines.map((l) => l.words),
    syllables: lines.map((l) => l.parts),
  }
}

export function preference(key: string) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
export function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* Private browsing can disable storage. */
  }
}
export type Choice = 'auto' | 'local' | 'lyricsplus' | 'lrclib'
type Source = Exclude<Choice, 'auto'>
const names = {
  local: 'Biblioteca',
  lyricsplus: 'LyricsPlus',
  lrclib: 'LRCLIB',
}
type Result = Pick<Track, 'lyrics' | 'cues' | 'syllables'> & {
  plain?: string
  source: string
  status: 'loading' | 'ready' | 'missing' | 'error'
}
const empty: Result = { lyrics: [], source: '', status: 'loading' }

export function useTimedLyrics(
  track: Track,
  online: boolean,
  choice: Choice,
  attempt: number,
): Result {
  const [result, set] = useState<Result>(empty)
  const id = track.remote?.id
  useEffect(() => {
    if (!id) return
    const ac = new AbortController()
    const { signal } = ac
    async function load() {
      const order: Source[] = !online
        ? ['local']
        : choice === 'auto'
          ? ['local', 'lyricsplus', 'lrclib']
          : [choice]
      let failed = false
      for (const name of order) {
        set({ ...empty, source: names[name] })
        try {
          const local = name === 'local'
          const url = 'tracks/' + id + '/lyrics' + (local ? '' : '/' + name)
          const res = await api(url, { method: local ? 'GET' : 'POST', signal })
          const text = await res.text()
          if (signal.aborted) return
          const parsed = parseLyrics(track.length, text)
          const origin = res.headers.get('x-surko-lyrics-source')
          const source = !local
            ? names[name]
            : origin === 'embedded'
              ? 'Incrustada'
              : origin === 'elrc'
                ? 'ELRC local'
                : 'LRC local'
          const sameTime =
            parsed.cues.length > 1 && parsed.cues.at(-1) === parsed.cues[0]
          if (!parsed.lyrics.length || sameTime) {
            if (local) {
              const plain = sameTime
                ? parsed.lyrics.join('\n')
                : text
                    .replace(
                      /^\s*\[(?:ar|al|ti|by|offset|length|re|ve):[^\]\n]*\]\s*$/gim,
                      '',
                    )
                    .trim()
              if (plain) {
                set({ ...empty, plain, source, status: 'ready' })
                return
              }
            }
            continue
          }
          set({ ...parsed, source, status: 'ready' })
          return
        } catch {
          if (signal.aborted) return
          failed = true
        }
      }
      set({ ...empty, status: failed ? 'error' : 'missing' })
    }
    load()
    return () => ac.abort()
  }, [id, track, online, choice, attempt])
  return id
    ? result
    : {
        ...track,
        status: track.lyrics.length ? 'ready' : 'missing',
        source: 'Letra de muestra',
      }
}
