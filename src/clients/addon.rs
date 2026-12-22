// ReChord/BitChord JSON source. Keep the permanent manifest secret out of
// playback and thumbnail URLs, which may be persisted by media players.
use super::{
    Device,
    catalog::{self, Selection, Song},
    device, equal,
};
use crate::{App, HttpResult, audio, blocking, cover};
use axum::{
    Json,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::Response,
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::time::{SystemTime, UNIX_EPOCH};

async fn authorize(app: &App, id: String, key: &str) -> HttpResult<Device> {
    let entry = device(app, id, "addon").await?;
    if !equal(&entry.password(&app.access), key) {
        return Err(StatusCode::UNAUTHORIZED);
    }
    Ok(entry)
}

pub async fn manifest(
    State(app): State<App>,
    Path((id, key)): Path<(String, String)>,
) -> HttpResult<Json<Value>> {
    let entry = authorize(&app, id, &key).await?;
    Ok(Json(json!({
        "id":format!("surko.{}",entry.id),"name":"Surko","version":env!("CARGO_PKG_VERSION"),
        "resources":["search","stream"],"searchMetadata":true,"allowDownloads":true,
        "checkValidLossless":false,"settings":[]
    })))
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
fn signature(app: &App, id: &str, kind: &str, song: i64, expiry: u64) -> String {
    app.access
        .sign(&format!("surko-media-v1/{id}/{kind}/{song}/{expiry}"))
}
fn link(app: &App, entry: &Device, kind: &str, song: i64) -> String {
    let expiry = now() + 6 * 3600;
    let tag = signature(app, &entry.id, kind, song, expiry);
    format!(
        "{}/media/{}/{expiry}/{tag}/{kind}/{song}",
        entry.base, entry.id
    )
}

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct Search {
    q: String,
    title: String,
    artist: String,
}

pub async fn search(
    State(app): State<App>,
    Path((id, key)): Path<(String, String)>,
    Query(params): Query<Search>,
) -> HttpResult<Json<Value>> {
    let entry = authorize(&app, id, &key).await?;
    let lib = app.library.clone();
    let tracks = blocking(move || {
        let db = lib.connect()?;
        let q = params.q.trim();
        if !params.title.trim().is_empty() {
            let hint = format!("{} {}", params.title, params.artist);
            let rows = catalog::songs(&db, entry.owner, Selection::Search(hint.trim()), 50, 0)?;
            if !rows.is_empty() {
                return Ok(rows);
            }
        }
        if !q.chars().any(char::is_alphanumeric) {
            return Ok(vec![]);
        }
        Ok(catalog::songs(
            &db,
            entry.owner,
            Selection::Search(q),
            50,
            0,
        )?)
    })
    .await?;
    let rows = tracks
        .into_iter()
        .map(|track| {
            json!({
                "id":track.id.to_string(),"title":track.title,"artist":track.artist,
                "album":track.album,"duration":track.seconds,"format":track.suffix,
                "audioQuality":quality(&track),"artworkURL":link(&app,&entry,"cover",track.id)
            })
        })
        .collect::<Vec<_>>();
    Ok(Json(json!({"tracks":rows})))
}

fn quality(track: &Song) -> &'static str {
    match track.suffix.as_str() {
        "flac" if track.bits.unwrap_or(0) > 16 || track.hz.unwrap_or(0) > 48000 => {
            "HI_RES_LOSSLESS"
        }
        "flac" => "LOSSLESS",
        _ => "ORIGINAL",
    }
}

pub async fn stream(
    State(app): State<App>,
    Path((id, key, song)): Path<(String, String, i64)>,
) -> HttpResult<Json<Value>> {
    let entry = authorize(&app, id, &key).await?;
    let lib = app.library.clone();
    let track = blocking(move || Ok(catalog::song(&lib.connect()?, entry.owner, song)?))
        .await?
        .ok_or(StatusCode::NOT_FOUND)?;
    Ok(Json(json!({
        "url":link(&app,&entry,"audio",song),"format":track.suffix,
        "container":track.suffix,"mimeType":track.content_type(),"quality":quality(&track),
        "sampleRate":track.hz,"bitDepth":track.bits,"bitrate":track.bitrate.map(|n|n*1000)
    })))
}

#[derive(Deserialize)]
pub struct Ticket {
    id: String,
    expiry: u64,
    signature: String,
    kind: String,
    song: i64,
}

pub async fn media(
    State(app): State<App>,
    Path(ticket): Path<Ticket>,
    headers: HeaderMap,
) -> HttpResult<Response> {
    let Ticket {
        id,
        expiry,
        signature: tag,
        kind,
        song,
    } = ticket;
    if now() >= expiry || !equal(&signature(&app, &id, &kind, song, expiry), &tag) {
        return Err(StatusCode::UNAUTHORIZED);
    }
    device(&app, id, "addon").await?;
    match kind.as_str() {
        "audio" => audio(State(app), Path(song), headers).await,
        "cover" => cover(State(app), Path(song)).await,
        _ => Err(StatusCode::NOT_FOUND),
    }
}
