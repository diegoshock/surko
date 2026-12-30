//! WinHTTP resolves the signed-in user's system proxy (including PAC/WPAD)
//! for the actual URL. Never fall back to another transport after a failure.
use crate::subsonic::Result;
use axum::http::{self, header::*};
use reqwest::{Body, Response, Url};
use serde::Serialize;
use std::{
    ffi::c_void,
    io,
    ptr::{null, null_mut},
    sync::Arc,
    time::Duration,
};
use tokio::sync::{Semaphore, mpsc, oneshot};
use windows_sys::Win32::{Foundation::GetLastError, Networking::WinHttp::*};

const TIMEOUT: &str = "RED-01 · Windows agotó el tiempo de conexión. Comprueba con TI el acceso del proxy a este servidor.";
const FAILURE: &str =
    "RED-04 · Windows no pudo establecer la conexión. Revisa la red y el proxy de Windows.";
static SLOTS: Semaphore = Semaphore::const_new(10);

fn problem() -> &'static str {
    // Never return raw URLs, proxy addresses, headers or response bodies.
    match unsafe { GetLastError() } {
        ERROR_WINHTTP_AUTODETECTION_FAILED
        | ERROR_WINHTTP_AUTO_PROXY_SERVICE_ERROR
        | ERROR_WINHTTP_BAD_AUTO_PROXY_SCRIPT
        | ERROR_WINHTTP_UNABLE_TO_DOWNLOAD_SCRIPT => {
            "PROXY-01 · Windows no pudo cargar la configuración automática del proxy. Consulta con TI."
        }
        ERROR_WINHTTP_LOGIN_FAILURE | ERROR_WINHTTP_CLIENT_AUTH_CERT_NEEDED_PROXY => {
            "PROXY-02 · Windows no pudo autenticar la conexión. Consulta con TI los requisitos del proxy."
        }
        ERROR_WINHTTP_TIMEOUT => TIMEOUT,
        ERROR_WINHTTP_NAME_NOT_RESOLVED => {
            "DNS-01 · Windows no pudo resolver el nombre del servidor o del proxy."
        }
        ERROR_WINHTTP_SECURE_FAILURE
        | ERROR_WINHTTP_SECURE_FAILURE_PROXY
        | ERROR_WINHTTP_SECURE_CERT_CN_INVALID
        | ERROR_WINHTTP_SECURE_CERT_DATE_INVALID
        | ERROR_WINHTTP_SECURE_INVALID_CERT
        | ERROR_WINHTTP_SECURE_CERT_REVOKED => {
            "TLS-01 · Windows no pudo validar la conexión segura. Consulta con TI el certificado del servidor o del proxy."
        }
        _ => FAILURE,
    }
}

fn ok(value: i32) -> Result<()> {
    if value == 0 { Err(problem()) } else { Ok(()) }
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}

struct Handle(*mut c_void);
impl Handle {
    fn new(raw: *mut c_void) -> Result<Self> {
        if raw.is_null() {
            Err(problem())
        } else {
            Ok(Self(raw))
        }
    }
    fn option(&self, key: u32, value: u32) -> Result<()> {
        // SAFETY: all options used here take one DWORD and are set synchronously.
        ok(unsafe { WinHttpSetOption(self.0, key, (&raw const value).cast(), 4) })
    }
}
impl Drop for Handle {
    fn drop(&mut self) {
        // SAFETY: each successful open owns one handle until its last use.
        unsafe {
            WinHttpCloseHandle(self.0);
        }
    }
}

struct Session {
    handle: Handle,
}
// SAFETY: WinHTTP supports concurrent connections on a session. Only the
// configured session is shared via Arc. Child handles stay on one worker and
// close before that worker releases its reference to the session.
unsafe impl Send for Session {}
unsafe impl Sync for Session {}

pub struct Client {
    session: Arc<Session>,
    headers: String,
}

impl Client {
    pub fn new(headers: HeaderMap) -> Result<Self> {
        Self::open(headers, WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, None)
    }

    fn open(headers: HeaderMap, access: u32, proxy: Option<&str>) -> Result<Self> {
        let agent = wide(concat!("SurkoDesktop/", env!("CARGO_PKG_VERSION")));
        let proxy = proxy.map(wide);
        // SAFETY: optional proxy and agent strings are NUL-terminated, live for
        // the call and no asynchronous callback is requested.
        let session = unsafe {
            let session = Handle::new(WinHttpOpen(
                agent.as_ptr(),
                access,
                proxy.as_ref().map_or(null(), |s| s.as_ptr()),
                null(),
                0,
            ))?;
            ok(WinHttpSetTimeouts(
                session.0, 10_000, 20_000, 20_000, 30_000,
            ))?;
            session
        };
        let mut fields = String::from("Content-Type: application/x-www-form-urlencoded\r\n");
        for (name, value) in &headers {
            append(&mut fields, name.as_str(), value)?;
        }
        Ok(Self {
            session: Arc::new(Session { handle: session }),
            headers: fields,
        })
    }

    pub async fn post(
        &self,
        url: Url,
        form: &impl Serialize,
        range: Option<&HeaderValue>,
    ) -> Result<Response> {
        let data =
            serde_urlencoded::to_string(form).map_err(|_| "Formulario Subsonic incorrecto.")?;
        let mut fields = self.headers.clone();
        if let Some(value) = range {
            append(&mut fields, "Range", value)?;
        }
        let session = self.session.clone();
        let (send, receive) = oneshot::channel();
        let slot = SLOTS.acquire().await.map_err(|_| FAILURE)?;
        tokio::task::spawn_blocking(move || {
            let _slot = slot;
            if send.is_closed() {
                return;
            }
            match start(&session, &url, &fields, data.as_bytes()) {
                Err(message) => {
                    let _ = send.send(Err(message));
                }
                Ok((transfer, response)) => {
                    // Bound buffered audio and stop when the player seeks or skips.
                    let (tx, mut rx) = mpsc::channel(4);
                    let stream = futures_util::stream::poll_fn(move |cx| rx.poll_recv(cx));
                    let response = response.map(|_| Body::wrap_stream(stream));
                    if send.send(Ok(response.into())).is_ok() {
                        transfer.read(tx);
                    }
                }
            }
        });
        tokio::time::timeout(Duration::from_secs(45), receive)
            .await
            .map_err(|_| TIMEOUT)?
            .map_err(|_| FAILURE)?
    }
}

fn append(fields: &mut String, name: &str, value: &HeaderValue) -> Result<()> {
    // HeaderName and HeaderValue reject embedded newlines. Only forward
    // visible ASCII here, avoiding reinterpretation of arbitrary binary data.
    let value = value
        .to_str()
        .map_err(|_| "Usa caracteres ASCII en las cabeceras de Windows.")?;
    fields.push_str(name);
    fields.push_str(": ");
    fields.push_str(value);
    fields.push_str("\r\n");
    Ok(())
}

// Fields drop in declaration order, so the request closes before the connection.
struct Transfer {
    request: Handle,
    _connection: Handle,
}

fn start(
    session: &Session,
    url: &Url,
    headers: &str,
    data: &[u8],
) -> Result<(Transfer, http::Response<()>)> {
    let host = wide(url.host_str().ok_or(FAILURE)?.trim_matches(['[', ']']));
    let port = url.port_or_known_default().ok_or(FAILURE)?;
    let path = wide(url.path());
    let secure = if url.scheme() == "https" {
        WINHTTP_FLAG_SECURE
    } else {
        0
    };
    let headers = wide(headers);
    let size = u32::try_from(data.len()).map_err(|_| FAILURE)?;
    let count = u32::try_from(headers.len() - 1).map_err(|_| FAILURE)?;
    let mut status = 0u32;
    let mut bytes = 4;
    // SAFETY: synchronous calls with live, NUL-terminated UTF-16 strings.
    // The exact-length POST body remains alive through ReceiveResponse.
    let transfer = unsafe {
        let connection = Handle::new(WinHttpConnect(session.handle.0, host.as_ptr(), port, 0))?;
        let request = Handle::new(WinHttpOpenRequest(
            connection.0,
            windows_sys::w!("POST"),
            path.as_ptr(),
            null(),
            null(),
            null(),
            secure | WINHTTP_FLAG_ESCAPE_DISABLE,
        ))?;
        request.option(
            WINHTTP_OPTION_DISABLE_FEATURE,
            WINHTTP_DISABLE_REDIRECTS | WINHTTP_DISABLE_COOKIES,
        )?;
        // Allow Windows integrated sign-in only at the proxy, never at an origin.
        request.option(
            WINHTTP_OPTION_AUTOLOGON_POLICY,
            WINHTTP_AUTOLOGON_SECURITY_LEVEL_PROXY_ONLY,
        )?;
        ok(WinHttpSendRequest(
            request.0,
            headers.as_ptr(),
            count,
            data.as_ptr().cast(),
            size,
            size,
            0,
        ))?;
        ok(WinHttpReceiveResponse(request.0, null_mut()))?;
        ok(WinHttpQueryHeaders(
            request.0,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            null(),
            (&raw mut status).cast(),
            &mut bytes,
            null_mut(),
        ))?;
        Transfer {
            request,
            _connection: connection,
        }
    };
    let status = u16::try_from(status).map_err(|_| FAILURE)?;
    let mut response = http::Response::builder().status(status);
    for (key, query) in [
        (CONTENT_TYPE, WINHTTP_QUERY_CONTENT_TYPE),
        (CONTENT_LENGTH, WINHTTP_QUERY_CONTENT_LENGTH),
        (CONTENT_RANGE, WINHTTP_QUERY_CONTENT_RANGE),
        (ACCEPT_RANGES, WINHTTP_QUERY_ACCEPT_RANGES),
    ] {
        if let Some(value) = transfer.header(query) {
            response = response.header(key, value);
        }
    }
    Ok((transfer, response.body(()).map_err(|_| FAILURE)?))
}

impl Transfer {
    fn header(&self, query: u32) -> Option<HeaderValue> {
        let mut buffer = [0u16; 1024];
        let mut size = size_of_val(&buffer) as u32;
        // SAFETY: WinHTTP accepts a byte count and returns bytes excluding NUL.
        let found = unsafe {
            WinHttpQueryHeaders(
                self.request.0,
                query,
                null(),
                buffer.as_mut_ptr().cast(),
                &mut size,
                null_mut(),
            )
        };
        if found == 0 {
            return None;
        }
        let text = String::from_utf16(buffer.get(..size as usize / 2)?).ok()?;
        HeaderValue::from_str(&text).ok()
    }

    fn read(&self, tx: mpsc::Sender<io::Result<Vec<u8>>>) {
        while !tx.is_closed() {
            let mut block = vec![0; 32 * 1024];
            let mut count = 0;
            // SAFETY: the block is writable for its stated length until return.
            if unsafe {
                WinHttpReadData(
                    self.request.0,
                    block.as_mut_ptr().cast(),
                    block.len() as u32,
                    &mut count,
                )
            } == 0
            {
                let _ = tx.blocking_send(Err(io::Error::other(problem())));
                break;
            }
            if count == 0 {
                break;
            }
            block.truncate(count as usize);
            if tx.blocking_send(Ok(block)).is_err() {
                break;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        Router,
        http::{StatusCode, Uri},
        routing::post,
    };
    use tokio::net::TcpListener;

    async fn local(app: Router) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap().to_string();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        address
    }

    #[tokio::test]
    async fn old_connection_uses_windows_and_probe_omits_login() {
        let address = local(Router::new().route("/rest/ping.view", post(|body: String| async move {
            assert_eq!(body, "c=SurkoDesktop&v=1.16.1&f=json");
            axum::Json(serde_json::json!({"subsonic-response":{"status":"failed","error":{"code":10}}}))
        }))).await;
        let probe = serde_json::from_value(serde_json::json!({
            "url":format!("http://{address}"), "headers":[], "ipv4":true
        }))
        .unwrap();
        let result = serde_json::to_value(crate::subsonic::probe(probe).await.unwrap()).unwrap();
        assert_eq!(result["windows_proxy"], true);
        assert_eq!(result["ipv4"], false);
    }

    #[tokio::test]
    async fn proxy_preserves_ranges_without_redirects_or_cookies() {
        let proxy = local(
            Router::new()
                .route(
                    "/rest/ping.view",
                    post(|| async {
                        (
                            StatusCode::FOUND,
                            [
                                (LOCATION, "/rest/stream.view"),
                                (SET_COOKIE, "session=test"),
                            ],
                        )
                    }),
                )
                .route(
                    "/rest/stream.view",
                    post(|uri: Uri, headers: HeaderMap, body: String| async move {
                        assert_eq!(uri.host(), Some("music.invalid"));
                        assert_eq!(headers["x-test"], "fixture");
                        assert!(!headers.contains_key(COOKIE));
                        assert_eq!(headers[RANGE], "bytes=3-6");
                        assert_eq!(body, "id=a%26b");
                        (
                            StatusCode::PARTIAL_CONTENT,
                            [
                                (CONTENT_TYPE, "audio/flac"),
                                (CONTENT_RANGE, "bytes 3-6/8"),
                                (ACCEPT_RANGES, "bytes"),
                            ],
                            "data",
                        )
                    }),
                ),
        )
        .await;
        let mut fields = HeaderMap::new();
        fields.insert("x-test", HeaderValue::from_static("fixture"));
        let client = Client::open(fields, WINHTTP_ACCESS_TYPE_NAMED_PROXY, Some(&proxy)).unwrap();
        let url = Url::parse("http://music.invalid/rest/ping.view").unwrap();
        let form = [("id", "a&b")];
        let first = client.post(url.clone(), &form, None).await.unwrap();
        assert_eq!(first.status(), StatusCode::FOUND);
        drop(first);
        let second = client
            .post(
                url.join("stream.view").unwrap(),
                &form,
                Some(&HeaderValue::from_static("bytes=3-6")),
            )
            .await
            .unwrap();
        assert_eq!(second.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(second.headers()[CONTENT_RANGE], "bytes 3-6/8");
        assert_eq!(second.headers()[ACCEPT_RANGES], "bytes");
        assert_eq!(second.headers()[CONTENT_LENGTH], "4");
        assert_eq!(second.headers()[CONTENT_TYPE], "audio/flac");
        assert_eq!(second.bytes().await.unwrap().as_ref(), b"data");
    }
}
