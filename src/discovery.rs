// Artist pages use the shared catalog and only the requesting account's plays.
use crate::{App, HttpResult, access::User, blocking, library::Track, mixes};
use axum::{
    Extension, Json,
    extract::{Path, Query, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Deserialize)]
pub struct Artist {
    name: String,
}

#[derive(Serialize)]
pub struct Profile {
    genres: Vec<String>,
    count: usize,
    albums: Vec<Album>,
    top: Vec<Ranked>,
    related: Vec<Peer>,
}
#[derive(Serialize)]
struct Album {
    track: Track,
    year: Option<u32>,
}
#[derive(Serialize)]
struct Ranked {
    track: Track,
    plays: u64,
}
#[derive(Serialize)]
struct Peer {
    name: String,
    track: Track,
}

// Match full genre tags, including multi-valued FLAC comments. Missing
// metadata must never make two otherwise unrelated artists similar.
fn genres(db: &Connection, name: &str) -> anyhow::Result<Vec<String>> {
    let mut stmt = db.prepare(
        "SELECT coalesce(genre,''),count(*) FROM tracks WHERE available=1
         AND (artist=?1 OR album_artist=?1) GROUP BY genre",
    )?;
    let mut rows = stmt.query([name])?;
    let mut tags = BTreeMap::new();
    let mut found = false;
    while let Some(row) = rows.next()? {
        found = true;
        let raw: String = row.get(0)?;
        for (key, label) in mixes::tags(&raw) {
            if !key.is_empty() {
                let entry = tags.entry(key).or_insert_with(|| (label.to_string(), 0i64));
                entry.1 += row.get::<_, i64>(1)?;
            }
        }
    }
    anyhow::ensure!(found, "Artista no disponible");
    mixes::register_shared_genre(db, tags.keys().cloned().collect())?;
    let mut labels: Vec<_> = tags.into_values().collect();
    labels.sort_by_key(|e| -e.1);
    Ok(labels.into_iter().map(|e| e.0).take(3).collect())
}

pub async fn profile(
    State(app): State<App>,
    Extension(user): Extension<User>,
    Query(artist): Query<Artist>,
) -> HttpResult<Json<Profile>> {
    blocking(move || {
        let mut db = app.library.connect()?;
        let tx = db.transaction()?;
        Ok(Json(read_profile(&tx, user.id, &artist.name)?))
    })
    .await
}

fn read_profile(tx: &Connection, owner: i64, name: &str) -> anyhow::Result<Profile> {
    let genres = genres(tx, name)?;
    let args = params![name, owner];
    let columns = Track::COLUMNS;
    let favorites = "LEFT JOIN favorites f ON f.track_id=tracks.id AND f.owner=?2";
    let matches = "available=1 AND (artist=?1 OR album_artist=?1)";
    // Use a representative track from each album, including guest credits.
    let albums = tx
        .prepare(&format!(
            "SELECT {columns},max(nullif(year,0)) AS release_year
             FROM tracks {favorites} WHERE {matches}
             GROUP BY album_artist,album
             ORDER BY album_artist=?1 DESC,release_year DESC,album COLLATE NOCASE"
        ))?
        .query_map(args, |r| {
            Ok(Album {
                track: Track::read(r)?,
                year: r.get("release_year")?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    let count = tx.query_row(
        &format!("SELECT count(*) FROM tracks WHERE {matches}"),
        [&name],
        |r| r.get(0),
    )?;
    let top = tx
        .prepare(&format!(
            "SELECT {columns},coalesce(l.plays,0) AS listens FROM tracks {favorites}
             LEFT JOIN listens l ON l.owner=?2 AND l.track_id=tracks.id WHERE {matches}
             ORDER BY listens DESC,l.last_ms DESC,album_artist=?1 DESC,album,disc,number,id LIMIT 5"
        ))?
        .query_map(args, |r| {
            Ok(Ranked {
                track: Track::read(r)?,
                plays: r.get("listens")?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    let related = tx
        .prepare(&format!(
            "WITH peers AS (
                SELECT artist AS peer,min(id) AS pick,count(*) AS hits FROM tracks
                WHERE available=1 AND artist<>?1 AND artist<>'Artista desconocido'
                  AND (album_artist=?1 OR shared_genre(coalesce(genre,'')))
                GROUP BY artist ORDER BY hits DESC,artist COLLATE NOCASE LIMIT 8
             )
             SELECT {columns},peer FROM peers JOIN tracks ON tracks.id=pick {favorites}
             ORDER BY hits DESC,peer COLLATE NOCASE"
        ))?
        .query_map(args, |r| {
            Ok(Peer {
                name: r.get("peer")?,
                track: Track::read(r)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    Ok(Profile {
        genres,
        count,
        albums,
        top,
        related,
    })
}

pub async fn radio(
    State(app): State<App>,
    Extension(user): Extension<User>,
    Query(artist): Query<Artist>,
) -> HttpResult<Json<Vec<Track>>> {
    blocking(move || {
        let mut db = app.library.connect()?;
        let tx = db.transaction()?;
        genres(&tx, &artist.name)?;
        // Alternate the artist with genre matches. Distribute the latter
        // across artists and prefer songs not recently played by this user.
        let mut stmt = tx.prepare(&format!(
            "WITH candidates AS MATERIALIZED (
               SELECT id AS pick,artist AS credit,(artist=?1 OR album_artist=?1) AS main,
                      coalesce(l.last_ms,0) AS last
               FROM tracks LEFT JOIN listens l ON l.track_id=tracks.id AND l.owner=?2
               WHERE available=1 AND (artist=?1 OR album_artist=?1 OR shared_genre(coalesce(genre,'')))
             ), rounds AS (
               SELECT *,row_number() OVER (PARTITION BY main,credit ORDER BY last,random()) AS turn FROM candidates
             ), ranked AS (
               SELECT *,row_number() OVER (PARTITION BY main ORDER BY turn,last,random()) AS slot FROM rounds
             )
             SELECT {} FROM ranked JOIN tracks ON tracks.id=pick
             LEFT JOIN favorites f ON f.track_id=tracks.id AND f.owner=?2
             ORDER BY slot,main DESC LIMIT 30", Track::COLUMNS
        ))?;
        let tracks = stmt
            .query_map(params![artist.name, user.id], Track::read)?
            .collect::<rusqlite::Result<_>>()?;
        Ok(Json(tracks))
    }).await
}

#[derive(Deserialize)]
pub struct PortraitOptions {
    #[serde(default)]
    fallback: bool,
}
pub async fn portrait(
    State(app): State<App>,
    Path(id): Path<i64>,
    Query(opts): Query<PortraitOptions>,
) -> HttpResult<Response> {
    match blocking(move || match app.library.portrait(id)? {
        None if opts.fallback => app.library.cover(id),
        image => Ok(image),
    })
    .await?
    {
        Some((mime, data)) => Ok(([(header::CONTENT_TYPE, mime)], data).into_response()),
        None => Ok(StatusCode::NO_CONTENT.into_response()),
    }
}
