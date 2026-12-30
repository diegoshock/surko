"""Client interoperability on a disposable, local fixtures.py library."""
import hashlib
import http.client
import json
import os
from pathlib import Path
import secrets
import time
from urllib.parse import urlencode, urlsplit
import xml.etree.ElementTree as ET

root = Path(os.environ["SURKO_FIXTURE"])
music = root / "music"
assert (music / "invalid.mp3").read_bytes() == b"not audio"
key = os.environ["SURKO_TEST_PASSWORD"]
target = urlsplit(os.environ.get("SURKO_URL", "http://127.0.0.1:4690"))
assert target.hostname in ("127.0.0.1", "localhost")
origin = "https://music.example.org"
proxy = {"CF-Access-Client-Id": "test", "CF-Access-Client-Secret": "example", "X-Test": "test"}
cookie = {}


def request(path, status=200, method="GET", body=None, headers=None):
    conn = http.client.HTTPConnection(target.hostname, target.port, timeout=10)
    conn.request(method, path, body, {**proxy, **(headers or {})})
    response = conn.getresponse()
    data = response.read()
    conn.close()
    assert response.status == status, (response.status, status)
    assert "no-store" in response.headers["Cache-Control"]
    return response.headers, data


def web(path, method="GET", value=None, status=200):
    headers, data = request("/api/" + path, status, method,
                            json.dumps(value) if value is not None else None,
                            {**cookie, "Content-Type": "application/json"})
    if path == "login" and status == 204:
        cookie["Cookie"] = headers["Set-Cookie"].split(";")[0]
    return json.loads(data) if data else None


def pair(kind, base=origin, status=200):
    return web("devices", "POST", {"kind": kind, "label": "Test", "base": base}, status)


def revoke(pairing):
    web("devices/" + pairing["device"]["id"], "DELETE", status=204)


def scan():
    web("scan", "POST", status=202)
    for _ in range(200):
        status = web("status")
        if not status["busy"]:
            assert not status["failed"]
            return
        time.sleep(.05)
    raise AssertionError("Scan timeout")


web("devices", status=401)
pair("subsonic", status=401)
web("login", "POST", {"username": "admin", "password": key}, 204)
pair("addon", "http://music.example.org", 400)
pair("apikey", "http://music.example.org", 400)
pair("addon", "https://user:pass@example.org", 400)
pair("subsonic", origin + "/rest", 400)
pair("invalid", status=400)
access = pair("subsonic")
user = access["device"]["id"]
password = access["password"]
assert password != key and password not in json.dumps(web("devices"))
web("login", "POST", {"username": "admin", "password": password}, 401)
salt = secrets.token_urlsafe(18)
token = hashlib.md5((password + salt).encode()).hexdigest()
auth = dict(u=user, v="1.16.1", c="surko-test", f="json")
signed = dict(auth, t=token, s=salt)


def rest(name, params=signed, **kw):
    return "/rest/" + name + ".view?" + urlencode({**params, **kw})


def call(name, params=signed, error=None, **kw):
    data = json.loads(request(rest(name, params, **kw))[1])["subsonic-response"]
    if error is not None:
        assert data["status"] == "failed" and data["error"]["code"] == error
    else:
        assert data["status"] == "ok", (name, data.get("error"))
    return data


assert call("ping")["openSubsonic"]
call("ping", t="0" * 32, error=40)
call("ping", auth, p=key, error=40)
call("ping", auth, p="enc:" + password.encode().hex())
call("ping", auth, p=password)
call("ping", {"f": "json"}, error=10)
call("getUser", username="someone-else", error=50)
assert call("getUser")["user"]["streamRole"]
assert call("getMusicFolders")["musicFolders"]["musicFolder"][0]["id"] == 1
form = urlencode({**signed, "query": "rio de luz"})
post = request("/rest/search3", method="POST", body=form,
               headers={"Content-Type": "application/x-www-form-urlencoded"})[1]
assert json.loads(post)["subsonic-response"]["searchResult3"]["song"][0]["title"] == "Río de luz"
song = call("search3", query="donde")["searchResult3"]["song"][0]
track = song["id"]
assert song["displayAlbumArtist"] == "Vera Norte" and song["channelCount"] == 1
assert song["bitDepth"] == 24 and song["samplingRate"] == 44100
assert call("getSong", id=track)["song"] == song
assert {"name": "songLyrics", "versions": [1]} in call("getOpenSubsonicExtensions")["openSubsonicExtensions"]
lyrics = call("getLyricsBySongId", id=track)["lyricsList"]["structuredLyrics"][0]
assert lyrics["synced"] and lyrics["line"][1] == {"value": "Se disuelve la ciudad", "start": 4000}
other = call("search3", query="Mar de fondo")["searchResult3"]["song"][0]
xml = ET.fromstring(request(rest("getLyricsBySongId", id=other["id"], f="xml"))[1])
assert xml.find(".//{*}line").text == "Agua clara"
assert call("getAlbum", id=song["albumId"])["album"]["song"][0] == song
assert call("getArtist", id=song["artistId"])["artist"]["album"][0]["id"] == song["albumId"]
assert call("getArtists")["artists"]["index"]
assert call("getMusicDirectory", id=song["albumId"])["directory"]["child"][0] == song
assert call("getAlbumList2", type="alphabeticalByName", size=1)["albumList2"]["album"]
call("getSong", id="invalid", error=70)
call("star", id=track, error=50)
source = music / "Vera Norte/A contraluz/01.flac"
original = source.read_bytes()
stream = rest("stream", id=track)
head, data = request(stream, method="HEAD")
assert int(head["Content-Length"]) == len(original) and not data
head, data = request(stream, 206, headers={"Range": "bytes=129-499"})
assert data == original[129:500] and head["Content-Type"] == "audio/flac"
assert request(rest("download", id=track))[1] == original
request(stream, 416, headers={"Range": "bytes=99999999-"})
cover = source.with_name("cover.png")
if cover.exists():
    assert request(rest("getCoverArt", id=song["coverArt"], size=256))[1] == cover.read_bytes()

path = f"tracks/{track}/"
web(path + "favorite", "PUT", True, 204)
assert any(s["id"] == track and s["starred"] for s in call("getStarred2")["starred2"]["song"])
name = 'Sol & "Luna" <3'
web(path + "playlists", "PUT", dict(name=name, add=True), 204)
playlist = next(p for p in call("getPlaylists")["playlists"]["playlist"] if p["name"] == name)
assert call("getPlaylist", id=playlist["id"])["playlist"]["entry"][0]["id"] == track
xml = ET.fromstring(request(rest("getPlaylists", f="xml"))[1])
assert any(p.get("name") == name for p in xml.findall(".//{*}playlist"))
web(path + "playlists", "PUT", dict(name=name, add=False), 204)

# Subsonic and web expose the same account-specific lists, even when empty.
def smart_ids(name):
    listing = call("getPlaylist", id="smart-" + name)["playlist"]
    ids = [item["id"] for item in listing["entry"]]
    assert len(ids) == listing["songCount"]
    assert ids == [str(item["id"]) for item in web("tracks?smart=" + name)["items"]]
    return ids

assert len(smart_ids("daily")) == 7
matches = call("getSimilarSongs2", id=track, count=2)["similarSongs2"]["song"]
assert {item["title"] for item in matches} == {"Mar de fondo", "Las horas"}
call("getSimilarSongs2", id="99999999", error=70)
assert smart_ids("millennial") == [track]
assert not smart_ids("forgotten")
old = int((time.time() - 91*86400)*1000)
initial = web("activity")
call("scrobble", id=track, time=old, submission="false")
assert web("activity") == initial
assert not smart_ids("forgotten")
call("scrobble", id=track, time=old)
assert smart_ids("forgotten") == [track]
call("scrobble", id=track, time=old)
assert web("activity")["plays"] == initial["plays"]+1
assert web("activity")["milliseconds"] == initial["milliseconds"]
assert track not in smart_ids("weekly")
web(path+"played","POST",{},204)
call("scrobble", id=track, time=old)
assert not smart_ids("forgotten")
call("scrobble", id=track, time="bad", error=0)
call("scrobble", id="999999999", error=70)

# ReChord Navi sends POST forms even for artwork, streaming and downloads.
api = pair("apikey")
secret = api["apiKey"]
assert secret not in json.dumps(web("devices"))
call("ping", apiKey=secret, error=43)
call("ping", {"f": "json", "apiKey": "invalid"}, error=44)
assert call("getUser", {"f": "json", "apiKey": secret})["user"]["username"] == api["device"]["id"]


# The Desktop extension only accepts a form, derives the owner from the
# device and shares the web checkpoint, including stale-writer rejection.
def desktop(action, credentials=signed, error=None, **fields):
    form = urlencode({**credentials, "action": action, **fields})
    data = json.loads(request("/rest/surkoDesktop.view", method="POST", body=form,
        headers={"Content-Type": "application/x-www-form-urlencoded"})[1])["subsonic-response"]
    if error is not None:
        assert data["status"] == "failed" and data["error"]["code"] == error
    else:
        assert data["status"] == "ok"
    return data


assert call("ping", c="SurkoDesktop")["surkoDesktop"] == 1
desktop("activity", {}, error=10)
desktop("activity", owner=2, error=50)
desktop("elapsed", milliseconds=0, error=0)
desktop("elapsed", milliseconds=1250)
assert desktop("activity", {"apiKey": secret})["activity"] == web("activity")
assert web("activity")["milliseconds"] == initial["milliseconds"] + 1250
assert "<00:02.00>" in desktop("lyrics", id=other["id"], source="local")["lyrics"]
desktop("lyrics", id=track, source="invalid", error=0)
point = dict(ids=[int(track), int(other["id"])], writer=secrets.token_hex(16),
             sequence=1, index=1, position_ms=1250, source="Windows", claim=True)
assert desktop("save", snapshot=json.dumps(point))["saved"]
assert web("resume?owner=1&full=true") == desktop("resume", full="true")["resume"]
assert desktop("resume")["resume"]["items"][0]["id"] == int(other["id"])
web("resume", "PUT", {**point, "owner": 1, "writer": secrets.token_hex(16)}, 204)
assert not desktop("save", snapshot=json.dumps({**point, "sequence": 2, "claim": False}))["saved"]
desktop("save", snapshot=json.dumps({**point, "ids": [1,1]}), error=0)


def navi(method, use_key, *, span=None, **fields):
    form = dict(c="ReChordNavi", v="1.16.1", f="json")
    if use_key:
        form.update(apiKey=secret)
    else:
        salt = secrets.token_urlsafe(18)
        form.update(u=user, s=salt, t=hashlib.md5((password + salt).encode()).hexdigest())
    headers = {"User-Agent": "ReChordNavi/1.0", "Content-Type": "application/x-www-form-urlencoded",
               "Accept-Encoding": "identity"}
    if span:
        headers["Range"] = span
    return request(f"/rest/{method}.view", 206 if span else 200, "POST",
                   urlencode({**form, **fields}), headers)


def metadata(method, use_key, **fields):
    headers, body = navi(method, use_key, **fields)
    assert len(body) <= 16 * 1024 * 1024 and headers["Content-Type"].startswith("application/json")
    data = json.loads(body)["subsonic-response"]
    assert data["status"] == "ok", (method, data.get("error"))
    return data


# ReChord Navi stops at a short page and rejects a repeated page.
extra = music / "pagination-fixture"
extra.mkdir()
created = []
try:
    for i in range(500):
        file = extra / f"{i}.flac"
        os.link(source, file)
        created.append(file)
    scan()
    album_path = "tracks?album=A+contraluz&album_artist=Vera+Norte"
    album = web(album_path)
    assert album["total"] == 504 and len(album["items"]) == 300
    remaining = web(album_path + "&offset=300")["items"]
    assert len({t["id"] for t in album["items"] + remaining}) == 504
    ordered = web("tracks?playback=ordered")["items"]
    shuffled = web("tracks?playback=shuffle")["items"]
    assert len(ordered) == len(shuffled) == 507 and ordered[:60] == web("tracks")["items"]
    assert {t["id"] for t in shuffled} == {t["id"] for t in ordered} and shuffled != ordered
    assert len(web(album_path + "&playback=shuffle")["items"]) == 504
    assert len(web("tracks?playback=shuffle&q=orbita")["items"]) == 1
    mix = web("artist/radio?name=Vera+Norte")
    assert len({t["id"] for t in mix}) == len(mix) == 30
    # A full preview of the indexed catalog, including results past the first page.
    assert len(smart_ids("weekly")) == 30
    assert len(set(smart_ids("daily"))) == 30
    radio = web(f"tracks/{track}/radio")
    assert len(set(t["id"] for t in radio)) == 29 and all(str(t["id"]) != track for t in radio)
    criteria = dict(limit=60, genre="Rock", favorites=False, variety=True)
    picks = web("mixes/preview", "POST", criteria)
    assert len(picks) == 60 and len({p["id"] for p in picks}) == 60
    assert len({p["artist"] for p in picks[:2]}) == 2
    ids = [int(item["id"]) for item in call("getRandomSongs", size=300)["randomSongs"]["song"]]
    assert len(ids) == 300
    web("resume", "PUT", dict(owner=1, ids=ids, index=299, position_ms=500,
        writer=secrets.token_hex(16), sequence=1, claim=True, source="Cola completa"), 204)
    assert [t["id"] for t in web("resume?owner=1&full=true")["items"]] == ids
    large = {**point, "ids": ids + list(range(9000000, 9002700)), "sequence": 3}
    assert desktop("save", snapshot=json.dumps(large))["saved"]
    assert desktop("resume")["resume"]["count"] == len(ids)
    mix = "Mezcla " + secrets.token_hex(3)
    web("playlists", "POST", dict(name=mix, ids=ids), 201)
    playlist = next(p for p in call("getPlaylists")["playlists"]["playlist"] if p["name"] == mix)
    entries = call("getPlaylist", id=playlist["id"])["playlist"]["entry"]
    assert [int(song["id"]) for song in entries] == ids
    assert [t["id"] for t in web("tracks?" + urlencode({"playlist":mix}))["items"]] == ids
    for entry in ids:
        web(f"tracks/{entry}/playlists", "PUT", dict(name=mix, add=False), 204)
    for use_key in [False, True]:
        metadata("ping", use_key)
        args = dict(query="", artistCount=0, albumCount=0, songCount=500)
        songs = []
        for offset in (0, 500, 507):
            page = metadata("search3", use_key, **args, songOffset=offset)["searchResult3"]["song"]
            assert len(page) == min(500, 507-offset)
            songs.extend(page)
        assert len({s["id"] for s in songs}) == 507
        item = metadata("getSong", use_key, id=track)["song"]
        assert item["size"] == len(original) and item["suffix"] == "flac"
        assert item["contentType"] == "audio/flac"
        if cover.exists():
            h, image = navi("getCoverArt", use_key, id=item["coverArt"], size=800)
            assert h["Content-Type"].startswith("image/") and image == cover.read_bytes()
        h, part = navi("stream", use_key, id=track, format="raw", span="bytes=80-")
        assert h["Content-Range"].startswith("bytes 80-") and part == original[80:]
        assert h["Accept-Ranges"] == "bytes" and int(h["Content-Length"]) == len(part)
        assert navi("stream", use_key, id=track, format="raw")[1] == original
        assert navi("download", use_key, id=track)[1] == original
finally:
    for file in created:
        file.unlink()
    extra.rmdir()
    scan()

revoke(api)
desktop("activity", {"apiKey": secret}, error=44)
call("ping", {"f": "json", "apiKey": secret}, error=44)
call("ping")
addon = pair("addon")
manifest = urlsplit(addon["manifest"])
assert manifest.hostname == "music.example.org"
assert "stream" in json.loads(request(manifest.path)[1])["resources"]
base = manifest.path.removesuffix("/manifest.json")
call("ping", auth, u=addon["device"]["id"], p=base.split("/")[-1], error=40)
result = json.loads(request(base + "/search?q=sol&title=Donde+cae+el+sol&artist=Vera+Norte")[1])
assert result["tracks"][0]["id"] == track
info = json.loads(request(base + "/stream/" + track, headers={"Host": "other.example.org"})[1])
assert info["bitDepth"] == 24 and info["url"].startswith(origin + "/media/")
ticket = urlsplit(info["url"]).path
assert base.split("/")[-1] not in ticket
request(ticket.replace("/audio/", "/cover/"), 401)
assert request(ticket, 206, headers={"Range": "bytes=0-15"})[1] == original[:16]
revoke(access)
call("ping", error=40)
call("stream", id=track, error=40)
assert request(ticket)[1] == original
revoke(addon)
request(manifest.path, 401)
request(ticket, 401)
web("logout", "POST", status=204)
print("OK — Subsonic, ReChord Navi con clave API y contraseña, 507 pistas, XML y JSON, rangos, complemento y revocación")
