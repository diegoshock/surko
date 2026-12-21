use crate::App;
use anyhow::{Result, ensure};
use axum::{
    Json,
    extract::{Request, State},
    http::{
        HeaderMap, StatusCode,
        header::{COOKIE, SET_COOKIE},
    },
    middleware::Next,
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use std::{
    collections::HashMap,
    fs::{self, OpenOptions},
    io::Write,
    os::unix::fs::OpenOptionsExt,
    path::Path,
    sync::Mutex,
    time::{Duration, Instant},
};
use subtle::ConstantTimeEq;
use uuid::Uuid;

pub struct Access {
    key: String,
    sessions: Mutex<HashMap<String, Instant>>,
}

impl Access {
    // Per-device credentials are derived from the installation secret. Only
    // public device IDs are stored in SQLite. Rotating clave.txt invalidates all.
    pub(crate) fn sign(&self, purpose: &str) -> String {
        use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
        use ring::hmac;
        let key = hmac::Key::new(hmac::HMAC_SHA256, self.key.as_bytes());
        URL_SAFE_NO_PAD.encode(hmac::sign(&key, purpose.as_bytes()).as_ref())
    }

    pub fn load(data: &Path) -> Result<Self> {
        let path = data.join("clave.txt");
        if !path.try_exists()? {
            let mut file = OpenOptions::new()
                .write(true)
                .create_new(true)
                .mode(0o600)
                .open(&path)?;
            writeln!(file, "{}", Uuid::new_v4())?;
            eprintln!("Clave de acceso creada en /data/clave.txt");
        }
        let key = fs::read_to_string(&path)?.trim().to_owned();
        ensure!(key.len() >= 20, "Clave de acceso inválida");
        Ok(Self {
            key,
            sessions: Default::default(),
        })
    }
}

#[derive(Deserialize)]
pub struct Login {
    key: String,
}

pub async fn login(State(app): State<App>, Json(input): Json<Login>) -> Response {
    if !bool::from(app.access.key.as_bytes().ct_eq(input.key.trim().as_bytes())) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let id = Uuid::new_v4().to_string();
    let mut sessions = app.access.sessions.lock().unwrap();
    let now = Instant::now();
    sessions.retain(|_, expires| *expires > now);
    if sessions.len() >= 128 {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    }
    sessions.insert(id.clone(), now + Duration::from_secs(7 * 86400));
    (
        StatusCode::NO_CONTENT,
        [(
            SET_COOKIE,
            format!("surko_session={id}; HttpOnly; SameSite=Strict; Path=/api; Max-Age=604800"),
        )],
    )
        .into_response()
}

fn cookie(headers: &HeaderMap) -> &str {
    headers
        .get_all(COOKIE)
        .iter()
        .filter_map(|h| h.to_str().ok())
        .flat_map(|s| s.split(';'))
        .find_map(|s| s.trim().strip_prefix("surko_session="))
        .unwrap_or("")
}

pub async fn require_session(State(app): State<App>, request: Request, next: Next) -> Response {
    let valid = app
        .access
        .sessions
        .lock()
        .unwrap()
        .get(cookie(request.headers()))
        .is_some_and(|expires| *expires > Instant::now());
    if !valid {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    next.run(request).await
}
pub async fn logout(State(app): State<App>, headers: HeaderMap) -> impl IntoResponse {
    app.access.sessions.lock().unwrap().remove(cookie(&headers));
    (
        StatusCode::NO_CONTENT,
        [(
            SET_COOKIE,
            "surko_session=; HttpOnly; SameSite=Strict; Path=/api; Max-Age=0",
        )],
    )
}
