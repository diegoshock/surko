// Playlist previews use the full catalog. Saving commits exactly the reviewed
// IDs, in order, in a single transaction scoped to the signed-in account.
use crate::{
    App, HttpResult,
    access::User,
    blocking,
    library::{Track, normalize},
    smart,
};
use axum::{
    Extension, Json,
    extract::{Path, State},
    http::StatusCode,
};
use rusqlite::{
    Connection, OptionalExtension, TransactionBehavior, functions::FunctionFlags, params,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};

#[derive(Serialize)]
pub struct Genre {
    name: String,
    count: i64,
}

// A track may have multiple tags. Don't split slashes in names like Pop/Rock.
pub(crate) fn tags(raw: &str) -> BTreeMap<String, &str> {
    let mut result = BTreeMap::new();
    for tag in raw
        .split([';', '|'])
        .map(str::trim)
        .filter(|t| !t.is_empty())
    {
        result.entry(normalize(tag)).or_insert(tag);
    }
    if result.is_empty() {
        result.insert(String::new(), "");
    }
    result
}

pub async fn genres(State(app): State<App>) -> HttpResult<Json<Vec<Genre>>> {
    blocking(move || {
        let db = app.library.connect()?;
        let mut stmt = db.prepare(
            "SELECT coalesce(genre,''),count(*) FROM tracks WHERE available=1 GROUP BY genre ORDER BY count(*) DESC, genre",
        )?;
        let mut counts = BTreeMap::new();
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let raw: String = row.get(0)?;
            let count: i64 = row.get(1)?;
            for (key, tag) in tags(&raw) {
                let genre = counts.entry(key).or_insert_with(|| Genre {
                    name: tag.to_owned(),
                    count: 0,
                });
                genre.count += count;
            }
        }
        Ok(Json(counts.into_values().collect()))
    })
    .await
}

#[derive(Deserialize)]
pub struct Criteria {
    genre: Option<String>,
    favorites: bool,
    variety: bool,
    limit: u8,
}
#[derive(Serialize)]
pub struct Pick {
    id: i64,
    title: String,
    artist: String,
    duration: f64,
    album: String,
    album_artist: String,
}

pub async fn preview(
    State(app): State<App>,
    Extension(user): Extension<User>,
    Json(input): Json<Criteria>,
) -> HttpResult<Json<Vec<Pick>>> {
    if !(1..=60).contains(&input.limit) {
        return Err(StatusCode::BAD_REQUEST);
    }
    blocking(move || {
        let db = app.library.connect()?;
        let filter = input.genre.map(|s| normalize(s.trim()));
        let all = filter.is_none();
        db.create_scalar_function(
            "genre_matches",
            1,
            FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
            move |ctx| {
                let raw = ctx.get::<String>(0)?;
                Ok(filter
                    .as_ref()
                    .is_none_or(|key| tags(&raw).contains_key(key)))
            },
        )?;
        // Give each artist a first pick before any second pick, then reshuffle
        // each round. The outer order is the order presented for review.
        let order = if input.variety {
            "row_number() OVER (PARTITION BY artist COLLATE NOCASE ORDER BY random()), random()"
        } else {
            "random()"
        };
        let mut query = db.prepare(&format!(
            "SELECT t.id,t.title,t.artist,t.duration,t.album,t.album_artist FROM tracks t
             WHERE available=1 AND (?1 OR genre_matches(coalesce(genre,'')))
             AND (NOT ?2 OR EXISTS (SELECT 1 FROM favorites WHERE owner=?3 AND track_id=t.id))
             ORDER BY {order} LIMIT ?4"
        ))?;
        let rows = query
            .query_map(params![all, input.favorites, user.id, input.limit], |r| {
                Ok(Pick {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    artist: r.get(2)?,
                    duration: r.get(3)?,
                    album: r.get(4)?,
                    album_artist: r.get(5)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(Json(rows))
    })
    .await
}

pub(crate) fn register_shared_genre(
    db: &Connection,
    genres: HashSet<String>,
) -> rusqlite::Result<()> {
    db.create_scalar_function(
        "shared_genre",
        1,
        FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
        move |ctx| {
            let other = ctx.get::<String>(0)?;
            Ok(!genres.is_empty() && tags(&other).keys().any(|key| genres.contains(key)))
        },
    )
}

// Reuse the smart-list ordering for both clients. A missing genre never
// counts as a match. Subsonic asks for matches only, the web radio may
// continue with less recently played songs from the rest of the library.
pub fn related(
    db: &Connection,
    owner: i64,
    seed: i64,
    limit: i64,
    extend: bool,
) -> rusqlite::Result<bool> {
    let Some((artist, raw)) = db
        .query_row(
            "SELECT artist,coalesce(genre,'') FROM tracks WHERE id=? AND available=1",
            [seed],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
        )
        .optional()?
    else {
        return Ok(false);
    };
    smart::reset_selection(db)?;
    let genres: HashSet<_> = tags(&raw).into_keys().filter(|s| !s.is_empty()).collect();
    register_shared_genre(db, genres)?;
    db.execute(
        "INSERT INTO temp.chosen(pick)
         WITH pool AS MATERIALIZED (
           SELECT t.id,t.artist,
             CASE WHEN shared_genre(coalesce(t.genre,'')) THEN 0
                  WHEN t.artist=?1 COLLATE NOCASE AND t.artist<>'Artista desconocido' THEN 1 ELSE 2 END AS tier,
             coalesce(l.last_play,0) AS last
           FROM tracks t LEFT JOIN listens l ON l.owner=?2 AND l.track_id=t.id
           WHERE t.available=1 AND t.id<>?3
         )
         SELECT id FROM pool WHERE ?4 OR tier<2
         ORDER BY tier, row_number() OVER (
             PARTITION BY tier,artist COLLATE NOCASE ORDER BY last, random()
         ),last,random() LIMIT ?5",
        params![artist, owner, seed, extend, limit],
    )?;
    Ok(true)
}

pub async fn radio(
    State(app): State<App>,
    Extension(user): Extension<User>,
    Path(seed): Path<i64>,
) -> HttpResult<Json<Vec<Track>>> {
    blocking(move || {
        let mut db = app.library.connect()?;
        let tx = db.transaction()?;
        anyhow::ensure!(
            related(&tx, user.id, seed, 29, true)?,
            "Pista no disponible"
        );
        let mut stmt = tx.prepare(&format!(
            "SELECT {} FROM tracks JOIN temp.chosen ON pick=tracks.id
             LEFT JOIN favorites f ON f.track_id=tracks.id AND f.owner=?1 ORDER BY slot",
            Track::COLUMNS
        ))?;
        Ok(Json(
            stmt.query_map([user.id], Track::read)?
                .collect::<rusqlite::Result<_>>()?,
        ))
    })
    .await
}

#[derive(Deserialize)]
pub struct Save {
    name: String,
    ids: Vec<i64>,
}
pub async fn save(
    State(app): State<App>,
    Extension(user): Extension<User>,
    Json(input): Json<Save>,
) -> HttpResult<StatusCode> {
    let name = input.name.trim().to_owned();
    if name.is_empty()
        || name.chars().count() > 80
        || name.chars().any(char::is_control)
        || !(1..=300).contains(&input.ids.len())
        || input.ids.iter().any(|&n| n <= 0)
        || input.ids.iter().collect::<HashSet<_>>().len() != input.ids.len()
    {
        return Err(StatusCode::BAD_REQUEST);
    }
    blocking(move || {
        let mut db = app.library.connect()?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        if tx
            .prepare("SELECT 1 FROM playlist_tracks WHERE owner=? AND name=? COLLATE NOCASE")?
            .exists(params![user.id, name])?
        {
            return Ok(StatusCode::CONFLICT);
        }
        for id in input.ids {
            if tx
                .prepare_cached(
                    "INSERT INTO playlist_tracks(owner,name,track_id)
                                  SELECT ?,?,id FROM tracks WHERE available=1 AND id=?",
                )?
                .execute(params![user.id, name, id])?
                != 1
            {
                return Ok(StatusCode::UNPROCESSABLE_ENTITY);
            }
        }
        tx.commit()?;
        Ok(StatusCode::CREATED)
    })
    .await
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase")]
pub enum Edit {
    Rename { name: String, to: String },
    Delete { name: String },
}

// Lists are stored as memberships. Change all their rows together, including
// temporarily unavailable tracks, without changing files or playback state.
pub async fn edit(
    State(app): State<App>,
    Extension(user): Extension<User>,
    Json(input): Json<Edit>,
) -> HttpResult<StatusCode> {
    blocking(move || {
        let mut db = app.library.connect()?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let changed = match input {
            Edit::Rename { name, to } => {
                let to = to.trim();
                if to.is_empty() || to.chars().count() > 80 || to.chars().any(char::is_control) {
                    return Ok(StatusCode::BAD_REQUEST);
                }
                if tx.prepare("SELECT 1 FROM playlist_tracks WHERE owner=? AND name=? COLLATE NOCASE AND name<>?")?
                    .exists(params![user.id, to, name])? {
                    return Ok(StatusCode::CONFLICT);
                }
                tx.execute("UPDATE playlist_tracks SET name=? WHERE owner=? AND name=?",params![to, user.id, name])?
            }
            Edit::Delete { name } => tx.execute(
                "DELETE FROM playlist_tracks WHERE owner=? AND name=?",
                params![user.id, name],
            )?,
        };
        if changed == 0 {
            return Ok(StatusCode::NOT_FOUND);
        }
        tx.commit()?;
        Ok(StatusCode::NO_CONTENT)
    }).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn grouped_tags() {
        assert_eq!(
            tags(" Pop/Rock | Electrónica; ELECTRONICA ")
                .into_keys()
                .collect::<Vec<_>>(),
            ["electronica", "pop/rock"]
        );
        assert_eq!(tags("  ; ").get(""), Some(&""));
    }
}
