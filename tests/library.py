"""Integration tests against the disposable library created by fixtures.py."""
import http.client
import json
import os
from pathlib import Path
import time
import tempfile
import subprocess
from urllib.parse import urlparse

root = Path(os.environ["SURKO_FIXTURE"])
music = root / "music"
key = os.environ["SURKO_TEST_PASSWORD"]
target = urlparse(os.environ.get("SURKO_URL", "http://127.0.0.1:4690"))
cookie = ""
assert target.hostname in ("127.0.0.1", "localhost")
assert (music / "invalid.mp3").read_bytes() == b"not audio"

def request(method, route, expected=200, body=None, headers=None):
    conn = http.client.HTTPConnection(target.hostname, target.port, timeout=10)
    h = dict(headers or {})
    if cookie:
        h["Cookie"] = cookie
    if body is not None:
        h["Content-Type"] = "application/json"
    conn.request(method, "/api/" + route, json.dumps(body) if body is not None else None, h)
    resp = conn.getresponse()
    data = resp.read()
    conn.close()
    assert resp.status == expected, (route, resp.status, expected)
    return resp.headers, data

def get(route):
    return json.loads(request("GET", route)[1])

def login():
    global cookie
    headers, _ = request("POST", "login", 204, {"username":"admin","password":key})
    assert "HttpOnly" in headers["Set-Cookie"]
    cookie = headers["Set-Cookie"].split(";")[0]

def scan(trigger=True):
    if trigger:
        request("POST","scan",202)
    for _ in range(200):
        status = get("status")
        if not status["busy"]:
            assert not status["failed"]
            return status
        time.sleep(.05)
    raise AssertionError("Scan timeout")

for path in ["tracks","tracks/1/cover?size=96","tracks/1/portrait?size=384","tracks/1/audio","tracks/1/audio?kbps=96","tracks/1/cover","tracks/1/lyrics","status","metrics","facets"]:
    request("GET",path,401)
request("POST","scan",401)
request("POST","tracks/1/prepare?kbps=96",401)
request("POST","login",401,{"username":"admin","password":"wrong"})
login()
scan(False)
assert scan()["updated"] == 0
page = get("tracks")
assert (page["total"],page["albums"],page["artists"]) == (7,4,4),page
assert len(get("tracks?offset=4")["items"]) == 3
assert get("tracks?q=orbita")["items"][0]["artist"] == "Nilo Ámbar"
track = get("tracks?q=donde")["items"][0]
assert track["bits"]==24 and track["hz"]==44100
assert (track["track_gain"],track["album_gain"],track["track_peak"],track["album_peak"]) == (-5.25,3.0,0.91,0.96)
assert get("tracks?q=horas")["items"][0]["track_gain"] is None
endpoint = "tracks/" + str(track["id"])
if os.environ.get("CHECK_PERSISTENCE"):
    assert track["favorite"]
request("PUT",endpoint+"/favorite",204,True)
assert get("tracks?favorites=true&q=donde")["total"] == 1
facets = get("facets")
assert "FLAC" in facets["formats"] and facets["years"] == [2010, 2004]
assert get("tracks?genre=rock&format=FLAC")["total"] == 2
assert get("tracks?genre=electronica")["total"] == 1
assert get("tracks?genre=")["total"] == 1
assert get("tracks?year=0")["total"] == 5
for mode in ["ordered", "shuffle"]:
    filtered = get("tracks?genre=indie&format=FLAC&year=2004&favorites=true&playback=" + mode)
    assert [s["id"] for s in filtered["items"]] == [track["id"]]
for order in ["title","album","artist","year","added","longest","shortest"]:
    sorted_tracks = get("tracks?sort=" + order)["items"]
    assert get("tracks?playback=ordered&sort=" + order)["items"] == sorted_tracks
    assert get("tracks?sort=" + order + "&offset=3")["items"] == sorted_tracks[3:]
assert get("tracks?sort=year")["items"][0]["title"] == "Mar de fondo"
request("GET","tracks?sort=invalid",400)
request("POST",endpoint+"/prepare",400)
request("POST",endpoint+"/prepare?kbps=999",400)
request("POST",endpoint+"/prepare?kbps=96",204)
stats = get("metrics")
assert stats["entries"] >= 1 and stats["bytes"] > 0 and not stats["busy"]
assert request("GET", endpoint+"/audio?kbps=96")[1].startswith(b"ID3")
hit = get("metrics")
assert hit["hits"] > stats["hits"] and hit["conversions"] == stats["conversions"]
assert b"tarde" in request("GET",endpoint+"/lyrics")[1]
file = music / "Vera Norte/A contraluz/01.flac"
original = file.read_bytes()
size = len(original)
url = endpoint+"/audio"
request("GET", url+"?kbps=999", 400)
for song in page["items"]:
    for rate in ([96,160,256] if song["id"] == track["id"] else [96]):
        mp3 = f'tracks/{song["id"]}/audio?kbps={rate}'
        headers, audio = request("GET", mp3)
        assert headers["Content-Type"] == "audio/mpeg"
        assert audio.startswith(b"ID3") and abs(len(audio)*8/16000-rate) < 2
        h, chunk = request("GET", mp3, 206, headers={"Range":"bytes=123-456"})
        assert h["Content-Range"] == f"bytes 123-456/{len(audio)}" and chunk == audio[123:457]
        assert request("GET", mp3)[1] == audio
assert request("GET",url)[1]==original
assert int(request("HEAD",url)[0]["Content-Length"])==size
for span,start,end in [("0-127",0,127), ("128-",128,size-1),("-30",size-30,size-1),("10-9999999",10,size-1)]:
    h,data = request("GET",url,206,headers={"Range":"bytes="+span})
    assert h["Content-Range"]==f"bytes {start}-{end}/{size}"
    assert data==original[start:end+1]
for span in ["9999999-", "5-0", "invalid", "0-3,7-9"]:
    assert request("GET",url,416,headers={"Range":"bytes="+span})[0]["Content-Range"]==f"bytes */{size}"
request("GET","tracks/999999/audio",404)
cover = file.with_name("cover.png")
if cover.exists():
    assert request("GET",endpoint+"/cover")[1]==cover.read_bytes()
    assert request("GET",endpoint+"/portrait?fallback=true")[1]==cover.read_bytes()
else:
    request("GET",endpoint+"/cover",204)
# An album with guest credits, a repeated track number on another disc and a
# second album of the same name by a different artist.
with tempfile.TemporaryDirectory(dir=music) as folder:
    base = Path(folder)
    for disc, number, artist, by in [(2,1,"Duo","Duo"),(1,2,"Guest","Duo"),(1,1,"Duo","Duo"),(1,1,"Solo","Solo")]:
        path = base / by / "Live"
        path.mkdir(parents=True,exist_ok=True)
        subprocess.run(["ffmpeg","-loglevel","error","-i",str(file),"-map_metadata","-1","-c","copy",
                        "-metadata","album=Live","-metadata","artist="+artist,"-metadata","album_artist="+by,
                        "-metadata",f"disc={disc}","-metadata",f"track={number}",str(path/f"{disc}-{number}.flac")],check=True)
    scan()
    items = get("tracks?album=Live&album_artist=Duo")["items"]
    assert [(t["disc"],t["number"]) for t in items] == [(1,1),(1,2),(2,1)]
    assert get("artist?name=Duo")["count"] == 3
    assert get("artist?name=Guest")["albums"][0]["track"]["album_artist"] == "Duo"
    assert get("artist?name=Solo")["related"] == []
    photo = base / "Duo/artist.png"
    photo.write_bytes((Path(__file__).resolve().parents[1]/"docs/icon.png").read_bytes())
    route = f"tracks/{items[0]['id']}/portrait"
    assert request("GET",route)[1] == photo.read_bytes()
    photo.unlink()
    photo.symlink_to(Path(__file__).resolve().parents[1]/"docs/icon.png")
    request("GET",route,204)
scan()
request("GET","artist?name=Duo",404)
# Multiple tracks can share a cover, and a new sidecar need not change the audio.
def fixture_image(output, shape):
    subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i",
                    f"testsrc2=size={shape}:rate=1", "-frames:v", "1", "-threads", "1",
                    str(output)], check=True)

def dimensions(data):
    return subprocess.check_output(["ffprobe", "-loglevel", "error", "-show_entries",
                                    "stream=width,height", "-of", "csv=s=x:p=0", "-"],
                                   input=data).strip()

with tempfile.TemporaryDirectory(dir=music) as folder:
    album = Path(folder)
    (album/"one.flac").hardlink_to(file)
    (album/"two.flac").hardlink_to(file)
    art = album/"cover.jpg"
    fixture_image(art, "1200x800")
    subprocess.run(["ffmpeg", "-loglevel", "error", "-i", str(file), "-i", str(art),
                    "-map", "0:a", "-map", "1:v", "-c", "copy", "-metadata", "title=Embedded test", "-disposition:v", "attached_pic",
                    str(album/"embedded.flac")], check=True)
    existing = {t["id"] for t in get("tracks")["items"]}
    scan()
    ids = [t["id"] for t in get("tracks")["items"] if t["id"] not in existing]
    assert len(ids) == 3
    routes = [f"tracks/{i}/cover" for i in ids]
    first = routes[0]
    for bad in ["0", "128", "999999", "oops"]:
        request("GET", first+"?size="+bad, 400)
    before = get("metrics")["thumbnails"]
    data = art.read_bytes()
    assert request("GET", first)[1] == data
    for route in routes:
        h, thumb = request("GET", route+"?size=96")
        assert h["Cache-Control"] == "private, no-store"
        assert h["Content-Type"] == "image/jpeg" and dimensions(thumb) == b"96x64"
        assert len(thumb) < len(data)
    stats = get("metrics")["thumbnails"]
    assert stats["generated"] == before["generated"] + 1 and stats["hits"] == before["hits"] + 2
    assert stats["original_bytes"] == before["original_bytes"] + len(data)*3
    assert stats["served_bytes"] == before["served_bytes"] + len(thumb)*3
    assert dimensions(request("GET", first+"?size=384")[1]) == b"384x256"
    photo = album/"artist.webp"
    portrait = f"tracks/{ids[0]}/portrait?fallback=true&size=96"
    assert request("GET", portrait)[1] == thumb
    fixture_image(photo, "600x800")
    assert dimensions(request("GET", portrait)[1]) == b"72x96"
    photo.unlink()
    photo.symlink_to(art)
    assert request("GET", portrait)[1] == thumb
    photo.unlink()
    replacement = album/"replacement.jpg"
    fixture_image(replacement, "800x1200")
    replacement.replace(art)
    assert scan()["updated"] == 0
    assert dimensions(request("GET", first+"?size=96")[1]) == b"64x96"
    art.write_bytes(b"\xff\xd8\xffbroken")
    request("GET", first+"?size=96", 204)
    assert get("metrics")["thumbnails"]["failures"] == before["failures"] + 1
    art.unlink()
    art.symlink_to(album/"one.flac")
    scan()
    embedded = get("tracks?q=Embedded%20test")["items"][0]["id"]
    assert request("GET", f"tracks/{embedded}/cover")[1] == data
    assert request("GET", f"tracks/{embedded}/cover?size=96")[1] == thumb
    for i in ids:
        if i != embedded:
            request("GET", f"tracks/{i}/cover?size=96", 204)
scan()
# Make changes only to a new fixture in this disposable test directory.
extra = music / "temporary.flac"
with extra.open("xb") as writer:
    writer.write(original)
extra.chmod(0o644)
try:
    assert scan()["updated"] == 1
    assert get("tracks")["total"] == 8
    extra_id = max(t["id"] for t in get("tracks")["items"])
    extra.touch()
    assert scan()["updated"] == 1
    # Preserve even a listen-only track when a mount disappears.
    request("POST", f"tracks/{extra_id}/played", 204)
    fallback = next(t["id"] for t in page["items"] if t["id"] != track["id"])
    request("PUT", "resume", 204, dict(owner=1, writer=os.urandom(16).hex(),
            sequence=1, claim=True, ids=[track["id"], extra_id, fallback],
            index=1, position_ms=4500, source="Temporal"))
    extra.unlink()
    assert scan()["missing"] == 1
    saved = get("resume?owner=1&full=true")
    assert saved["skipped"] == 1 and saved["replaced"] and saved["position_ms"] == 0
    assert saved["index"] == 1 and saved["items"][1]["id"] == fallback
    assert scan()["missing"] == 0
    assert get("tracks")["total"] == 7
    extra.write_bytes(original)
    assert scan()["updated"] == 1
    saved = get("resume?owner=1")
    assert saved["items"][0]["id"] == extra_id and saved["position_ms"] == 4500
    assert extra_id in [t["id"] for t in get("tracks")["items"]]
    request("PUT", f"tracks/{extra_id}/favorite", 204, True)
    request("PUT", f"tracks/{extra_id}/playlists", 204, dict(name="Temporal", add=True))
    extra.unlink()
    extra.symlink_to(file)
    request("GET",f"tracks/{extra_id}/audio",404)
    assert scan()["missing"] == 1
    assert get("tracks")["total"] == 7
    assert get("tracks?q=donde")["items"][0]["favorite"]
    assert get("tracks?playlist=Temporal")["total"] == 0
    extra.unlink()
    extra.write_bytes(original)
    assert scan()["missing"] == 0
    restored = get("tracks?playlist=Temporal")["items"][0]
    assert restored["id"] == extra_id and restored["favorite"]
    assert extra.read_bytes() == original
    request("PUT", f"tracks/{extra_id}/playlists", 204, dict(name="Temporal", add=False))
    request("PUT", f"tracks/{extra_id}/favorite", 204, False)
finally:
    extra.unlink(missing_ok=True)
    scan()
request("POST","logout",204)
request("GET",url,401)
print("OK — acceso, campos, favoritos, búsqueda, rangos, cambios, enlaces y cierre de sesión")
