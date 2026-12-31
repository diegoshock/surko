mod access;
mod activity;
mod clients;
mod delivery;
mod discovery;
mod library;
mod mixes;
mod online;
mod resume;
mod smart;
mod thumbnail;
use access::{Access, User};
use anyhow::{Context, ensure};
use axum::{
    Extension, Json, Router,
    body::Body,
    extract::{DefaultBodyLimit, Path, Query, Request, State},
    http::{HeaderMap, StatusCode, header},
    middleware::{self, Next},
    response::{Html, IntoResponse, Response},
    routing::{get, post, put},
};
use library::{Filter, Library, Page, Status};
use std::{env, fs, path::PathBuf, sync::Arc, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncSeekExt},
    net::TcpListener,
};
use tokio_util::io::ReaderStream;

#[derive(Clone)]
struct App {
    library: Library,
    encoder: Arc<delivery::Encoder>,
    thumbnails: Arc<thumbnail::Cache>,
    access: Arc<Access>,
    resolver: Arc<online::Resolver>,
}

type HttpResult<T> = Result<T, StatusCode>;
async fn blocking<T: Send + 'static>(
    task: impl FnOnce() -> anyhow::Result<T> + Send + 'static,
) -> HttpResult<T> {
    tokio::task::spawn_blocking(task)
        .await
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
        .map_err(|err| {
            if err.is::<rusqlite::Error>() {
                eprintln!("Error de catálogo: {err}");
                StatusCode::INTERNAL_SERVER_ERROR
            } else {
                StatusCode::NOT_FOUND
            }
        })
}
async fn tracks(
    Extension(user): Extension<User>,
    State(app): State<App>,
    Query(filter): Query<Filter>,
) -> HttpResult<Json<Page>> {
    blocking(move || app.library.page(user.id, filter))
        .await
        .map(Json)
}
async fn facets(State(app): State<App>) -> HttpResult<Json<library::Facets>> {
    blocking(move || app.library.facets()).await.map(Json)
}

async fn status(Extension(user): Extension<User>, State(app): State<App>) -> Json<Status> {
    Json(app.library.status.lock().unwrap().for_user(user.admin))
}
async fn scan(Extension(user): Extension<User>, State(app): State<App>) -> StatusCode {
    if !user.admin {
        return StatusCode::FORBIDDEN;
    }
    if app.library.start_scan() {
        StatusCode::ACCEPTED
    } else {
        StatusCode::CONFLICT
    }
}
#[derive(serde::Deserialize)]
struct Membership {
    name: String,
    add: bool,
}
async fn playlists(
    Extension(user): Extension<User>,
    State(app): State<App>,
    Path(id): Path<i64>,
) -> HttpResult<Json<Vec<library::Playlist>>> {
    blocking(move || app.library.playlists(user.id, id))
        .await
        .map(Json)
}
async fn membership(
    Extension(user): Extension<User>,
    State(app): State<App>,
    Path(id): Path<i64>,
    Json(input): Json<Membership>,
) -> HttpResult<StatusCode> {
    let name = input.name.trim();
    if id <= 0 || name.is_empty() || name.chars().count() > 80 || name.chars().any(char::is_control)
    {
        return Err(StatusCode::BAD_REQUEST);
    }
    blocking(move || {
        app.library
            .membership(user.id, id, input.name.trim(), input.add)
    })
    .await?;
    Ok(StatusCode::NO_CONTENT)
}
async fn favorite(
    Extension(user): Extension<User>,
    State(app): State<App>,
    Path(id): Path<i64>,
    Json(enabled): Json<bool>,
) -> HttpResult<StatusCode> {
    if blocking(move || app.library.favorite(user.id, id, enabled)).await? {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(StatusCode::NOT_FOUND)
    }
}
async fn lyrics(State(app): State<App>, Path(id): Path<i64>) -> HttpResult<Response> {
    let (source, text) = blocking(move || app.library.local_lyrics(id)).await?;
    Ok(([("x-surko-lyrics-source", source)], text).into_response())
}
async fn cover(State(app): State<App>, Path(id): Path<i64>) -> HttpResult<Response> {
    thumbnail::cover(State(app), Path(id), Query(Default::default())).await
}

#[derive(serde::Deserialize)]
struct Quality {
    kbps: Option<u16>,
}

#[derive(serde::Serialize)]
struct Report {
    #[serde(flatten)]
    audio: delivery::Metrics,
    thumbnails: thumbnail::Metrics,
}

async fn metrics(
    Extension(user): Extension<User>,
    State(app): State<App>,
) -> HttpResult<Json<Report>> {
    if !user.admin {
        return Err(StatusCode::FORBIDDEN);
    }
    blocking(move || {
        Ok(Json(Report {
            audio: app.encoder.metrics(),
            thumbnails: app.thumbnails.metrics(),
        }))
    })
    .await
}

async fn prepare_mp3(
    State(app): State<App>,
    Path(id): Path<i64>,
    Query(quality): Query<Quality>,
) -> HttpResult<StatusCode> {
    let kbps = quality.kbps.ok_or(StatusCode::BAD_REQUEST)?;
    let (input, _) = blocking(move || app.library.stream(id)).await?;
    app.encoder.render(input, kbps, true).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn web_audio(
    State(app): State<App>,
    Path(id): Path<i64>,
    Query(quality): Query<Quality>,
    headers: HeaderMap,
) -> HttpResult<Response> {
    let Some(kbps) = quality.kbps else {
        return audio(State(app), Path(id), headers).await;
    };
    let (input, _) = blocking(move || app.library.stream(id)).await?;
    let output = app.encoder.render(input, kbps, false).await?;
    range_response(output, "audio/mpeg", headers).await
}

async fn audio(
    State(app): State<App>,
    Path(id): Path<i64>,
    headers: HeaderMap,
) -> HttpResult<Response> {
    let (file, mime) = blocking(move || app.library.stream(id)).await?;
    range_response(file, mime, headers).await
}

async fn range_response(
    file: fs::File,
    mime: &'static str,
    headers: HeaderMap,
) -> HttpResult<Response> {
    let mut file = tokio::fs::File::from_std(file);
    let size = file
        .metadata()
        .await
        .map_err(|_| StatusCode::NOT_FOUND)?
        .len();
    if size == 0 {
        return Err(StatusCode::NOT_FOUND);
    }
    let mut response = Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCEPT_RANGES, "bytes");
    let mut length = size;
    if let Some(raw) = headers.get(header::RANGE) {
        let range = raw
            .to_str()
            .ok()
            .and_then(|s| http_range_header::parse_range_header(s).ok())
            .and_then(|parsed| parsed.validate(size).ok());
        let Some([span]) = range.as_deref() else {
            return Ok((
                StatusCode::RANGE_NOT_SATISFIABLE,
                [(header::CONTENT_RANGE, format!("bytes */{size}"))],
            )
                .into_response());
        };
        let (start, end) = (*span.start(), *span.end());
        file.seek(std::io::SeekFrom::Start(start))
            .await
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        length = end - start + 1;
        response = response
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{size}"));
    }
    response
        .header(header::CONTENT_LENGTH, length)
        .body(Body::from_stream(ReaderStream::with_capacity(
            file.take(length),
            65536,
        )))
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
}

async fn privacy(request: Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    let h = response.headers_mut();
    h.insert(header::CACHE_CONTROL, "private, no-store".parse().unwrap());
    h.insert(header::X_CONTENT_TYPE_OPTIONS, "nosniff".parse().unwrap());
    h.insert(header::REFERRER_POLICY, "no-referrer".parse().unwrap());
    h.insert(header::X_FRAME_OPTIONS, "DENY".parse().unwrap());
    response
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let music = PathBuf::from(env::var_os("SURKO_MUSIC").unwrap_or_else(|| "/music".into()));
    let data = PathBuf::from(env::var_os("SURKO_DATA").unwrap_or_else(|| "/data".into()));
    let args = env::args().skip(1).collect::<Vec<_>>();
    if !args.is_empty() {
        return access::local_command(&data, &args);
    }
    let music = music
        .canonicalize()
        .context("Comprueba el volumen /music")?;
    ensure!(
        !data.starts_with(&music),
        "/data debe estar fuera de /music"
    );
    fs::create_dir_all(&data)?;
    let data = data.canonicalize()?;
    ensure!(
        !data.starts_with(&music) && !music.starts_with(&data),
        "Usa carpetas independientes para música y datos"
    );
    let library = Library::new(music, &data)?;
    let access = Arc::new(
        Access::load(&data, &library)
            .context("Comprueba que /data permite escribir al usuario del contenedor")?,
    );
    let app = App {
        library: library.clone(),
        encoder: Arc::default(),
        thumbnails: Arc::default(),
        resolver: Arc::new(online::Resolver::new()?),
        access,
    };
    let protected = Router::new()
        .route("/status", get(status))
        .route("/metrics", get(metrics))
        .route(
            "/activity",
            get(activity::summary).post(activity::report_time),
        )
        .route(
            "/resume",
            get(resume::load)
                .put(resume::save)
                .layer(DefaultBodyLimit::max(64 * 1024)),
        )
        .route("/theme", put(access::theme))
        .route("/mixes/genres", get(mixes::genres))
        .route("/mixes/preview", post(mixes::preview))
        .route("/playlists", post(mixes::save).patch(mixes::edit))
        .route("/users", get(access::users).post(access::create))
        .route("/users/{id}", axum::routing::patch(access::enable))
        .route("/security/{action}", post(access::security))
        .route("/devices", get(clients::list).post(clients::create))
        .route("/devices/{id}", axum::routing::delete(clients::revoke))
        .route("/scan", post(scan))
        .route("/tracks", get(tracks))
        .route("/facets", get(facets))
        .route("/tracks/{id}/playlists", get(playlists).put(membership))
        .route("/tracks/{id}/radio", get(mixes::radio))
        .route("/tracks/{id}/played", post(smart::played))
        .route("/tracks/{id}/favorite", put(favorite))
        .route("/tracks/{id}/audio", get(web_audio))
        .route("/tracks/{id}/prepare", post(prepare_mp3))
        .route("/tracks/{id}/lyrics", get(lyrics))
        .route("/tracks/{id}/lyrics/{provider}", post(online::lookup))
        .route("/artist", get(discovery::profile))
        .route("/artist/info", post(online::artist_info))
        .route("/artist/radio", get(discovery::radio))
        .route("/tracks/{id}/portrait", get(thumbnail::portrait))
        .route("/tracks/{id}/cover", get(thumbnail::cover))
        .route("/logout", post(access::logout))
        .route_layer(middleware::from_fn_with_state(
            app.clone(),
            access::require_session,
        ));
    let routes = Router::new()
        .nest("/api", protected)
        .merge(clients::routes())
        .route("/api/auth", get(access::status))
        .route("/api/setup", post(access::setup))
        .route("/api/recover", post(access::recover))
        .route("/api/login", post(access::login))
        .route("/", get(async || Html(include_str!("../dist/server.html"))))
        .route(
            "/favicon.gif",
            get(async || {
                (
                    [(header::CONTENT_TYPE, "image/gif")],
                    include_bytes!("../dist/favicon.gif").as_slice(),
                )
            }),
        )
        .route(
            "/favicon.ico",
            get(async || {
                (
                    [(header::CONTENT_TYPE, "image/x-icon")],
                    include_bytes!("../dist/favicon.ico").as_slice(),
                )
            }),
        )
        .route("/healthz", get(async || "ok"))
        .layer(DefaultBodyLimit::max(4096))
        .layer(middleware::from_fn(privacy))
        .with_state(app);
    let minutes = env::var("SURKO_SCAN_MINUTES")
        .unwrap_or_else(|_| "0".into())
        .parse::<u32>()?;
    let listener = TcpListener::bind("0.0.0.0:4690").await?;
    library.start_scan();
    if minutes > 0 {
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(u64::from(minutes) * 60)).await;
                library.start_scan();
            }
        });
    }
    eprintln!("Surko {} en el puerto 4690", env!("CARGO_PKG_VERSION"));
    axum::serve(listener, routes).await?;
    Ok(())
}
