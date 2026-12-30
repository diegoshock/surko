#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]
mod subsonic;
mod vault;
#[cfg(windows)]
mod windows_http;
use axum::{
    Json, Router,
    body::Body,
    extract::{DefaultBodyLimit, Path, Query, Request, State},
    http::{HeaderMap, StatusCode, header},
    middleware::{self, Next},
    response::{Html, IntoResponse, Response},
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;
use subsonic::{Config, Server};
use tokio::{net::TcpListener, sync::Mutex};

type Session = Arc<Mutex<Option<Arc<Server>>>>;
type Failure = (StatusCode, &'static str);
fn problem(message: &'static str) -> Failure {
    (StatusCode::BAD_GATEWAY, message)
}
#[derive(Deserialize)]
struct Login {
    config: Config,
    remember: bool,
}

async fn establish(
    session: Session,
    config: Config,
    remember: Option<bool>,
) -> Result<Json<Value>, Failure> {
    let mut slot = session.lock().await;
    let server = Server::connect(config).await.map_err(problem)?;
    match remember {
        Some(true) => server.save().map_err(problem)?,
        Some(false) => vault::clear().map_err(problem)?,
        _ => {}
    }
    let info = json!({"server":server.name});
    *slot = Some(Arc::new(server));
    Ok(Json(info))
}
async fn probe(Json(input): Json<subsonic::Probe>) -> Result<Json<subsonic::Reachable>, Failure> {
    subsonic::probe(input).await.map(Json).map_err(problem)
}
async fn connect(
    State(session): State<Session>,
    Json(login): Json<Login>,
) -> Result<Json<Value>, Failure> {
    establish(session, login.config, Some(login.remember)).await
}
async fn restore(State(session): State<Session>) -> Result<Json<Value>, Failure> {
    if let Some(server) = session.lock().await.as_ref() {
        return Ok(Json(json!({"server":server.name})));
    }
    match vault::read().map_err(problem)? {
        Some(config) => establish(session, config, None).await,
        None => Ok(Json(Value::Null)),
    }
}
async fn forget(State(session): State<Session>) -> Result<Json<Value>, Failure> {
    let mut slot = session.lock().await;
    *slot = None;
    vault::clear().map_err(problem)?;
    Ok(Json(Value::Null))
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Params {
    id: String,
    offset: u32,
}
async fn resource(
    State(session): State<Session>,
    Path(action): Path<String>,
    Query(query): Query<Params>,
    headers: HeaderMap,
) -> Result<Response, Failure> {
    let server = session
        .lock()
        .await
        .clone()
        .ok_or((StatusCode::UNAUTHORIZED, "Vuelve a conectar el servidor."))?;
    let id = query.id.as_str();
    if matches!(
        action.as_str(),
        "stream" | "cover" | "lyrics" | "playlist" | "played"
    ) && (id.is_empty() || id.len() > 4096)
    {
        return Err((StatusCode::BAD_REQUEST, "Identificador no válido."));
    }
    let offset = query.offset.to_string();
    let (method, params) = match action.as_str() {
        "songs" => (
            "search3",
            vec![
                ("query", ""),
                ("artistCount", "0"),
                ("albumCount", "0"),
                ("songCount", "500"),
                ("songOffset", offset.as_str()),
            ],
        ),
        "lists" => ("getPlaylists", vec![]),
        "playlist" => ("getPlaylist", vec![("id", id)]),
        "lyrics" => ("getLyricsBySongId", vec![("id", id)]),
        "stream" | "cover" => {
            let image = action == "cover";
            let method = if image { "getCoverArt" } else { "stream" };
            let range = if image {
                None
            } else {
                headers.get(header::RANGE)
            };
            let response = server
                .request(method, &[("id", id)], range)
                .await
                .map_err(problem)?;
            let media = response
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .split(';')
                .next()
                .unwrap_or("");
            let valid = if image {
                matches!(
                    media,
                    "image/png" | "image/jpeg" | "image/webp" | "image/gif" | "image/avif"
                )
            } else {
                media.starts_with("audio/")
                    || matches!(
                        media,
                        "application/octet-stream" | "application/ogg" | "video/mp4"
                    )
            };
            if !valid {
                return Err((StatusCode::NOT_FOUND, "Recurso no disponible."));
            }
            let mut output = Response::builder()
                .status(response.status())
                .header(header::CONTENT_TYPE, media);
            for key in [
                header::CONTENT_LENGTH,
                header::ACCEPT_RANGES,
                header::CONTENT_RANGE,
            ] {
                if let Some(value) = response.headers().get(&key) {
                    output = output.header(key, value);
                }
            }
            return output
                .body(Body::from_stream(response.bytes_stream()))
                .map_err(|_| problem("Error de transferencia."));
        }
        _ => return Err((StatusCode::NOT_FOUND, "Operación desconocida.")),
    };
    Ok(Json(server.json(method, &params).await.map_err(problem)?).into_response())
}

async fn played(
    State(session): State<Session>,
    Query(query): Query<Params>,
) -> Result<StatusCode, Failure> {
    let server = session
        .lock()
        .await
        .clone()
        .ok_or((StatusCode::UNAUTHORIZED, "Sin conexión."))?;
    server
        .json("scrobble", &[("id", &query.id), ("submission", "true")])
        .await
        .map_err(problem)?;
    Ok(StatusCode::NO_CONTENT)
}

// A per-launch capability and a random loopback port isolate the webview.
// The server only exposes bundled content and the fixed Subsonic operations.
async fn start() -> std::io::Result<String> {
    let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
    let host = listener.local_addr()?.to_string();
    let base = format!("/{}", uuid::Uuid::new_v4().simple());
    let origin = format!("http://{host}");
    let url = format!("{origin}{base}/index.html");
    let routes = Router::new()
        .route(
            "/index.html",
            get(|| async { Html(include_str!("../dist/index.html")) }),
        )
        .route(
            "/ui.js",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "text/javascript")],
                    include_str!("../dist/ui.js"),
                )
            }),
        )
        .route(
            "/ui.css",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "text/css")],
                    include_str!("../dist/ui.css"),
                )
            }),
        )
        .route("/probe", post(probe))
        .route("/connect", post(connect))
        .route("/restore", post(restore))
        .route("/forget", post(forget))
        .route("/played", post(played))
        .route("/{action}", get(resource))
        .layer(DefaultBodyLimit::max(16384))
        .with_state(Session::default());
    let app=Router::new().nest(&base,routes)
      .layer(middleware::from_fn(move |req:Request,next:Next|{
        let valid=req.headers().get(header::HOST).is_some_and(|h|h==host.as_str())
            && req.headers().get(header::ORIGIN).is_none_or(|h|h==origin.as_str());
        async move{
          if !valid {return StatusCode::FORBIDDEN.into_response();}
          let mut response=next.run(req).await;
          let h=response.headers_mut();
          h.insert(header::CONTENT_SECURITY_POLICY,"default-src 'none'; script-src 'self'; connect-src 'self'; media-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; font-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'".parse().unwrap());
          h.insert(header::REFERRER_POLICY,"no-referrer".parse().unwrap());
          h.insert(header::CACHE_CONTROL,"no-store".parse().unwrap());
          h.insert(header::X_CONTENT_TYPE_OPTIONS,"nosniff".parse().unwrap());
          response
        }
      }));
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    Ok(url)
}
#[cfg(windows)]
fn main() {
    let runtime = tokio::runtime::Runtime::new().expect("Runtime");
    let address = runtime.block_on(start()).expect("Puerto local");
    tauri::Builder::default()
        .setup(move |app| {
            let url = tauri::Url::parse(&address)?;
            tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::External(url.clone()))
                .title("Surko Desktop")
                .inner_size(1280., 820.)
                .min_inner_size(820., 600.)
                .on_navigation(move |next| next == &url)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("No se pudo iniciar Surko Desktop");
}

#[cfg(not(windows))]
#[tokio::main]
async fn main() {
    // Developer harness only. The Windows build never prints the capability.
    println!("{}", start().await.unwrap());
    std::future::pending::<()>().await;
}
