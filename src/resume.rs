// One private playback checkpoint per account. A page may claim it on
// deliberate playback, but an old page's timer or unload must not reclaim it.
use crate::{App, HttpResult, access::User, blocking, library::Track};
use axum::{
    Extension, Json,
    extract::{Query, State},
    http::StatusCode,
};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Deserialize)]
pub struct Save {
    owner: i64,
    #[serde(flatten)]
    point: Snapshot,
}
#[derive(Deserialize)]
pub(crate) struct Snapshot {
    writer: String,
    sequence: i64,
    claim: bool,
    ids: Vec<i64>,
    index: usize,
    position_ms: i64,
    source: String,
}

pub async fn save(
    State(app): State<App>,
    Extension(user): Extension<User>,
    Json(input): Json<Save>,
) -> HttpResult<StatusCode> {
    // The identity comes from the cookie. Catch a stale tab after a different
    // account signs in on the same browser.
    if input.owner != user.id {
        return Err(StatusCode::FORBIDDEN);
    }
    write(app, user.id, input.point).await
}

pub(crate) async fn write(app: App, owner: i64, input: Snapshot) -> HttpResult<StatusCode> {
    if !(1..=crate::library::QUEUE_LIMIT).contains(&input.ids.len())
        || input.index >= input.ids.len()
        || input.ids.iter().any(|&id| id <= 0)
        || input.ids.iter().collect::<HashSet<_>>().len() != input.ids.len()
        || input.writer.len() != 32
        || !input.writer.bytes().all(|b| b.is_ascii_hexdigit())
        || input.sequence < 1
        || input.position_ms < 0
        || input.source.chars().count() > 160
    {
        return Err(StatusCode::BAD_REQUEST);
    }
    blocking(move || {
        let db = app.library.connect()?;
        let ids = serde_json::to_string(&input.ids)?;
        // A single SQLite statement orders concurrent saves. Permit gaps in
        // the queue after a rescan, but don't replace a valid queue with junk.
        let changed = db.execute(
            "INSERT INTO playback(owner,writer,sequence,ids,slot,position_ms,source,updated)
             SELECT ?1,?2,?3,?4,?5,?6,?7,unixepoch()
             WHERE EXISTS (SELECT 1 FROM json_each(?4) j JOIN tracks t ON t.id=j.value WHERE t.available=1)
             ON CONFLICT(owner) DO UPDATE SET writer=excluded.writer,sequence=excluded.sequence,
                 ids=excluded.ids,slot=excluded.slot,position_ms=excluded.position_ms,
                 source=excluded.source,updated=excluded.updated
             WHERE (writer=excluded.writer AND sequence<excluded.sequence)
                OR (writer<>excluded.writer AND ?8)",
            params![
                owner, input.writer, input.sequence, ids, input.index,
                input.position_ms, input.source, input.claim,
            ],
        )?;
        Ok(if changed == 1 {
            StatusCode::NO_CONTENT
        } else {
            StatusCode::CONFLICT
        })
    }).await
}

#[derive(Deserialize)]
pub struct Read {
    owner: i64,
    #[serde(default)]
    full: bool,
}

#[derive(Serialize)]
pub struct Saved {
    writer: String,
    updated: i64,
    source: String,
    index: usize,
    position_ms: i64,
    count: usize,
    skipped: usize,
    replaced: bool,
    items: Vec<Track>,
}

pub async fn load(
    State(app): State<App>,
    Extension(user): Extension<User>,
    Query(query): Query<Read>,
) -> HttpResult<Json<Option<Saved>>> {
    if query.owner != user.id {
        return Err(StatusCode::FORBIDDEN);
    }
    fetch(app, user.id, query.full).await.map(Json)
}

pub(crate) async fn fetch(app: App, owner: i64, full: bool) -> HttpResult<Option<Saved>> {
    blocking(move || {
        let mut db = app.library.connect()?;
        let tx = db.transaction()?;
        read(&tx, owner, full)
    })
    .await
}

fn read(db: &Connection, owner: i64, full: bool) -> anyhow::Result<Option<Saved>> {
    let row = db
        .query_row(
            "SELECT writer,updated,source,ids,slot,position_ms FROM playback WHERE owner=?",
            [owner],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, usize>(4)?,
                    r.get::<_, i64>(5)?,
                ))
            },
        )
        .optional()?;
    let Some((writer, updated, source, ids, slot, position)) = row else {
        return Ok(None);
    };

    // Keep original indices so a missing song never transfers its offset to another.
    let original: Vec<i64> = serde_json::from_str(&ids)?;
    let mut stmt = db.prepare(
        "SELECT j.key, t.duration FROM json_each(?) j JOIN tracks t ON t.id=j.value
         WHERE t.available=1 ORDER BY j.key",
    )?;
    let rows = stmt
        .query_map([&ids], |r| Ok((r.get::<_, usize>(0)?, r.get::<_, f64>(1)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let count = rows.len();
    if count == 0 {
        return Ok(None);
    }
    // Next surviving song, or the last available one if none follow.
    let index = rows.partition_point(|row| row.0 < slot).min(count - 1);
    let (selected, duration) = rows[index];
    let replaced = selected != slot;
    let position_ms = if replaced || position as f64 >= duration * 1000.0 {
        0
    } else {
        position
    };

    // Home only needs the selected song. Both views use current metadata
    // and favorites from the same read transaction as the availability check.
    let selection = if full {
        ids
    } else {
        serde_json::to_string(&[original[selected]])?
    };
    let mut stmt = db.prepare(&format!(
        "SELECT {} FROM (SELECT key AS slot,value AS pick FROM json_each(?1))
         JOIN tracks ON tracks.id=pick LEFT JOIN favorites f ON f.track_id=tracks.id AND f.owner=?2
         WHERE tracks.available=1 ORDER BY slot",
        Track::COLUMNS
    ))?;
    let items = stmt
        .query_map(params![selection, owner], Track::read)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(Some(Saved {
        writer,
        updated,
        source,
        index,
        position_ms,
        count,
        skipped: original.len() - count,
        replaced,
        items,
    }))
}
