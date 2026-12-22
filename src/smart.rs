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
    Weekly,
    Forgotten,
    Millennial,
    Untagged,
}

pub const PLAYLISTS: [(List, &str, &str); 3] = [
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

pub fn select(db: &Connection, owner: i64, kind: List) -> Result<()> {
    db.execute_batch(
        "CREATE TEMP TABLE IF NOT EXISTS chosen (
        slot INTEGER PRIMARY KEY, pick INTEGER UNIQUE NOT NULL
    ); DELETE FROM temp.chosen;",
    )?;
    let sql = match kind {
        List::Weekly => {
            // Monday 00:00 UTC. Plays during this week stay in this week's mix.
            db.create_scalar_function(
                "weekly_rank",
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
            "WITH week AS (SELECT unixepoch('now','-6 days','weekday 1','start of day') AS start)
             SELECT t.id FROM tracks t CROSS JOIN week
             LEFT JOIN listens l ON l.owner=?1 AND l.track_id=t.id
             WHERE t.available=1 AND (l.first_play IS NULL OR l.first_play>=week.start)
             ORDER BY weekly_rank(?1,week.start,t.id),t.id LIMIT 30"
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
