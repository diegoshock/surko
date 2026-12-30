"""Exercise setup, recovery and account isolation in a disposable local installation."""
import base64
import hashlib
import hmac
import http.client
import json
import os
from pathlib import Path
import secrets
import subprocess
import time
from urllib.parse import urlencode, urlparse

root = Path(os.environ["SURKO_FIXTURE"]).resolve()
target = urlparse(os.environ.get("SURKO_URL", "http://127.0.0.1:4690"))
assert target.hostname in ("127.0.0.1", "localhost")
assert (root / "music/invalid.mp3").read_bytes() == b"not audio"
assert not (root / "data/clave.txt").exists()
credentials = dict(username="admin", password=os.environ["SURKO_TEST_PASSWORD"])


def console(*args):
    return subprocess.check_output(
        [os.environ.get("SURKO_BIN", "target/debug/surko"), *args],
        env={**os.environ, "SURKO_DATA": str(root / "data")}, text=True
    ).strip()


class Client:
    cookie = ""

    def request(self, path, body=None, status=200, method=None):
        conn = http.client.HTTPConnection(target.hostname, target.port, timeout=20)
        headers = {"Content-Type": "application/json", "Cookie": self.cookie}
        conn.request(method or ("GET" if body is None else "POST"), "/api/" + path,
                     json.dumps(body) if body is not None else None, headers)
        response = conn.getresponse()
        data = response.read()
        conn.close()
        assert response.status == status, (path, response.status, status)
        if "Set-Cookie" in response.headers:
            self.cookie = response.headers["Set-Cookie"].split(";")[0]
        return json.loads(data) if data and status < 400 else None

    def subsonic(self, method, key):
        conn = http.client.HTTPConnection(target.hostname, target.port, timeout=10)
        conn.request("POST", "/rest/" + method + ".view", urlencode(dict(f="json", apiKey=key)),
                     {"Content-Type": "application/x-www-form-urlencoded"})
        data = json.loads(conn.getresponse().read())["subsonic-response"]
        conn.close()
        return data


def otp(secret, step):
    # Independent RFC 6238 reference for the generated QR / manual secret.
    key = base64.b32decode(secret)
    digest = hmac.digest(key, step.to_bytes(8, "big"), hashlib.sha1)
    i = digest[-1] & 15
    return f"{(int.from_bytes(digest[i:i+4], 'big') & 0x7fffffff) % 1000000:06d}"


admin = Client()
if admin.request("auth")["setup"]:
    code = console("setup")
    admin.request("setup", dict(credentials, code="invalid"), 401)
    admin.request("setup", dict(credentials, code=code), 204)
else:
    admin.request("login", credentials, 204)
admin.request("setup", dict(credentials, code="invalid"), 409)
assert admin.request("auth")["user"]["admin"]
anonymous = Client()
anonymous.request("users", status=401)
anonymous.request("security/enroll", {}, 401)
anonymous.request("login", {"key": "obsolete"}, 422)
other = dict(username="test-" + secrets.token_hex(4), password=secrets.token_urlsafe(18))
admin.request("users", other, 201)
admin.request("users", dict(other, username=other["username"].upper()), 409)
users = admin.request("users")
assert not any("password_hash" in u or "totp" in u for u in users)
uid = next(u["id"] for u in users if u["username"] == other["username"])
second = Client()
second.request("login", other, 204)
second.request("users", status=403)
second.request("users", credentials, 403)
second.request("scan", {}, 403)
second.request("metrics", status=403)
assert "issues" not in second.request("status")
assert [issue["path"] for issue in admin.request("status")["issues"]] == ["invalid.mp3"]
admin.request("users/1", {"enabled": False}, 403, "PATCH")
track = admin.request("tracks?q=donde")["items"][0]["id"]
other_track = second.request("tracks?q=gravedad")["items"][0]["id"]
playlist = other["username"]
for client, song in [(admin, track), (second, other_track)]:
    client.request(f"tracks/{song}/favorite", True, 204, "PUT")
    client.request(f"tracks/{song}/playlists", dict(name=playlist, add=True), 204, "PUT")
    assert [t["id"] for t in client.request("tracks?playlist=" + playlist)["items"]] == [song]
assert not second.request("tracks?q=donde")["items"][0]["favorite"]
assert not admin.request("tracks?q=gravedad")["items"][0]["favorite"]
# One private checkpoint per account, including for a stale browser tab.
anonymous.request("resume?owner=1", status=401)
point = dict(owner=1, ids=[other_track, track], index=1, position_ms=4200,
             source="Mi cola", writer=secrets.token_hex(16), sequence=1, claim=True)
second.request("resume", point, 403, "PUT")
second.request("resume?owner=1", status=403)
assert second.request(f"resume?owner={uid}") is None
for invalid in [dict(ids=[]), dict(ids=[track, track]), dict(index=2), dict(position_ms=-1),
                dict(source="X"*161), dict(ids=list(range(1, 3002))), dict(writer="bad")]:
    admin.request("resume", dict(point, **invalid), 400, "PUT")
admin.request("resume", point, 204, "PUT")
admin.request("resume", dict(point, sequence=3, claim=False), 204, "PUT")
admin.request("resume", dict(point, sequence=2), 409, "PUT")
new = dict(point, writer=secrets.token_hex(16), position_ms=6300)
admin.request("resume", new, 204, "PUT")
admin.request("resume", dict(point, sequence=4, claim=False), 409, "PUT")
second.request("resume", dict(point, owner=uid), 204, "PUT")
for client, owner, pos in [(admin, 1, 6300), (second, uid, 4200)]:
    preview = client.request(f"resume?owner={owner}")
    assert preview["position_ms"] == pos and preview["count"] == 2
    assert len(preview["items"]) == 1 and preview["items"][0]["id"] == track
    assert preview["items"][0]["favorite"] == (owner == 1)
    full = client.request(f"resume?owner={owner}&full=true")
    assert [t["id"] for t in full["items"]] == point["ids"]
second.request("resume", dict(point, owner=uid, sequence=2, position_ms=9999999), 204, "PUT")
assert second.request(f"resume?owner={uid}")["position_ms"] == 0

anonymous.request(f"tracks/{track}/radio", status=401)
admin.request("tracks/99999999/radio", status=404)
for client, favorite in [(admin, track), (second, other_track)]:
    daily = client.request("tracks?smart=daily")
    assert daily["items"][0]["id"] == favorite and daily == client.request("tracks?smart=daily")
    radio = client.request("tracks/" + str(next(t["id"] for t in daily["items"] if t["title"] == "Las horas")) + "/radio")
    assert len(radio) == 6 and [t["id"] for t in radio if t["favorite"]] == [favorite]
    assert {t["title"] for t in radio[:2]} == {"Mar de fondo", "Donde cae el sol"}
# Theme preferences and generated playlists belong to the current account.
anonymous.request("theme", "black", 401, "PUT")
anonymous.request("mixes/genres", status=401)
before = admin.request("auth")["user"].get("theme")
second.request("theme", "electric", 204, "PUT")
second.request("theme", "unknown", 400, "PUT")
assert second.request("auth")["user"]["theme"] == "electric"
assert admin.request("auth")["user"].get("theme") == before
genres = {g["name"]: g["count"] for g in admin.request("mixes/genres")}
assert genres["Rock"] == 3 and genres[""] == 1 and genres["Indie"] == 1, genres
criteria = dict(genre=None, limit=60, favorites=False, variety=True)
preview = admin.request("mixes/preview", criteria)
assert len(preview) == 7 and len(set(t["artist"] for t in preview[:4])) == 4
assert len(admin.request("mixes/preview", dict(criteria, genre="rock"))) == 3
assert len(admin.request("mixes/preview", dict(criteria, genre=""))) == 1
assert len(admin.request("mixes/preview", dict(criteria, variety=False, limit=2))) == 2
admin.request("mixes/preview", dict(criteria, limit=61), 400)
for client, song in [(admin, track), (second, other_track)]:
    assert [t["id"] for t in client.request("mixes/preview", dict(criteria, favorites=True))] == [song]
mix = "mix-" + playlist
ids = [t["id"] for t in preview[1:]]
admin.request("playlists", dict(name=mix, ids=[track, track]), 400)
admin.request("playlists", dict(name=mix, ids=[track, 999999999]), 422)
admin.request("playlists", dict(name=mix, ids=ids), 201)
admin.request("playlists", dict(name=mix.upper(), ids=[track]), 409)
assert not second.request("tracks?playlist=" + mix)["items"]
second.request("playlists", dict(name=mix, ids=[other_track]), 201)
rename = dict(action="rename", name=mix, to="renamed-" + mix)
admin.request("playlists",dict(rename, to=" "),400,"PATCH")
admin.request("playlists",dict(rename, to=playlist),409,"PATCH")
admin.request("playlists",rename,204,"PATCH")
assert [t["id"] for t in admin.request("tracks?playlist="+rename["to"])["items"]] == ids
delete = dict(action="delete", name=rename["to"])
second.request("playlists",delete,404,"PATCH")
admin.request("playlists",delete,204,"PATCH")
assert not admin.request("tracks?playlist="+rename["to"])["items"]
admin.request("playlists",dict(name=mix, ids=ids),201)
for client, songs in [(admin, ids), (second, [other_track])]:
    assert [t["id"] for t in client.request("tracks?playlist=" + mix)["items"]] == songs
    for song in songs:
        client.request(f"tracks/{song}/playlists", dict(name=mix, add=False), 204, "PUT")
pair = second.request("devices", dict(kind="apikey", label="ReChord", base="https://music.example.org"))
device = pair["device"]["id"]
assert all(d["id"] != device for d in admin.request("devices"))
admin.request("devices/" + device, status=204, method="DELETE")
key = pair["apiKey"]
assert [s["id"] for s in second.subsonic("getStarred2", key)["starred2"]["song"]] == [str(other_track)]
lists = second.subsonic("getPlaylists", key)["playlists"]["playlist"]
assert [l["name"] for l in lists if not l["id"].startswith("smart-")] == [playlist]
assert len(lists) == 5 and any(l["id"] == "smart-daily" for l in lists)
assert second.request("tracks?smart=millennial")["total"] == 0
assert [t["id"] for t in admin.request("tracks?smart=millennial")["items"]] == [track]
assert admin.request("tracks?smart=untagged")["total"] == 1
assert admin.request("tracks?smart=forgotten")["total"] == 0
assert admin.request("tracks?smart=weekly") == admin.request("tracks?smart=weekly")
admin.request("tracks?smart=bad", status=400)
anonymous.request(f"tracks/{track}/played", {}, 401)
admin.request("tracks/999999999/played", {}, 404)

# Cumulative minutes and rankings are scoped to the authenticated account.
anonymous.request("activity",status=401)
anonymous.request("activity",{"milliseconds":60000},401)
anonymous.request("artist/info",dict(id=track,name="Vera Norte"),401)
admin.request("artist/info",dict(id=track,name="Wrong artist"),404)
anonymous.request("artist?name=Vera+Norte",status=401)
anonymous.request("artist/radio?name=Vera+Norte",status=401)
anonymous.request(f"tracks/{track}/portrait",status=401)
admin.request("artist?name=Nobody",status=404)
admin.request("artist/radio?name=Nobody",status=404)
artist_path = "artist?name=Vera+Norte"
before_artist = admin.request(artist_path)
assert before_artist["count"] == 4 and before_artist["albums"][0]["year"] == 2004
assert {"Rock", "Indie", "Pop"} == set(before_artist["genres"])
assert [p["name"] for p in before_artist["related"]] == ["Isla Sur"]
assert not any(t["plays"] for t in second.request(artist_path)["top"])
baseline = admin.request("activity")
assert second.request("activity") == dict(milliseconds=0, plays=0, top=[], recent=[], artist=None, album=None)
second.request("activity", {"milliseconds":0}, 400)
second.request("activity", {"milliseconds":3600001}, 400)
for elapsed in [61000, 14500]:
    second.request("activity", {"milliseconds":elapsed}, 204)
hours = second.request("tracks?q=las+horas")["items"][0]["id"]
for song in [other_track]*3 + [track,track,hours,hours]:
    second.request(f"tracks/{song}/played", {}, 204)
summary = second.request("activity")
assert summary["milliseconds"] == 75500 and summary["plays"] == 7
assert summary["top"][0]["track"]["id"] == other_track and summary["top"][0]["plays"] == 3
assert summary["recent"][0]["track"]["id"] == hours and len(summary["recent"]) == 3
assert summary["artist"]["track"]["artist"] == "Vera Norte" and summary["artist"]["plays"] == 4
assert summary["album"]["track"]["album"] == "A contraluz" and summary["album"]["plays"] == 4
assert admin.request("activity") == baseline
ranking = second.request(artist_path)["top"]
assert [t["plays"] for t in ranking] == [2,2,0,0]
assert not any(t["track"]["favorite"] for t in ranking)
assert admin.request(artist_path) == before_artist
radio = second.request("artist/radio?name=Vera+Norte")
assert len({t["id"] for t in radio}) == len(radio) == 5
assert [t["artist"] for t in radio[:2]] == ["Vera Norte", "Isla Sur"]

admin.request("users/" + str(uid), {"enabled": False}, 204, "PATCH")
second.request("status", status=401)
second.request("login", other, 401)
assert second.subsonic("ping", key)["status"] == "failed"
admin.request("users/" + str(uid), {"enabled": True}, 204, "PATCH")
second.request("login", other, 204)
stale = Client()
stale.request("login", other, 204)
enrollment = second.request("security/enroll", {})
assert base64.b64decode(enrollment["qr"]).startswith(b"\x89PNG")
assert not second.request("auth")["user"]["two_factor"]
secret = enrollment["secret"]
password = other["password"]
second.request("security/confirm", dict(password=password, code="bad"), 401)
# A valid previous step, followed by the current step, with no sleeps.
used = otp(secret, int(time.time()) // 30 - 1)
codes = second.request("security/confirm", dict(password=password, code=used))["codes"]
assert len(set(codes)) == 8 and second.request("auth")["user"]["two_factor"]
stale.request("status", status=401)
second.request("logout", {}, 204)
assert second.request("login", other, 202)["needs_code"]
second.request("status", status=401)
second.request("login", dict(other, code=used), 401)
current = otp(secret, int(time.time()) // 30)
second.request("login", dict(other, code=current), 204)
stale.request("login", dict(other, code=current), 401)
stale.request("login", dict(other, code=codes[0]), 204)
anonymous.request("login", dict(other, code=codes[0]), 401)
second.request("security/disable", dict(password="wrong", code=codes[1]), 401)
second.request("security/disable", dict(password=password, code=codes[1]))
stale.request("status", status=401)
assert not second.request("auth")["user"]["two_factor"]
new = secrets.token_urlsafe(18)
second.request("security/password", dict(password=password, new_password=new))
anonymous.request("login", other, 401)
anonymous.request("login", dict(other, password=new), 204)
reset = dict(other, code=console("recover", other["username"]))
second.request("recover", reset, 204)
anonymous.request("recover", reset, 401)
anonymous.request("status", status=401)
assert second.subsonic("ping", key)["status"] == "failed"
admin.request(f"tracks/{track}/playlists", dict(name=playlist, add=False), 204, "PUT")
admin.request("users/" + str(uid), {"enabled": False}, 204, "PATCH")
print("OK — cuentas, permisos, aislamiento, TOTP, uso único, suspensión y recuperación local")
