use crate::{App, HttpResult, library::Library};
use anyhow::{Context, ensure};
use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier, password_hash::SaltString};
use axum::{
    Extension, Json,
    extract::{Path, Request, State},
    http::{
        HeaderMap, StatusCode,
        header::{COOKIE, SET_COOKIE},
    },
    middleware::Next,
    response::{IntoResponse, Response},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use ring::{
    digest, hmac,
    rand::{SecureRandom, SystemRandom},
};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs,
    path::Path as FsPath,
    sync::Mutex,
    time::{Duration, Instant},
};
use tokio::sync::Semaphore;
use totp_rs::{Builder, Totp};

const UNAUTHORIZED: StatusCode = StatusCode::UNAUTHORIZED;
const INVALID: StatusCode = StatusCode::BAD_REQUEST;
const CONFLICT: StatusCode = StatusCode::CONFLICT;
const BUSY: StatusCode = StatusCode::TOO_MANY_REQUESTS;
const INTERNAL: StatusCode = StatusCode::INTERNAL_SERVER_ERROR;
const NO_CONTENT: StatusCode = StatusCode::NO_CONTENT;
const SESSION_SECS: u64 = 7 * 86400;

struct Failure(StatusCode);
impl From<rusqlite::Error> for Failure {
    fn from(_: rusqlite::Error) -> Self {
        Self(INTERNAL)
    }
}
impl From<StatusCode> for Failure {
    fn from(s: StatusCode) -> Self {
        Self(s)
    }
}
type Result<T> = std::result::Result<T, Failure>;

fn random<const N: usize>() -> [u8; N] {
    let mut buf = [0; N];
    SystemRandom::new()
        .fill(&mut buf)
        .expect("Sin fuente aleatoria del sistema");
    buf
}
fn token() -> String {
    URL_SAFE_NO_PAD.encode(random::<32>())
}
fn digest(text: &str) -> Vec<u8> {
    digest::digest(&digest::SHA256, text.as_bytes())
        .as_ref()
        .to_vec()
}
fn sign(key: &[u8], purpose: &str) -> String {
    let key = hmac::Key::new(hmac::HMAC_SHA256, key);
    URL_SAFE_NO_PAD.encode(hmac::sign(&key, purpose.as_bytes()).as_ref())
}
fn hash(password: &str) -> Result<String> {
    if password.chars().count() < 12 || password.len() > 256 || password.trim().is_empty() {
        return Err(INVALID.into());
    }
    let salt = SaltString::encode_b64(&random::<16>()).map_err(|_| INTERNAL)?;
    Ok(Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map_err(|_| INTERNAL)?
        .to_string())
}
fn verify(password: &str, encoded: &str) -> Result<()> {
    let phc = PasswordHash::new(encoded).map_err(|_| INTERNAL)?;
    Argon2::default()
        .verify_password(password.as_bytes(), &phc)
        .map_err(|_| Failure(UNAUTHORIZED))
}
fn valid_name(name: &str) -> Result<()> {
    if !(1..=40).contains(&name.len())
        || !name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._-@".contains(&c))
    {
        return Err(INVALID.into());
    }
    Ok(())
}

pub struct Access {
    key: Vec<u8>,
    dummy: String,
    failures: Mutex<HashMap<String, (Instant, u32)>>,
    expensive: Semaphore,
}

impl Access {
    pub fn sign(&self, purpose: &str) -> String {
        sign(&self.key, purpose)
    }
    pub fn load(data: &FsPath, library: &Library) -> anyhow::Result<Self> {
        let mut db = library.connect()?;
        let path = data.join("clave.txt");
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        if !tx
            .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='users'")?
            .exists([])?
        {
            tx.execute_batch("CREATE TABLE IF NOT EXISTS favorite_dates(track_id INTEGER PRIMARY KEY,since TEXT);")?;
            tx.execute_batch(include_str!("accounts.sql"))?;
            tx.execute(
                "INSERT INTO installation VALUES (?)",
                [random::<32>().as_slice()],
            )?;
            // Preserve already paired clients without retaining the shared web credential.
            if path.try_exists()? {
                ensure!(
                    fs::symlink_metadata(&path)?.is_file(),
                    "La clave anterior debe ser un archivo normal"
                );
                let old = fs::read_to_string(&path)?;
                let mut stmt = tx.prepare("SELECT id,kind FROM devices")?;
                for pair in
                    stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
                {
                    let (id, kind) = pair?;
                    let secret = sign(
                        old.trim().as_bytes(),
                        &format!("surko-client-v1/{kind}/{id}"),
                    );
                    tx.execute(
                        "UPDATE devices SET legacy_secret=? WHERE id=?",
                        params![secret, id],
                    )?;
                }
            }
        }
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS appearance (
            owner INTEGER PRIMARY KEY, theme TEXT NOT NULL
        )",
        )?;
        let key = tx.query_row("SELECT signing_key FROM installation", [], |r| r.get(0))?;
        tx.execute("DELETE FROM sessions", [])?;
        tx.commit()?;
        // Retire the old file only after the durable transaction succeeded.
        if path.try_exists()?
            && fs::symlink_metadata(&path)?.is_file()
            && fs::remove_file(path).is_err()
        {
            eprintln!("Surko ya no usa /data/clave.txt. Revisa los permisos para retirarla.");
        }
        let dummy = hash(&token()).map_err(|_| anyhow::anyhow!("No se pudo preparar Argon2id"))?;
        Ok(Self {
            key,
            dummy,
            failures: Default::default(),
            expensive: Semaphore::new(3),
        })
    }
    fn attempt<T>(&self, name: &str, task: impl FnOnce() -> Result<T>) -> Result<T> {
        let key = name.to_ascii_lowercase();
        let _permit = self.expensive.try_acquire().map_err(|_| BUSY)?;
        {
            let mut log = self.failures.lock().unwrap();
            log.retain(|_, (at, _)| at.elapsed() < Duration::from_secs(300));
            if log.len() >= 4096 || log.get(&key).is_some_and(|(_, n)| *n >= 10) {
                return Err(BUSY.into());
            }
        }
        let result = task();
        if matches!(&result, Err(Failure(StatusCode::UNAUTHORIZED))) {
            let mut log = self.failures.lock().unwrap();
            log.entry(key).or_insert((Instant::now(), 0)).1 += 1;
        }
        result
    }
}

// Available only to someone with console access to this installation.
// The web service accepts each code once, for one purpose and one account.
pub fn local_command(data: &FsPath, args: &[String]) -> anyhow::Result<()> {
    let path = data.join("surko.sqlite3");
    ensure!(path.is_file(), "Inicia Surko antes de solicitar un código");
    let db = Connection::open(path)?;
    let owner = match args {
        [cmd] if cmd == "setup" => {
            ensure!(
                !db.prepare("SELECT 1 FROM users")?.exists([])?,
                "El administrador ya existe"
            );
            0
        }
        [cmd, name] if cmd == "recover" => db
            .query_row(
                "SELECT id FROM users WHERE username=? AND enabled=1",
                [name],
                |r| r.get::<_, i64>(0),
            )
            .optional()?
            .context("Usuario no encontrado o inactivo")?,
        _ => anyhow::bail!("Usa surko setup o surko recover USUARIO"),
    };
    let code = URL_SAFE_NO_PAD.encode(random::<18>());
    db.execute(
        "INSERT OR REPLACE INTO local_codes(owner,digest,expires) VALUES(?,?,unixepoch()+900)",
        params![owner, digest(&code)],
    )?;
    println!("{code}");
    Ok(())
}

async fn execute<T: Send + 'static>(
    app: App,
    task: impl FnOnce(&mut Connection, &Access) -> Result<T> + Send + 'static,
) -> HttpResult<T> {
    tokio::task::spawn_blocking(move || {
        let mut db = app.library.connect().map_err(|_| INTERNAL)?;
        task(&mut db, &app.access).map_err(|e| e.0)
    })
    .await
    .map_err(|_| INTERNAL)?
}

#[derive(Clone, Serialize)]
pub struct User {
    pub id: i64,
    username: String,
    pub admin: bool,
    two_factor: bool,
    enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    theme: Option<String>,
    #[serde(skip)]
    session: Vec<u8>,
}
impl User {
    fn row(r: &rusqlite::Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: r.get(0)?,
            username: r.get(1)?,
            admin: r.get(2)?,
            two_factor: r.get(3)?,
            enabled: r.get(4)?,
            theme: None,
            session: vec![],
        })
    }
    fn administrator(&self) -> HttpResult<()> {
        if self.admin {
            Ok(())
        } else {
            Err(StatusCode::FORBIDDEN)
        }
    }
}
fn cookie(headers: &HeaderMap) -> Option<Vec<u8>> {
    headers
        .get_all(COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|s| s.split(';'))
        .find_map(|s| s.trim().strip_prefix("surko_session="))
        .map(digest)
}
fn session(db: &Connection, cookie: Option<Vec<u8>>) -> Result<Option<User>> {
    let Some(key) = cookie else { return Ok(None) };
    let user = db
        .query_row(
            "SELECT id,username,admin,totp IS NOT NULL,enabled FROM users
         JOIN sessions ON users.id=sessions.owner
         WHERE digest=? AND expires>unixepoch() AND enabled=1",
            [&key],
            User::row,
        )
        .optional()?;
    Ok(user.map(|mut u| {
        u.session = key;
        u
    }))
}
fn issue(db: &Connection, owner: i64) -> Result<String> {
    let id = token();
    db.execute("DELETE FROM sessions WHERE expires<=unixepoch()", [])?;
    db.execute("DELETE FROM sessions WHERE digest IN (
        SELECT digest FROM sessions WHERE owner=? ORDER BY expires DESC,rowid DESC LIMIT -1 OFFSET 15
    )", [owner])?;
    db.execute(
        "INSERT INTO sessions(digest,owner,expires) VALUES(?,?,unixepoch()+?)",
        params![digest(&id), owner, SESSION_SECS],
    )?;
    Ok(id)
}
fn with_cookie(headers: &HeaderMap, id: &str) -> Response {
    let secure = if headers
        .get("x-forwarded-proto")
        .and_then(|h| h.to_str().ok())
        == Some("https")
    {
        "; Secure"
    } else {
        ""
    };
    let ttl = if id.is_empty() { 0 } else { SESSION_SECS };
    (
        NO_CONTENT,
        [(
            SET_COOKIE,
            format!(
                "surko_session={id}; HttpOnly; SameSite=Strict; Path=/api; Max-Age={ttl}{secure}"
            ),
        )],
    )
        .into_response()
}
pub async fn status(State(app): State<App>, headers: HeaderMap) -> HttpResult<Json<Value>> {
    let key = cookie(&headers);
    execute(app, move |db, _| {
        let setup = !db.prepare("SELECT 1 FROM users")?.exists([])?;
        let mut user = session(db, key)?;
        if let Some(u) = &mut user {
            u.theme = db
                .query_row("SELECT theme FROM appearance WHERE owner=?", [u.id], |r| {
                    r.get(0)
                })
                .optional()?;
        }
        Ok(Json(json!({"setup":setup,"user":user})))
    })
    .await
}
pub async fn require_session(
    State(app): State<App>,
    mut req: Request,
    next: Next,
) -> HttpResult<Response> {
    let key = cookie(req.headers()).ok_or(UNAUTHORIZED)?;
    let user = execute(app, move |db, _| session(db, Some(key)))
        .await?
        .ok_or(UNAUTHORIZED)?;
    req.extensions_mut().insert(user);
    Ok(next.run(req).await)
}
pub async fn logout(
    State(app): State<App>,
    Extension(user): Extension<User>,
    headers: HeaderMap,
) -> HttpResult<Response> {
    execute(app, move |db, _| {
        db.execute("DELETE FROM sessions WHERE digest=?", [&user.session])?;
        Ok(())
    })
    .await?;
    Ok(with_cookie(&headers, ""))
}

#[derive(Deserialize)]
pub struct Login {
    username: String,
    password: String,
    #[serde(default)]
    code: String,
}
pub async fn setup(
    State(app): State<App>,
    headers: HeaderMap,
    Json(input): Json<Login>,
) -> HttpResult<Response> {
    redeem(app, headers, input, false).await
}
pub async fn recover(
    State(app): State<App>,
    headers: HeaderMap,
    Json(input): Json<Login>,
) -> HttpResult<Response> {
    redeem(app, headers, input, true).await
}
async fn redeem(app: App, headers: HeaderMap, input: Login, recover: bool) -> HttpResult<Response> {
    let id = execute(app, move |db, access| {
        valid_name(&input.username)?;
        let owner = if recover {
            db.query_row(
                "SELECT id FROM users WHERE username=? AND enabled=1",
                [&input.username],
                |r| r.get(0),
            )
            .optional()?
            .ok_or(UNAUTHORIZED)?
        } else {
            if db.prepare("SELECT 1 FROM users")?.exists([])? {
                return Err(CONFLICT.into());
            }
            0i64
        };
        let code = digest(input.code.trim());
        if !db
            .prepare(
                "SELECT 1 FROM local_codes WHERE owner=? AND digest=? AND expires>unixepoch()",
            )?
            .exists(params![owner, code])?
        {
            return Err(UNAUTHORIZED.into());
        }
        let _permit = access.expensive.try_acquire().map_err(|_| BUSY)?;
        let password = hash(&input.password)?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        if tx.execute(
            "DELETE FROM local_codes WHERE owner=? AND digest=? AND expires>unixepoch()",
            params![owner, code],
        )? != 1
        {
            return Err(UNAUTHORIZED.into());
        }
        let uid = if recover {
            if tx.execute(
                "UPDATE users SET password_hash=?,totp=NULL,last_step=-1 WHERE id=? AND enabled=1",
                params![password, owner],
            )? != 1
            {
                return Err(UNAUTHORIZED.into());
            }
            for table in ["sessions", "devices", "recovery_codes"] {
                tx.execute(&format!("DELETE FROM {table} WHERE owner=?"), [owner])?;
            }
            owner
        } else {
            if tx.prepare("SELECT 1 FROM users")?.exists([])? {
                return Err(CONFLICT.into());
            }
            tx.execute(
                "INSERT INTO users(id,username,password_hash,admin) VALUES (1,?,?,1)",
                params![input.username, password],
            )?;
            1
        };
        let sid = issue(&tx, uid)?;
        tx.commit()?;
        access
            .failures
            .lock()
            .unwrap()
            .remove(&input.username.to_ascii_lowercase());
        Ok(sid)
    })
    .await?;
    Ok(with_cookie(&headers, &id))
}

fn authenticator(name: &str, secret: Vec<u8>) -> Result<Totp> {
    Builder::new()
        .with_secret(secret)
        .with_issuer(Some("Surko"))
        .with_account_name(name.to_owned())
        .build()
        .map_err(|_| Failure(INTERNAL))
}
fn consume(db: &Connection, user: i64, secret: Vec<u8>, code: &str) -> Result<()> {
    let used = if code.len() == 6 {
        let step = authenticator("Surko", secret)?
            .check_current(code)
            .ok_or(UNAUTHORIZED)?;
        db.execute(
            "UPDATE users SET last_step=?1 WHERE id=?2 AND last_step<?1",
            params![step, user],
        )?
    } else {
        db.execute(
            "DELETE FROM recovery_codes WHERE owner=? AND digest=?",
            params![user, digest(code)],
        )?
    };
    if used == 1 {
        Ok(())
    } else {
        Err(UNAUTHORIZED.into())
    }
}
pub async fn login(
    State(app): State<App>,
    headers: HeaderMap,
    Json(input): Json<Login>,
) -> HttpResult<Response> {
    let login = execute(app, move |db, access| {
        valid_name(&input.username)?;
        access.attempt(&input.username, || {
            let stored = db
                .query_row(
                    "SELECT password_hash FROM users WHERE username=? AND enabled=1",
                    [&input.username],
                    |r| r.get::<_, String>(0),
                )
                .optional()?;
            verify(&input.password, stored.as_deref().unwrap_or(&access.dummy))?;
            let password = stored.ok_or(UNAUTHORIZED)?;
            let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let (uid, secret) = tx
                .query_row(
                    "SELECT id,totp FROM users WHERE username=? AND password_hash=? AND enabled=1",
                    params![input.username, password],
                    |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Option<Vec<u8>>>(1)?)),
                )
                .optional()?
                .ok_or(UNAUTHORIZED)?;
            if let Some(secret) = secret {
                if input.code.trim().is_empty() {
                    return Ok(None);
                }
                consume(&tx, uid, secret, input.code.trim())?;
            }
            let sid = issue(&tx, uid)?;
            tx.commit()?;
            access
                .failures
                .lock()
                .unwrap()
                .remove(&input.username.to_ascii_lowercase());
            Ok(Some(sid))
        })
    })
    .await?;
    Ok(match login {
        Some(id) => with_cookie(&headers, &id),
        None => (StatusCode::ACCEPTED, Json(json!({"needs_code":true}))).into_response(),
    })
}

pub async fn users(
    State(app): State<App>,
    Extension(user): Extension<User>,
) -> HttpResult<Json<Vec<User>>> {
    user.administrator()?;
    execute(app, move |db, _| {
        let mut stmt = db.prepare(
            "SELECT id,username,admin,totp IS NOT NULL,enabled FROM users ORDER BY username",
        )?;
        let entries = stmt
            .query_map([], User::row)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(Json(entries))
    })
    .await
}
#[derive(Deserialize)]
pub struct NewUser {
    username: String,
    password: String,
    #[serde(default)]
    admin: bool,
}
pub async fn create(
    State(app): State<App>,
    Extension(user): Extension<User>,
    Json(input): Json<NewUser>,
) -> HttpResult<StatusCode> {
    user.administrator()?;
    execute(app, move |db, access| {
        valid_name(&input.username)?;
        let _permit = access.expensive.try_acquire().map_err(|_| BUSY)?;
        let password = hash(&input.password)?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        current(&tx, &user)?;
        let inserted = tx.execute(
            "INSERT INTO users(username,password_hash,admin) VALUES(?,?,?)
             ON CONFLICT(username) DO NOTHING",
            params![input.username, password, input.admin],
        )?;
        if inserted == 0 {
            return Err(CONFLICT.into());
        }
        tx.commit()?;
        Ok(StatusCode::CREATED)
    })
    .await
}
#[derive(Deserialize)]
pub struct Enabled {
    enabled: bool,
}
pub async fn enable(
    State(app): State<App>,
    Extension(user): Extension<User>,
    Path(id): Path<i64>,
    Json(input): Json<Enabled>,
) -> HttpResult<StatusCode> {
    user.administrator()?;
    if id == user.id || id == 1 {
        return Err(StatusCode::FORBIDDEN);
    }
    execute(app, move |db, _| {
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        current(&tx, &user)?;
        if tx.execute(
            "UPDATE users SET enabled=? WHERE id=?",
            params![input.enabled, id],
        )? == 0
        {
            return Err(StatusCode::NOT_FOUND.into());
        }
        tx.execute("DELETE FROM sessions WHERE owner=?", [id])?;
        tx.execute("DELETE FROM local_codes WHERE owner=?", [id])?;
        tx.commit()?;
        Ok(NO_CONTENT)
    })
    .await
}

fn current(db: &Connection, user: &User) -> Result<()> {
    if session(db, Some(user.session.clone()))?.is_none() {
        return Err(UNAUTHORIZED.into());
    }
    Ok(())
}
#[derive(Deserialize)]
pub struct Security {
    #[serde(default)]
    password: String,
    #[serde(default)]
    new_password: String,
    #[serde(default)]
    code: String,
}

pub async fn security(
    State(app): State<App>,
    Extension(user): Extension<User>,
    Path(action): Path<String>,
    Json(input): Json<Security>,
) -> HttpResult<Json<Value>> {
    execute(app, move |db, access| {
        access.attempt(&user.username, || {
            change_security(db, &user, &action, &input)
        })
    })
    .await
}

fn change_security(
    db: &mut Connection,
    user: &User,
    action: &str,
    input: &Security,
) -> Result<Json<Value>> {
    let (phc, enabled) = db.query_row(
        "SELECT password_hash,totp IS NOT NULL FROM users WHERE id=?",
        [user.id],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?)),
    )?;
    if action == "enroll" {
        if enabled {
            return Err(CONFLICT.into());
        }
        let secret = random::<20>().to_vec();
        let otp = authenticator(&user.username, secret.clone())?;
        let image = otp.to_qr_base64().map_err(|_| INTERNAL)?;
        let updated=db.execute(
            "UPDATE sessions SET pending=?,pending_until=unixepoch()+600 WHERE digest=? AND owner=?",
            params![secret,user.session,user.id]
        )?;
        if updated != 1 {
            return Err(UNAUTHORIZED.into());
        }
        return Ok(Json(json!({"qr":image,"secret":otp.secret().to_base32()})));
    }
    // Argon2 runs off the async executor and outside the SQLite write lock.
    // Recheck the session and password revision inside the transaction.
    verify(&input.password, &phc)?;
    let new_hash = if action == "password" {
        Some(hash(&input.new_password)?)
    } else {
        None
    };
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    current(&tx, user)?;
    let secret = tx
        .query_row(
            "SELECT totp FROM users WHERE id=? AND password_hash=?",
            params![user.id, phc],
            |r| r.get::<_, Option<Vec<u8>>>(0),
        )
        .optional()?
        .ok_or(UNAUTHORIZED)?;
    let mut result = json!({});
    match action {
        "confirm" if secret.is_none() => {
            let pending = tx
                .query_row(
                    "SELECT pending FROM sessions WHERE digest=?
                 AND pending_until>unixepoch() AND pending IS NOT NULL",
                    [&user.session],
                    |r| r.get::<_, Vec<u8>>(0),
                )
                .optional()?
                .ok_or(CONFLICT)?;
            let step = authenticator(&user.username, pending.clone())?
                .check_current(input.code.trim())
                .ok_or(UNAUTHORIZED)?;
            tx.execute(
                "UPDATE users SET totp=?,last_step=? WHERE id=?",
                params![pending, step, user.id],
            )?;
            let mut codes = Vec::new();
            for _ in 0..8 {
                let code = URL_SAFE_NO_PAD.encode(random::<15>());
                tx.execute(
                    "INSERT INTO recovery_codes(owner,digest) VALUES(?,?)",
                    params![user.id, digest(&code)],
                )?;
                codes.push(code);
            }
            result = json!({"codes":codes});
        }
        "disable" => {
            consume(&tx, user.id, secret.ok_or(CONFLICT)?, input.code.trim())?;
            tx.execute(
                "UPDATE users SET totp=NULL,last_step=-1 WHERE id=?",
                [user.id],
            )?;
            tx.execute("DELETE FROM recovery_codes WHERE owner=?", [user.id])?;
        }
        "password" => {
            if let Some(secret) = secret {
                consume(&tx, user.id, secret, input.code.trim())?
            }
            tx.execute(
                "UPDATE users SET password_hash=? WHERE id=?",
                params![new_hash, user.id],
            )?;
        }
        _ => return Err(CONFLICT.into()),
    }
    tx.execute(
        "DELETE FROM sessions WHERE owner=? AND digest<>?",
        params![user.id, user.session],
    )?;
    tx.execute(
        "UPDATE sessions SET pending=NULL,pending_until=NULL WHERE digest=?",
        [&user.session],
    )?;
    tx.execute("DELETE FROM local_codes WHERE owner=?", [user.id])?;
    tx.commit()?;
    Ok(Json(result))
}

pub async fn theme(
    State(app): State<App>,
    Extension(user): Extension<User>,
    Json(name): Json<String>,
) -> HttpResult<StatusCode> {
    if !matches!(
        name.as_str(),
        "auto" | "black" | "crimson" | "electric" | "teal" | "gold" | "purple"
    ) {
        return Err(INVALID);
    }
    execute(app, move |db, _| {
        db.execute(
            "INSERT INTO appearance(owner,theme) VALUES(?,?)
                    ON CONFLICT(owner) DO UPDATE SET theme=excluded.theme",
            params![user.id, name],
        )?;
        Ok(NO_CONTENT)
    })
    .await
}
