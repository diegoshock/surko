// Smart lists are projections of the current account's library. Materialize
// only IDs, in a connection-local table shared by the web and Subsonic queries.
use crate::{App, HttpResult, access::User, blocking};
use axum::{
    Extension,
    extract::{Path, State},
    http::StatusCode,
};
use rusqlite::{Connection, Result, functions::FunctionFlags, params};
use serde::Deserialize;
use std::hash::{DefaultHasher, Hash, Hasher};

#[derive(Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum List {
    Daily,
    Weekly,
    Forgotten,
    Millennial,
    Untagged,
}

pub const PLAYLISTS: [(List, &str, &str); 4] = [
    (List::Daily, "smart-daily", "Tu mix diario"),
    (List::Weekly, "smart-weekly", "Descubrimientos semanales"),
    (List::Forgotten, "smart-forgotten", "Olvidadas hace meses"),
    (
        List::Millennial,
        "smart-millennial",
        "Tus favoritas de los 2000",
    ),
];

// The web sends one event per qualified play. Subsonic may supply the
// original millisecond timestamp of a listen synced later.
pub fn record(db: &Connection, owner: i64, id: i64, at_ms: Option<i64>) -> Result<bool> {
    let changed = db.prepare_cached(
        "INSERT INTO listens(owner,track_id,first_play,last_play,last_ms,plays)
         SELECT ?1,id,stamp/1000,stamp/1000,stamp,1
         FROM tracks CROSS JOIN (SELECT coalesce(?3,cast(unixepoch('subsec')*1000 AS INTEGER)) AS stamp)
         WHERE id=?2 AND available=1
         ON CONFLICT(owner,track_id) DO UPDATE SET
           first_play=min(first_play,excluded.first_play),last_play=max(last_play,excluded.last_play),
           last_ms=max(last_ms,excluded.last_ms),
           plays=plays + (?3 IS NULL OR excluded.last_ms<>last_ms)"
    )?.execute(params![owner,id,at_ms])?;
    Ok(changed == 1)
}

pub async fn played(
    State(app): State<App>,
    Extension(user): Extension<User>,
    Path(id): Path<i64>,
) -> HttpResult<StatusCode> {
    blocking(move || {
        let db = app.library.connect()?;
        Ok(if record(&db, user.id, id, None)? {
            StatusCode::NO_CONTENT
        } else {
            StatusCode::NOT_FOUND
        })
    })
    .await
}

pub(crate) fn reset_selection(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TEMP TABLE IF NOT EXISTS chosen (
        slot INTEGER PRIMARY KEY, pick INTEGER UNIQUE NOT NULL
    ); DELETE FROM temp.chosen;",
    )?;
    Ok(())
}

pub fn select(db: &Connection, owner: i64, kind: List) -> Result<()> {
    reset_selection(db)?;
    if matches!(kind, List::Weekly | List::Daily) {
        db.create_scalar_function(
            "period_rank",
            3,
            FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
            |ctx| {
                let mut h = DefaultHasher::new();
                for i in 0..3 {
                    ctx.get::<i64>(i)?.hash(&mut h);
                }
                Ok(h.finish() as i64)
            },
        )?;
    }
    let sql = match kind {
        // Alternate familiar songs with discoveries. Listening to a new song
        // today must not reorder the mix while it's playing.
        List::Daily => {
            "WITH day AS (SELECT unixepoch('now','start of day') AS start),
             pool AS (
               SELECT t.id,t.artist, (f.track_id IS NOT NULL OR coalesce(l.first_play<day.start,0)) AS familiar,
                      period_rank(?1,day.start,t.id) AS rank
               FROM tracks t CROSS JOIN day
               LEFT JOIN favorites f ON f.owner=?1 AND f.track_id=t.id
               LEFT JOIN listens l ON l.owner=?1 AND l.track_id=t.id
               WHERE t.available=1
             ), rounds AS (
               SELECT *, row_number() OVER (PARTITION BY familiar,artist COLLATE NOCASE ORDER BY rank,id) AS turn
               FROM pool
             )
             SELECT id FROM rounds ORDER BY
               row_number() OVER (PARTITION BY familiar ORDER BY turn,rank,id), familiar DESC LIMIT 30"
        }
        List::Weekly => {
            "WITH week AS (SELECT unixepoch('now','-6 days','weekday 1','start of day') AS start)
             SELECT t.id FROM tracks t CROSS JOIN week
             LEFT JOIN listens l ON l.owner=?1 AND l.track_id=t.id
             WHERE t.available=1 AND (l.first_play IS NULL OR l.first_play>=week.start)
             ORDER BY period_rank(?1,week.start,t.id),t.id LIMIT 30"
        }
        List::Forgotten => {
            "SELECT t.id FROM listens l JOIN tracks t ON t.id=l.track_id
            WHERE l.owner=?1 AND t.available=1 AND l.last_play<=unixepoch('now','-90 days')
            ORDER BY l.last_play,t.id"
        }
        List::Millennial => {
            "SELECT t.id FROM favorites f JOIN tracks t ON t.id=f.track_id
            WHERE f.owner=?1 AND t.available=1 AND t.year BETWEEN 2000 AND 2009
            ORDER BY t.year,t.artist COLLATE NOCASE,t.album,t.disc,t.number,t.id"
        }
        List::Untagged => {
            "SELECT id FROM tracks WHERE available=1 AND coalesce(genre,'')=''
            ORDER BY album_artist COLLATE NOCASE,album,disc,number,id"
        }
    };
    let sql = format!("INSERT INTO temp.chosen(pick) {sql}");
    if kind == List::Untagged {
        db.execute(&sql, [])?;
    } else {
        db.execute(&sql, [owner])?;
    }
    Ok(())
}
