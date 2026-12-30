// An intentionally limited Subsonic 1.16.1 interface. Do not
// advertise extensions or write operations which Surko does not implement.
use super::{
    catalog::{self, Albums, Selection, Song},
    device, equal,
};
use crate::{App, audio, cover, library::normalize, smart};
use axum::{
    Json,
    body::Bytes,
    extract::{Path, RawQuery, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use md5::{Digest, Md5};
use rusqlite::{Connection, functions::FunctionFlags};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, HashMap},
    fmt::Write,
};

type Params = HashMap<String, String>;
type Result<T> = std::result::Result<T, Fault>;

#[derive(Debug)]
enum Fault {
    Missing,
    Invalid,
    Unauthorized,
    Conflict,
    BadKey,
    Forbidden,
    NotFound,
    Unsupported,
    Internal,
}
impl From<rusqlite::Error> for Fault {
    fn from(_: rusqlite::Error) -> Self {
        Self::Internal
    }
}
impl Fault {
    fn json(self) -> Value {
        let (code, message) = match self {
            Self::Missing => (10, "Required parameter missing"),
            Self::Invalid => (0, "Invalid parameter"),
            Self::Unauthorized => (40, "Wrong username or password"),
            Self::Conflict => (
                43,
                "Multiple conflicting authentication mechanisms provided",
            ),
            Self::BadKey => (44, "Invalid API key"),
            Self::Forbidden => (50, "Operation not permitted"),
            Self::NotFound => (70, "Requested data not found"),
            Self::Unsupported => (0, "Method or option not supported"),
            Self::Internal => (0, "Server error"),
        };
        json!({"error":{"code":code,"message":message}})
    }
}

fn text<'a>(params: &'a Params, key: &str) -> &'a str {
    params.get(key).map(String::as_str).unwrap_or_default()
}
fn number(params: &Params, key: &str, default: i64, max: i64) -> Result<i64> {
    match params.get(key) {
        None => Ok(default),
        Some(n) => n
            .parse::<u32>()
            .map(|n| i64::from(n).min(max))
            .map_err(|_| Fault::Invalid),
    }
}
fn required<'a>(params: &'a Params, key: &str) -> Result<&'a str> {
    params
        .get(key)
        .map(String::as_str)
        .filter(|v| !v.is_empty())
        .ok_or(Fault::Missing)
}
fn track_id(params: &Params) -> Result<i64> {
    required(params, "id")?
        .parse::<i64>()
        .ok()
        .filter(|n| *n > 0)
        .ok_or(Fault::NotFound)
}

async fn authenticate(app: &App, params: &mut Params) -> Result<i64> {
    if let Some(key) = params.remove("apiKey") {
        if ["u", "p", "s", "t"].iter().any(|&k| params.contains_key(k)) {
            return Err(Fault::Conflict);
        }
        let (id, secret) = key.split_once('.').ok_or(Fault::BadKey)?;
        let entry = device(app, id.to_owned(), "apikey")
            .await
            .map_err(|_| Fault::BadKey)?;
        if !equal(&entry.password(&app.access), secret) {
            return Err(Fault::BadKey);
        }
        // Resolve the owner server-side for getUser and playlist metadata.
        params.insert("u".into(), entry.id);
        return Ok(entry.owner);
    }
    if params.contains_key("p") && (params.contains_key("s") || params.contains_key("t")) {
        return Err(Fault::Conflict);
    }
    let user = required(params, "u")?;
    let entry = device(app, user.to_string(), "subsonic")
        .await
        .map_err(|_| Fault::Unauthorized)?;
    let password = entry.password(&app.access);
    if let Some(raw) = params.get("p") {
        // Older clients send p verbatim or enc: followed by hexadecimal UTF-8.
        let valid = match raw.strip_prefix("enc:") {
            None => equal(raw, &password),
            Some(encoded) => {
                let mut expected = String::new();
                for byte in password.bytes() {
                    let _ = write!(expected, "{byte:02x}");
                }
                equal(&encoded.to_ascii_lowercase(), &expected)
            }
        };
        if !valid {
            return Err(Fault::Unauthorized);
        }
        return Ok(entry.owner);
    }
    let salt = required(params, "s")?;
    let token = required(params, "t")?;
    if salt.len() < 6 || salt.len() > 256 || token.len() != 32 {
        return Err(Fault::Unauthorized);
    }
    // The legacy wire protocol specifies MD5(password + salt). The password
    // is specific to this device and is never the web login key.
    let digest = Md5::new()
        .chain_update(password)
        .chain_update(salt)
        .finalize();
    if !equal(&format!("{digest:x}"), &token.to_ascii_lowercase()) {
        return Err(Fault::Unauthorized);
    }
    Ok(entry.owner)
}

pub async fn handle(
    State(app): State<App>,
    Path(method): Path<String>,
    RawQuery(query): RawQuery,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let mut params = Params::new();
    let mut plays = Scrobbles::default();
    for (key, value) in url::form_urlencoded::parse(query.as_deref().unwrap_or_default().as_bytes())
        .chain(url::form_urlencoded::parse(&body))
    {
        match key.as_ref() {
            "id" => plays.ids.push(value.to_string()),
            "time" => plays.times.push(value.to_string()),
            _ => {}
        }
        params.insert(key.into_owned(), value.into_owned());
    }
    let json_format = text(&params, "f").eq_ignore_ascii_case("json");
    let method = method.strip_suffix(".view").unwrap_or(&method);
    let result = dispatch(app, method.to_owned(), params, headers, json_format, plays).await;
    result.unwrap_or_else(|err| envelope(Err(err), json_format))
}

// An opt-in, POST-only extension. Reuse the web queries and validation, but
// derive the account exclusively from the authenticated Subsonic device.
pub async fn desktop(State(app): State<App>, body: Bytes) -> Response {
    let mut params: Params = url::form_urlencoded::parse(&body).into_owned().collect();
    envelope(desktop_query(app, &mut params).await, true)
}

async fn desktop_query(app: App, params: &mut Params) -> Result<Value> {
    use crate::{activity, online, resume};
    let owner = authenticate(&app, params).await?;
    if params.contains_key("owner") {
        return Err(Fault::Forbidden);
    }
    let output = match required(params, "action")? {
        "activity" => {
            json!({"activity":activity::read(app,owner).await.map_err(|_| Fault::Internal)?})
        }
        "elapsed" => {
            let ms = required(params, "milliseconds")?
                .parse()
                .map_err(|_| Fault::Invalid)?;
            activity::add_time(app, owner, ms)
                .await
                .map_err(|_| Fault::Invalid)?;
            json!({})
        }
        "resume" => {
            let full = text(params, "full") == "true";
            json!({"resume":resume::fetch(app,owner,full).await.map_err(|_|Fault::Internal)?})
        }
        "save" => {
            let point =
                serde_json::from_str(required(params, "snapshot")?).map_err(|_| Fault::Invalid)?;
            let status = resume::write(app, owner, point)
                .await
                .map_err(|_| Fault::Invalid)?;
            json!({"saved":status==StatusCode::NO_CONTENT})
        }
        "lyrics" => {
            let id = track_id(params)?;
            let source = required(params, "source")?;
            let lyrics = match source {
                "local" => crate::blocking(move || app.library.lyrics(id))
                    .await
                    .map_err(|_| Fault::NotFound)?,
                "lyricsplus" | "lrclib" => {
                    let provider = if source == "lyricsplus" {
                        online::Provider::LyricsPlus
                    } else {
                        online::Provider::Lrclib
                    };
                    online::lookup(State(app), Path((id, provider)))
                        .await
                        .map_err(|_| Fault::Internal)?
                }
                _ => return Err(Fault::Invalid),
            };
            json!({"lyrics":lyrics})
        }
        _ => return Err(Fault::Unsupported),
    };
    Ok(output)
}

#[derive(Default)]
struct Scrobbles {
    ids: Vec<String>,
    times: Vec<String>,
}
impl Scrobbles {
    fn store(self, db: &mut Connection, owner: i64, submission: &str) -> Result<Value> {
        if self.ids.is_empty() {
            return Err(Fault::Missing);
        }
        if self.ids.len() > 250 || (!self.times.is_empty() && self.ids.len() != self.times.len()) {
            return Err(Fault::Invalid);
        }
        match submission {
            "false" | "0" => return Ok(json!({})), // now playing, not a completed listen
            "" | "true" | "1" => (),
            _ => return Err(Fault::Invalid),
        }
        let tx = db.transaction()?;
        let now: i64 = tx.query_row("SELECT unixepoch()", [], |row| row.get(0))?;
        for (i, raw) in self.ids.iter().enumerate() {
            let id = raw.parse::<i64>().map_err(|_| Fault::Invalid)?;
            let when = self
                .times
                .get(i)
                .map(|raw| {
                    let ms = raw.parse::<i64>().map_err(|_| Fault::Invalid)?;
                    if ms <= 0 || ms / 1000 > now + 300 {
                        return Err(Fault::Invalid);
                    }
                    Ok(ms.min(now * 1000 + 999))
                })
                .transpose()?;
            if !smart::record(&tx, owner, id, when)? {
                return Err(Fault::NotFound);
            }
        }
        tx.commit()?;
        Ok(json!({}))
    }
}

async fn dispatch(
    app: App,
    method: String,
    mut params: Params,
    headers: HeaderMap,
    json_format: bool,
    plays: Scrobbles,
) -> Result<Response> {
    let owner = authenticate(&app, &mut params).await?;
    if !matches!(text(&params, "musicFolderId"), "" | "1") {
        return Err(Fault::NotFound);
    }
    if let Some(v) = params.get("v")
        && v.split('.').next() != Some("1")
    {
        return Err(Fault::Unsupported);
    }
    match method.as_str() {
        "getLyricsBySongId" => {
            let id = track_id(&params)?;
            let lyrics = tokio::task::spawn_blocking(move || {
                app.library
                    .lyrics(id)
                    .map(|text| super::lyrics::structured(&text))
            })
            .await
            .map_err(|_| Fault::Internal)?
            .map_err(|_| Fault::NotFound)?;
            Ok(envelope(Ok(lyrics), json_format))
        }
        "getScanStatus" => {
            let status = app.library.status.lock().unwrap();
            Ok(envelope(
                Ok(json!({"scanStatus":{"scanning":status.busy,"count":status.visited}})),
                json_format,
            ))
        }
        "stream" | "download" | "getCoverArt" => {
            let id = track_id(&params)?;
            let response = if method == "getCoverArt" {
                cover(State(app), Path(id)).await
            } else {
                audio(State(app), Path(id), headers).await
            }
            .map_err(|status| {
                if status == StatusCode::NOT_FOUND {
                    Fault::NotFound
                } else {
                    Fault::Internal
                }
            })?;
            if response.status() == StatusCode::NO_CONTENT {
                return Err(Fault::NotFound);
            }
            Ok(response)
        }
        _ => {
            let result = tokio::task::spawn_blocking(move || {
                let mut db = app.library.connect().map_err(|_| Fault::Internal)?;
                if method == "scrobble" {
                    return plays.store(&mut db, owner, text(&params, "submission"));
                }
                db.create_scalar_function(
                    "surko_norm",
                    1,
                    FunctionFlags::SQLITE_DETERMINISTIC | FunctionFlags::SQLITE_UTF8,
                    |ctx| Ok(normalize(&ctx.get::<String>(0)?)),
                )?;
                let tx = db.transaction()?;
                query(&tx, owner, &method, &params)
            })
            .await
            .map_err(|_| Fault::Internal)?;
            Ok(envelope(result, json_format))
        }
    }
}

fn songs(rows: Vec<Song>) -> Vec<Value> {
    rows.iter().map(Song::json).collect()
}

fn directories(mut albums: Vec<Value>) -> Vec<Value> {
    for album in &mut albums {
        album["title"] = album["name"].clone();
        album["parent"] = album["artistId"].clone();
        album["isDir"] = json!(true);
    }
    albums
}

fn query(db: &Connection, owner: i64, method: &str, p: &Params) -> Result<Value> {
    let user = text(p, "u");
    let result = match method {
        "ping" if text(p, "c") == "SurkoDesktop" => json!({"surkoDesktop":1}),
        "ping" => json!({}),
        "getOpenSubsonicExtensions" => {
            json!({"openSubsonicExtensions":[{"name":"formPost","versions":[1]},{"name":"songLyrics","versions":[1]},{"name":"apiKeyAuthentication","versions":[1]}]})
        }
        "getMusicFolders" => json!({"musicFolders":{"musicFolder":[{"id":1,"name":"Surko"}]}}),
        "getUser" => {
            if !text(p, "username").is_empty() && text(p, "username") != user {
                return Err(Fault::Forbidden);
            }
            json!({"user":{"username":user,"adminRole":false,"settingsRole":false,"streamRole":true,
                "downloadRole":true,"uploadRole":false,"playlistRole":false,"coverArtRole":false,
                "jukeboxRole":false,"commentRole":false,"podcastRole":false,"shareRole":false,
                "videoConversionRole":false,"scrobblingEnabled":false,"folder":[1]}})
        }
        "search3" | "search2" => {
            let q = text(p, "query").trim().trim_matches('"').trim();
            let q = if q == "*" { "" } else { q };
            let artist = catalog::artists(
                db,
                q,
                number(p, "artistCount", 20, 5000)?,
                number(p, "artistOffset", 0, i64::MAX)?,
            )?;
            let album = catalog::albums(
                db,
                Albums::Search(q),
                number(p, "albumCount", 20, 5000)?,
                number(p, "albumOffset", 0, i64::MAX)?,
            )?;
            let tracks = catalog::songs(
                db,
                owner,
                Selection::Search(q),
                number(p, "songCount", 20, 10000)?,
                number(p, "songOffset", 0, i64::MAX)?,
            )?;
            if method == "search2" {
                json!({"searchResult2":{"song":songs(tracks),"album":directories(album),"artist":artist}})
            } else {
                json!({"searchResult3":{"song":songs(tracks),"album":album,"artist":artist}})
            }
        }
        "getArtists" | "getIndexes" => {
            let mut groups: BTreeMap<String, Vec<Value>> = BTreeMap::new();
            for artist in catalog::artists(db, "", -1, 0)? {
                let letter = normalize(artist["name"].as_str().unwrap_or_default())
                    .chars()
                    .next()
                    .filter(|ch| ch.is_alphabetic())
                    .unwrap_or('#')
                    .to_uppercase()
                    .to_string();
                groups.entry(letter).or_default().push(artist);
            }
            let index = groups
                .into_iter()
                .map(|(name, artist)| json!({"name":name,"artist":artist}))
                .collect::<Vec<_>>();
            if method == "getIndexes" {
                json!({"indexes":{"ignoredArticles":"","index":index}})
            } else {
                json!({"artists":{"ignoredArticles":"","index":index}})
            }
        }
        "getArtist" => {
            let id = required(p, "id")?;
            let name = catalog::decode_name("ar", id).ok_or(Fault::NotFound)?;
            let albums = catalog::albums(db, Albums::Artist(&name), -1, 0)?;
            let cover = &albums.first().ok_or(Fault::NotFound)?["coverArt"];
            json!({"artist":{"id":id,"name":name,"albumCount":albums.len(),"coverArt":cover,"album":albums}})
        }
        "getAlbumList2" | "getAlbumList" => {
            let kind = text(p, "type");
            if !matches!(
                kind,
                "" | "alphabeticalByName" | "alphabeticalByArtist" | "newest" | "random"
            ) {
                return Err(Fault::Unsupported);
            }
            let entries = catalog::albums(
                db,
                Albums::List(kind),
                number(p, "size", 10, 500)?,
                number(p, "offset", 0, i64::MAX)?,
            )?;
            if method == "getAlbumList" {
                json!({"albumList":{"album":directories(entries)}})
            } else {
                json!({"albumList2":{"album":entries}})
            }
        }
        "getMusicDirectory" => {
            let id = required(p, "id")?;
            if let Some(artist) = catalog::decode_name("ar", id) {
                let albums = catalog::albums(db, Albums::Artist(&artist), -1, 0)?;
                if albums.is_empty() {
                    return Err(Fault::NotFound);
                }
                json!({"directory":{"id":id,"name":artist,"child":directories(albums)}})
            } else {
                let (artist, title) = catalog::decode_album(id).ok_or(Fault::NotFound)?;
                let children = catalog::songs(db, owner, Selection::Album(&artist, &title), -1, 0)?;
                if children.is_empty() {
                    return Err(Fault::NotFound);
                }
                json!({"directory":{"id":id,"name":title,"child":songs(children)}})
            }
        }
        "getAlbum" => {
            let (artist, title) =
                catalog::decode_album(required(p, "id")?).ok_or(Fault::NotFound)?;
            let mut album = catalog::albums(db, Albums::One(&artist, &title), 1, 0)?
                .pop()
                .ok_or(Fault::NotFound)?;
            album["song"] = json!(songs(catalog::songs(
                db,
                owner,
                Selection::Album(&artist, &title),
                -1,
                0
            )?));
            json!({"album":album})
        }
        "getSong" => {
            json!({"song":catalog::song(db,owner,track_id(p)?)?.ok_or(Fault::NotFound)?.json()})
        }
        "getSimilarSongs2" => {
            let count = number(p, "count", 50, 500)?;
            if !crate::mixes::related(db, owner, track_id(p)?, count, false)? {
                return Err(Fault::NotFound);
            }
            let tracks = catalog::songs(db, owner, Selection::Smart, count, 0)?;
            json!({"similarSongs2":{"song":songs(tracks)}})
        }
        "getRandomSongs" => {
            json!({"randomSongs":{"song":songs(catalog::songs(db,owner,Selection::Random,number(p,"size",10,500)?,0)?)}})
        }
        "getStarred2" | "getStarred" => {
            let name = if method == "getStarred2" {
                "starred2"
            } else {
                "starred"
            };
            json!({(name):{"artist":[],"album":[],"song":songs(catalog::songs(db,owner,Selection::Favorites,-1,0)?)}})
        }
        "getPlaylists" => {
            let mut lists = catalog::playlists(db, owner, user, None)?;
            for entry in smart::PLAYLISTS {
                lists.push(catalog::smart_playlist(db, owner, user, entry)?);
            }
            json!({"playlists":{"playlist":lists}})
        }
        "getPlaylist" => {
            let id = required(p, "id")?;
            let (mut list, entries) =
                if let Some(entry) = smart::PLAYLISTS.into_iter().find(|e| e.1 == id) {
                    let list = catalog::smart_playlist(db, owner, user, entry)?;
                    (list, catalog::songs(db, owner, Selection::Smart, -1, 0)?)
                } else {
                    let name = catalog::decode_name("pl", id).ok_or(Fault::NotFound)?;
                    let list = catalog::playlists(db, owner, user, Some(&name))?
                        .pop()
                        .ok_or(Fault::NotFound)?;
                    (
                        list,
                        catalog::songs(db, owner, Selection::Playlist(&name), -1, 0)?,
                    )
                };
            list["entry"] = json!(songs(entries));
            json!({"playlist":list})
        }
        "star" | "unstar" | "createPlaylist" | "updatePlaylist" | "deletePlaylist"
        | "startScan" => return Err(Fault::Forbidden),
        _ => return Err(Fault::Unsupported),
    };
    Ok(result)
}

fn envelope(result: Result<Value>, as_json: bool) -> Response {
    let success = result.is_ok();
    let mut data = result.unwrap_or_else(Fault::json);
    data["status"] = json!(if success { "ok" } else { "failed" });
    data["version"] = json!("1.16.1");
    data["type"] = json!("surko");
    data["serverVersion"] = json!(env!("CARGO_PKG_VERSION"));
    data["openSubsonic"] = json!(true);
    if as_json {
        return Json(json!({"subsonic-response":data})).into_response();
    }
    data["xmlns"] = json!("http://subsonic.org/restapi");
    let mut xml = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\"?>");
    element("subsonic-response", &data, &mut xml);
    (
        [(header::CONTENT_TYPE, "application/xml; charset=utf-8")],
        xml,
    )
        .into_response()
}

// This subset uses only scalar attributes, nested records and repeated
// elements. Names are static protocol fields; all attribute values are escaped.
fn element(name: &str, value: &Value, out: &mut String) {
    if let Some(items) = value.as_array() {
        for item in items {
            element(name, item, out)
        }
        return;
    }
    let _ = write!(out, "<{name}");
    if let Some(fields) = value.as_object() {
        for (key, val) in fields {
            if val.is_object() || val.is_array() || val.is_null() || key == "value" {
                continue;
            }
            let _ = write!(out, " {key}=\"");
            if let Some(text) = val.as_str() {
                escape(text, out);
            } else {
                let _ = write!(out, "{val}");
            }
            out.push('"');
        }
        out.push('>');
        if let Some(text) = fields.get("value").and_then(Value::as_str) {
            escape(text, out);
        }
        for (key, val) in fields {
            if val.is_object() || val.is_array() {
                element(key, val, out)
            }
        }
    } else {
        // Only the numeric folder IDs and extension versions use text nodes.
        out.push('>');
        if value.is_number() {
            let _ = write!(out, "{value}");
        }
    }
    let _ = write!(out, "</{name}>");
}

fn escape(text: &str, out: &mut String) {
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            '\t' | '\n' | '\r' => out.push(' '),
            c if c < ' ' || c == '\u{fffe}' || c == '\u{ffff}' => {}
            _ => out.push(c),
        }
    }
}
