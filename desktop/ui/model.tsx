import { useState } from 'react'
import { Cover } from '../../web/art'
import { albumArt } from '../../web/stream'
import type { Track } from '../../web/music'

export type Song = {
  id: string
  title: string
  artist: string
  album: string
  albumId?: string
  albumArtist?: string
  track?: number
  discNumber?: number
  coverArt?: string
  duration: number
  suffix?: string
  bitDepth?: number
  samplingRate?: number
  starred?: string
}
export type Playlist = { id: string; name: string; songCount: number }

export const media = (kind: string, id: string) =>
  kind + '?id=' + encodeURIComponent(id)
export const coverUrl = (id: number) => media('cover', String(id))
export function fromTrack(t: Track): Song {
  const meta = t.remote!
  return {
    id: String(meta.id),
    title: t.title,
    album: t.album,
    artist: t.artist,
    albumArtist: meta.album_artist,
    coverArt: String(meta.id),
    duration: t.length,
    suffix: meta.format,
    track: meta.number,
    discNumber: meta.disc,
    bitDepth: meta.bits ?? undefined,
    samplingRate: meta.hz ?? undefined,
    starred: meta.favorite ? 'yes' : undefined,
  }
}

export function Artwork({
  song,
  eager = false,
}: {
  song: Song
  eager?: boolean
}) {
  const [missing, set] = useState('')
  return song.coverArt && missing !== song.coverArt ? (
    <img
      className="art"
      alt=""
      loading={eager ? 'eager' : 'lazy'}
      src={media('cover', song.coverArt)}
      onError={() => set(song.coverArt!)}
    />
  ) : (
    <Cover
      art={albumArt(song.album, song.albumArtist || song.artist)}
      small={!eager}
    />
  )
}
