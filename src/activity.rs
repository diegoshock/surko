// Private listening summaries. Web and Desktop measure active playback. Subsonic scrobbles count as plays but do not carry elapsed time.
use crate::{App, HttpResult, access::User, blocking, library::Track};
use axum::{Extension, Json, extract::State, http::StatusCode};
use rusqlite::{Connection, OptionalExtension, Result};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
pub struct Elapsed {
    milliseconds: u32,
}

pub async fn report_time(
    State(app): State<App>,
    Extension(user): Extension<User>,
    Json(input): Json<Elapsed>,
) -> HttpResult<StatusCode> {
    add_time(app, user.id, input.milliseconds).await
}
pub(crate) async fn add_time(app: App, owner: i64, milliseconds: u32) -> HttpResult<StatusCode> {
    if !(1..=3_600_000).contains(&milliseconds) {
        return Err(StatusCode::BAD_REQUEST);
    }
    blocking(move || {
        let db = app.library.connect()?;
        db.execute(
            "INSERT INTO listening_time(owner,played_ms) VALUES (?1,?2)
            ON CONFLICT(owner) DO UPDATE SET played_ms=played_ms+excluded.played_ms",
            rusqlite::params![owner, milliseconds],
        )?;
        Ok(StatusCode::NO_CONTENT)
    })
    .await
}

#[derive(Serialize)]
struct Entry {
    track: Track,
    plays: i64,
    last_play: i64,
}

#[derive(Serialize)]
pub struct Summary {
    milliseconds: i64,
    plays: i64,
    top: Vec<Entry>,
    recent: Vec<Entry>,
    artist: Option<Entry>,
    album: Option<Entry>,
}

enum Ranking {
    Top,
    Recent,
    Artist,
    Album,
}
fn ranking(db: &Connection, owner: i64, kind: Ranking) -> Result<Vec<Entry>> {
    // The latest listen supplies the artwork of its group. Resolve tied totals
    // by most recent listen and finally by track ID.
    let (score, filter, order, limit) = match kind {
        Ranking::Top => ("l.plays", "AND l.plays>0", "score DESC,", 6),
        Ranking::Recent => ("l.plays", "", "", 6),
        Ranking::Artist => (
            "sum(l.plays) OVER (PARTITION BY artist COLLATE NOCASE)",
            "AND l.plays>0",
            "score DESC,",
            1,
        ),
        Ranking::Album => (
            "sum(l.plays) OVER (PARTITION BY album_artist COLLATE NOCASE,album COLLATE NOCASE)",
            "AND l.plays>0",
            "score DESC,",
            1,
        ),
    };
    let columns = Track::COLUMNS;
    let mut stmt = db.prepare(&format!(
        "SELECT {columns},{score} AS score,l.last_play AS last_play
         FROM listens l JOIN tracks ON tracks.id=l.track_id
         LEFT JOIN favorites f ON f.track_id=tracks.id AND f.owner=?1
         WHERE l.owner=?1 AND available=1 {filter}
         ORDER BY {order} l.last_ms DESC,tracks.id LIMIT {limit}"
    ))?;
    stmt.query_map([owner], |r| {
        Ok(Entry {
            track: Track::read(r)?,
            plays: r.get("score")?,
            last_play: r.get("last_play")?,
        })
    })?
    .collect()
}

pub async fn summary(
    State(app): State<App>,
    Extension(user): Extension<User>,
) -> HttpResult<Json<Summary>> {
    read(app, user.id).await.map(Json)
}
pub(crate) async fn read(app: App, owner: i64) -> HttpResult<Summary> {
    blocking(move || {
        let mut db = app.library.connect()?;
        let tx = db.transaction()?;
        Ok(Summary {
            milliseconds: tx
                .query_row(
                    "SELECT played_ms FROM listening_time WHERE owner=?",
                    [owner],
                    |r| r.get(0),
                )
                .optional()?
                .unwrap_or(0),
            plays: tx.query_row(
                "SELECT coalesce(sum(plays),0) FROM listens WHERE owner=?",
                [owner],
                |r| r.get(0),
            )?,
            top: ranking(&tx, owner, Ranking::Top)?,
            recent: ranking(&tx, owner, Ranking::Recent)?,
            artist: ranking(&tx, owner, Ranking::Artist)?.pop(),
            album: ranking(&tx, owner, Ranking::Album)?.pop(),
        })
    })
    .await
}
