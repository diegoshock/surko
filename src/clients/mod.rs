mod addon;
mod catalog;
mod lyrics;
mod subsonic;

use crate::{
    App, HttpResult,
    access::{Access, User},
    blocking,
};
use axum::{
    Extension, Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{get, post},
};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use subtle::ConstantTimeEq;
use uuid::Uuid;

pub fn routes() -> Router<App> {
    Router::new()
        .route(
            "/rest/{method}",
            get(subsonic::handle).post(subsonic::handle),
        )
        // Only the queue checkpoint needs more than the normal 4 KiB form limit.
        .route(
            "/rest/surkoDesktop.view",
            post(subsonic::desktop).layer(axum::extract::DefaultBodyLimit::max(96 * 1024)),
        )
        .route("/addon/{id}/{key}/manifest.json", get(addon::manifest))
        .route("/addon/{id}/{key}/search", get(addon::search))
        .route("/addon/{id}/{key}/stream/{song}", get(addon::stream))
        .route(
            "/media/{id}/{expiry}/{signature}/{kind}/{song}",
            get(addon::media),
        )
}

#[derive(Serialize)]
pub struct Device {
    id: String,
    label: String,
    kind: String,
    base: String,
    #[serde(skip)]
    owner: i64,
    #[serde(skip)]
    legacy: Option<String>,
}

impl Device {
    fn read(row: &rusqlite::Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get(0)?,
            label: row.get(1)?,
            kind: row.get(2)?,
            base: row.get(3)?,
            owner: row.get(4)?,
            legacy: row.get(5)?,
        })
    }
    fn password(&self, access: &Access) -> String {
        if let Some(secret) = &self.legacy {
            return secret.clone();
        }
        access.sign(&format!("surko-client-v1/{}/{}", self.kind, self.id))
    }
}

fn equal(a: &str, b: &str) -> bool {
    bool::from(a.as_bytes().ct_eq(b.as_bytes()))
}

async fn device(app: &App, id: String, kind: &'static str) -> HttpResult<Device> {
    let library = app.library.clone();
    blocking(move || {
        Ok(library
            .connect()?
            .query_row(
                "SELECT id,label,kind,base,owner,legacy_secret FROM devices WHERE id=? AND kind=? AND EXISTS (SELECT 1 FROM users WHERE users.id=devices.owner AND enabled=1)",
                params![id, kind],
                Device::read,
            )
            .optional()?)
    })
    .await?
    .ok_or(StatusCode::UNAUTHORIZED)
}

pub async fn list(
    State(app): State<App>,
    Extension(user): Extension<User>,
) -> HttpResult<Json<Vec<Device>>> {
    blocking(move || {
        let db = app.library.connect()?;
        let mut query = db.prepare(
            "SELECT id,label,kind,base,owner,NULL FROM devices WHERE owner=? ORDER BY rowid DESC",
        )?;
        let rows = query.query_map([user.id], Device::read)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    })
    .await
    .map(Json)
}

#[derive(Deserialize)]
pub struct Pair {
    label: String,
    kind: String,
    base: String,
}

pub async fn create(
    State(app): State<App>,
    Extension(user): Extension<User>,
    Json(input): Json<Pair>,
) -> HttpResult<Json<Value>> {
    let label = input.label.trim();
    let url = url::Url::parse(input.base.trim()).map_err(|_| StatusCode::BAD_REQUEST)?;
    if !matches!(input.kind.as_str(), "addon" | "subsonic" | "apikey")
        || !matches!(url.scheme(), "https" | "http")
        || (input.kind != "subsonic" && url.scheme() != "https")
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != "/"
        || label.is_empty()
        || label.chars().count() > 60
        || label.chars().any(char::is_control)
    {
        return Err(StatusCode::BAD_REQUEST);
    }
    let item = Device {
        id: format!("surko-{}", &Uuid::new_v4().simple().to_string()[..12]),
        owner: user.id,
        legacy: None,
        label: label.to_owned(),
        kind: input.kind,
        base: url.origin().ascii_serialization(),
    };
    let password = item.password(&app.access);
    let result = if item.kind == "addon" {
        json!({"device":item,"manifest":format!("{}/addon/{}/{password}/manifest.json",item.base,item.id)})
    } else if item.kind == "apikey" {
        json!({"device":item,"apiKey":format!("{}.{password}",item.id)})
    } else {
        json!({"device":item,"password":password})
    };
    let inserted = blocking(move || {
        Ok(app.library.connect()?.execute(
            "INSERT INTO devices(id,label,kind,base,owner) SELECT ?1,?2,?3,?4,?5 WHERE (SELECT count(*) FROM devices WHERE owner=?5)<64",
            params![item.id,item.label,item.kind,item.base,item.owner],
        )?)
    })
    .await?;
    if inserted == 0 {
        return Err(StatusCode::CONFLICT);
    }
    Ok(Json(result))
}

pub async fn revoke(
    State(app): State<App>,
    Extension(user): Extension<User>,
    Path(id): Path<String>,
) -> HttpResult<StatusCode> {
    blocking(move || {
        app.library.connect()?.execute(
            "DELETE FROM devices WHERE id=? AND owner=?",
            params![id, user.id],
        )?;
        Ok(())
    })
    .await?;
    Ok(StatusCode::NO_CONTENT)
}
