// Playlist previews use the full catalog. Saving commits exactly the reviewed
// IDs, in order, in a single transaction scoped to the signed-in account.
use crate::{App, HttpResult, access::User, blocking, library::normalize};
use axum::{Extension, Json, extract::State, http::StatusCode};
use rusqlite::{TransactionBehavior, functions::FunctionFlags, params};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};

#[derive(Serialize)]
pub struct Genre {
    name: String,
    count: i64,
}

// A track may have multiple tags. Don't split slashes in names like Pop/Rock.
fn tags(raw: &str) -> BTreeMap<String, &str> {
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
        || !(1..=60).contains(&input.ids.len())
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
