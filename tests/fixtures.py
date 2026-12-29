"""Create a new, isolated test library. Requires FFmpeg."""
from pathlib import Path
import subprocess
import sys
import os
os.umask(0o022)

root = Path(sys.argv[1])
root.mkdir()
music = root / "music"
music.mkdir()
(root / "data").mkdir()
songs = [
    ("Vera Norte", "A contraluz", "Donde cae el sol", "flac"),
    ("Vera Norte", "A contraluz", "Las horas", "mp3"),
    ("Vera Norte", "A contraluz", "Río de luz", "m4a"),
    ("Isla Sur", "La deriva", "Mar de fondo", "flac"),
    ("Monte Claro", "Bosque adentro", "Raíces", "opus"),
    ("Nilo Ámbar", "Órbita", "Gravedad", "ogg"),
    ("Vera Norte", "A contraluz", "Desde aquí", "wav"),
]
for i, (artist, album, title, ext) in enumerate(songs):
    folder = music / artist / album
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{i+1:02d}.{ext}"
    args = ["ffmpeg","-loglevel","error","-f","lavfi","-i",
            f"sine=frequency={220+i*30}:duration=16:sample_rate=44100",
            "-metadata",f"title={title}","-metadata",f"album={album}",
            "-metadata",f"artist={artist}","-metadata",f"track={i+1}"]
    if i < 6:
        args += ["-metadata", "genre=" + ["Rock", "Rock", "Pop", "Rock", "Folk", "Electrónica"][i]]
    if i == 0:
        args += ['-metadata','date=2004', '-metadata','EXTRA=Indie',
                 '-metadata','REPLAYGAIN_TRACK_GAIN=-5.25 dB', '-metadata','REPLAYGAIN_ALBUM_GAIN=+3.0 dB',
                 '-metadata','REPLAYGAIN_TRACK_PEAK=0.91', '-metadata','REPLAYGAIN_ALBUM_PEAK=0.96']
    if i == 3:
        args += ['-metadata','date=2010']
    if ext == 'm4a':
        args += ['-c:a', 'alac']
    if ext == 'flac':
        args += ['-sample_fmt','s32']
    subprocess.run(args+[str(path)],check=True)
    if i == 0:
        # FFmpeg combines duplicate keys. Rename this equal-length Vorbis
        # comment to create a genuine second GENRE field in the fixture.
        data = path.read_bytes()
        assert b'EXTRA=Indie' in data
        path.write_bytes(data.replace(b'EXTRA=Indie', b'GENRE=Indie', 1))
    path.with_suffix('.lrc').write_text('[00:00.00]Al filo de la tarde\n[00:04.00]Se disuelve la ciudad\n[00:08.00]Nos perdimos en el aire\n[00:12.00]Sin mirar atrás\n',encoding="utf-8")
(music/"invalid.mp3").write_bytes(b"not audio")
(music/"alias.flac").symlink_to("Vera Norte/A contraluz/01.flac")
(music/".private").mkdir()
(music/".private"/"excluded.mp3").write_bytes(b"not audio")
(music/"Isla Sur/La deriva/04.elrc").write_text(
    "[00:00.00]<00:00.00>Agua <00:02.00>clara\n[00:04.00]Olas",
    encoding="utf-8",
)
