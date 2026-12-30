use md5::{Digest, Md5};
use reqwest::{
    Client, Response, Url,
    header::{HeaderMap, HeaderName, HeaderValue, RANGE},
    redirect::Policy,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    net::Ipv4Addr,
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};
use uuid::Uuid;

pub type Result<T> = std::result::Result<T, &'static str>;

#[derive(Clone, Serialize, Deserialize)]
pub struct Config {
    pub url: String,
    user: String,
    secret: String,
    #[serde(default)]
    lyrics_online: bool,
    key: bool,
    headers: Vec<(String, String)>,
    #[serde(default)]
    ipv4: bool,
    #[serde(default = "use_system")]
    windows_proxy: bool,
}

pub struct Server {
    pub name: String,
    pub extended: bool,
    pub remembered: bool,
    online: AtomicBool,
    route: Route,
    config: Config,
}

// Migrate saved 1.0.0/1.0.1 connections, even if the previous IPv4 retry was on.
fn use_system() -> bool {
    cfg!(windows)
}

enum Transport {
    Compatible(Client),
    #[cfg(windows)]
    System(crate::windows_http::Client),
}

struct Route {
    base: Url,
    transport: Transport,
    ipv4: bool,
}

// This command cannot load, replace or persist a device credential.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Probe {
    url: String,
    headers: Vec<(String, String)>,
    #[serde(default)]
    ipv4: bool,
    #[serde(default = "use_system")]
    windows_proxy: bool,
}

#[derive(Serialize)]
pub struct Reachable {
    elapsed_ms: u128,
    windows_proxy: bool,
    ipv4: bool,
}

fn endpoint(input: &str) -> Result<Url> {
    let mut url =
        Url::parse(input.trim()).map_err(|_| "Utiliza una URL completa con https:// o http://.")?;
    if !matches!(url.scheme(), "https" | "http")
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(
            "Indica la URL del servidor sin usuario, contraseña, parámetros ni fragmentos.",
        );
    }
    if url.scheme() == "http" {
        let local = match url.host() {
            Some(url::Host::Ipv4(ip)) => ip.is_private() || ip.is_loopback(),
            Some(url::Host::Ipv6(ip)) => ip.is_loopback() || ip.is_unique_local(),
            Some(url::Host::Domain(h)) => {
                h == "localhost" || h.ends_with(".local") || h.ends_with(".lan") || !h.contains('.')
            }
            _ => false,
        };
        if !local {
            return Err("Usa HTTPS para un servidor fuera de la red local.");
        }
    }
    let root = url.path().trim_end_matches('/').trim_end_matches("/rest");
    url.set_path(&format!("{root}/rest/"));
    Ok(url)
}

fn custom_headers(headers: &[(String, String)], https: bool) -> Result<HeaderMap> {
    if headers.len() > 12 {
        return Err("Se admiten hasta 12 cabeceras.");
    }
    let mut map = HeaderMap::new();
    for (name, value) in headers {
        let name = HeaderName::from_bytes(name.trim().as_bytes())
            .map_err(|_| "Nombre de cabecera no válido.")?;
        let key = name.as_str();
        if key.starts_with("sec-")
            || key.starts_with("proxy-")
            || key.starts_with("x-forwarded-")
            || matches!(
                key,
                "cookie"
                    | "content-length"
                    | "connection"
                    | "host"
                    | "upgrade"
                    | "transfer-encoding"
                    | "content-type"
                    | "origin"
                    | "referer"
                    | "range"
                    | "te"
                    | "trailer"
                    | "forwarded"
                    | "accept-encoding"
                    | "expect"
                    | "x-real-ip"
            )
        {
            return Err("Esa cabecera está reservada para el transporte.");
        }
        if !https && (key.starts_with("cf-access-") || key == "authorization") {
            return Err("Las credenciales de Cloudflare Access y Authorization requieren HTTPS.");
        }
        let mut header = HeaderValue::from_str(value.trim())
            .map_err(|_| "El valor de una cabecera no es válido.")?;
        header.set_sensitive(true);
        if value.trim().is_empty() || map.insert(name, header).is_some() {
            return Err("Completa las cabeceras y elimina nombres repetidos.");
        }
    }
    if map.contains_key("cf-access-client-id") != map.contains_key("cf-access-client-secret") {
        return Err("Completa los dos campos del token de servicio de Cloudflare Access.");
    }
    Ok(map)
}

fn client(headers: HeaderMap, ipv4: bool) -> Result<Client> {
    let mut builder = Client::builder()
        .user_agent(concat!("SurkoDesktop/", env!("CARGO_PKG_VERSION")))
        .redirect(Policy::none())
        .default_headers(headers)
        .connect_timeout(Duration::from_secs(if ipv4 { 20 } else { 10 }))
        .read_timeout(Duration::from_secs(30));
    if ipv4 {
        builder = builder.local_address(std::net::IpAddr::V4(Ipv4Addr::UNSPECIFIED));
    }
    builder
        .build()
        .map_err(|_| "No se pudo iniciar la conexión segura.")
}

// Use fixed messages only. Transport errors can contain private server URLs.
fn network_problem(e: reqwest::Error) -> &'static str {
    if e.is_timeout() {
        return if e.is_connect() {
            "RED-01 · Se agotó el tiempo al abrir la conexión. Comprueba el dominio, el puerto HTTPS y la red del PC."
        } else {
            "RED-02 · No llegó respuesta a tiempo. Revisa la conexión del túnel con Surko en el NAS."
        };
    }
    let mut source = std::error::Error::source(&e);
    while let Some(cause) = source {
        if let Some(io) = cause.downcast_ref::<std::io::Error>() {
            if io.kind() == std::io::ErrorKind::ConnectionRefused {
                return "RED-03 · Conexión rechazada. Comprueba que el servicio esté activo y el puerto sea correcto.";
            }
            if cfg!(windows) && matches!(io.raw_os_error(), Some(11001 | 11002 | 11004)) {
                return "DNS-01 · Windows no pudo resolver el dominio. Comprueba el nombre del servidor y el DNS.";
            }
        }
        source = cause.source();
    }
    if e.is_connect() {
        "RED-04 · No se pudo abrir la conexión. Comprueba el DNS, el proxy de Windows y el certificado TLS."
    } else {
        "RED-05 · Se interrumpió la comunicación con el servidor."
    }
}

fn check(response: Response) -> Result<Response> {
    match response.status().as_u16() {
        200 | 206 => Ok(response),
        300..=399 => Err(
            "HTTP 3xx · El servidor bloqueó o redirigió la conexión. Usa la URL HTTPS final y verifica la política Service Auth de Cloudflare Access.",
        ),
        401 => Err("HTTP 401 · El servidor requiere autorización. Revisa las cabeceras de acceso."),
        403 => Err(
            "HTTP 403 · Acceso denegado. Si usas Cloudflare Access, revisa el token de servicio y la política Service Auth de esta aplicación.",
        ),
        404 => {
            Err("HTTP 404 · No se encontró Subsonic. Comprueba la URL base y la ruta del proxy.")
        }
        407 => Err(
            "HTTP 407 · El proxy pide autenticación. Consulta con TI el acceso de aplicaciones de Windows a este servidor.",
        ),
        429 => Err("HTTP 429 · Demasiadas solicitudes. Espera un momento antes de reintentar."),
        502 | 503 | 504 | 520..=526 | 530 => Err(
            "ORIGEN-01 · El intermediario no pudo responder correctamente. Revisa el túnel, la dirección interna y el estado de Surko en el NAS.",
        ),
        _ => Err("HTTP · Respuesta inesperada del servidor Subsonic."),
    }
}

const BASE_FORM: [(&str, &str); 3] = [("c", "SurkoDesktop"), ("v", "1.16.1"), ("f", "json")];

impl Route {
    // Retry only a connection-stage timeout on a host name. Preserve the host,
    // TLS verification, proxy configuration and headers on both paths. Never
    // replay HTTP rejections, device operations, media requests or scrobbles.
    async fn open(
        url: &str,
        headers: &[(String, String)],
        form: &impl Serialize,
        mut ipv4: bool,
        windows_proxy: bool,
    ) -> Result<(Self, Value)> {
        let base = endpoint(url)?;
        let headers = custom_headers(headers, base.scheme() == "https")?;
        let ping = base
            .join("ping.view")
            .map_err(|_| "Dirección incorrecta.")?;
        #[cfg(windows)]
        if windows_proxy {
            let http = crate::windows_http::Client::new(headers)?;
            let response = http.post(ping, form, None).await?;
            let body = tokio::time::timeout(Duration::from_secs(45), decode(check(response)?))
                .await
                .map_err(|_| "RED-02 · Subsonic tardó demasiado en responder.")??;
            return Ok((
                Self {
                    base,
                    transport: Transport::System(http),
                    ipv4: false,
                },
                body,
            ));
        }
        #[cfg(not(windows))]
        let _ = windows_proxy; // The Linux test harness only has the portable client.
        if ipv4 && matches!(base.host(), Some(url::Host::Ipv6(_))) {
            return Err("Elige la conexión automática para una dirección IPv6.");
        }
        let mut http = client(headers.clone(), ipv4)?;
        let send = |http: &Client| {
            http.post(ping.clone())
                .form(form)
                .timeout(Duration::from_secs(45))
                .send()
        };
        let response = match send(&http).await {
            Err(e) if !ipv4 && e.is_connect() && e.is_timeout() && base.domain().is_some() => {
                http = client(headers, true)?;
                ipv4 = true;
                send(&http).await
            }
            result => result,
        }
        .map_err(network_problem)?;
        let route = Self {
            base,
            transport: Transport::Compatible(http),
            ipv4,
        };
        Ok((route, decode(check(response)?).await?))
    }
}

async fn decode(mut response: Response) -> Result<Value> {
    if response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|h| h.to_str().ok())
        .is_some_and(|v| v.to_ascii_lowercase().starts_with("text/html"))
    {
        return Err(
            "HTML-01 · Llegó una página web en lugar de Subsonic. Revisa la URL y el acceso para tokens de servicio.",
        );
    }
    let mut bytes = Vec::new();
    while let Some(part) = response.chunk().await.map_err(network_problem)? {
        if bytes.len() + part.len() > 16 * 1024 * 1024 {
            return Err("La respuesta supera el límite de 16 MiB.");
        }
        bytes.extend_from_slice(&part);
    }
    let mut data: Value = serde_json::from_slice(&bytes).map_err(
        |_| "JSON-01 · Se esperaba JSON de Subsonic. Revisa la dirección y Cloudflare Access.",
    )?;
    data.get_mut("subsonic-response")
        .filter(|body| body.is_object())
        .map(Value::take)
        .ok_or("JSON-02 · La respuesta no es de Subsonic. Revisa la dirección base.")
}

fn success(body: Value) -> Result<Value> {
    if body["status"] == "ok" {
        return Ok(body);
    }
    Err(match body["error"]["code"].as_u64() {
        Some(40..=44) => {
            "SUB-01 · Subsonic rechazó las credenciales. Usa el usuario y la contraseña del dispositivo o su clave API."
        }
        Some(50) => "SUB-02 · Este dispositivo no tiene permiso para continuar.",
        Some(70) => "No se encontró este elemento en el servidor.",
        _ => "El servidor no admite la operación o devolvió un error Subsonic.",
    })
}

pub async fn probe(input: Probe) -> Result<Reachable> {
    let start = Instant::now();
    let (route, body) = Route::open(
        &input.url,
        &input.headers,
        &BASE_FORM,
        input.ipv4,
        input.windows_proxy,
    )
    .await?;
    // Surko answers with code 10 when a device was intentionally omitted.
    if body["status"] != "failed" || !matches!(body["error"]["code"].as_u64(), Some(10 | 40..=44)) {
        success(body)?;
    }
    Ok(Reachable {
        elapsed_ms: start.elapsed().as_millis(),
        ipv4: route.ipv4,
        windows_proxy: cfg!(windows) && input.windows_proxy,
    })
}

impl Config {
    fn form(&self) -> Vec<(&'static str, String)> {
        let mut form = BASE_FORM.map(|(k, v)| (k, v.to_owned())).to_vec();
        if self.key {
            form.push(("apiKey", self.secret.trim().to_owned()));
        } else {
            let salt = Uuid::new_v4().simple().to_string();
            let token = format!(
                "{:x}",
                Md5::new()
                    .chain_update(&self.secret)
                    .chain_update(&salt)
                    .finalize()
            );
            form.extend([
                ("u", self.user.trim().to_owned()),
                ("t", token),
                ("s", salt),
            ]);
        }
        form
    }
}

impl Server {
    pub async fn connect(config: Config, remembered: bool) -> Result<Self> {
        if config.secret.trim().is_empty() || (!config.key && config.user.trim().is_empty()) {
            return Err("Completa las credenciales del dispositivo.");
        }
        let (route, body) = Route::open(
            &config.url,
            &config.headers,
            &config.form(),
            config.ipv4,
            config.windows_proxy,
        )
        .await?;
        let body = success(body)?;
        let extended = body["type"] == "surko" && body["surkoDesktop"] == 1;
        Ok(Self {
            extended,
            remembered,
            online: AtomicBool::new(extended && config.lyrics_online),
            name: route.base.host_str().unwrap_or_default().to_owned(),
            route,
            config,
        })
    }
    pub fn online(&self) -> bool {
        self.online.load(Ordering::Relaxed)
    }
    pub fn set_online(&self, enabled: bool) -> Result<()> {
        if self.remembered {
            crate::vault::save(&Config {
                lyrics_online: enabled,
                ..self.config.clone()
            })?;
        }
        self.online.store(enabled, Ordering::Relaxed);
        Ok(())
    }
    pub fn save(&self) -> Result<()> {
        crate::vault::save(&self.config)
    }
    pub async fn request(
        &self,
        method: &str,
        params: &[(&str, &str)],
        range: Option<&HeaderValue>,
    ) -> Result<Response> {
        let mut form: Vec<(&str, String)> = self.config.form();
        form.extend(params.iter().map(|(k, v)| (*k, (*v).to_owned())));
        let url = self
            .route
            .base
            .join(&format!("{method}.view"))
            .map_err(|_| "Dirección incorrecta.")?;
        let response = match &self.route.transport {
            #[cfg(windows)]
            Transport::System(http) => http.post(url, &form, range).await?,
            Transport::Compatible(client) => {
                let mut request = client.post(url).form(&form);
                if let Some(range) = range {
                    request = request.header(RANGE, range);
                }
                request.send().await.map_err(network_problem)?
            }
        };
        check(response)
    }

    pub async fn json(&self, method: &str, params: &[(&str, &str)]) -> Result<Value> {
        success(decode(self.request(method, params, None).await?).await?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn previous_credentials_and_probe() {
        let saved = serde_json::json!({"url":"https://music.example","headers":[],"user":"example","key":false,"secret":"test-only"});
        let config: Config = serde_json::from_value(saved.clone()).unwrap();
        assert!(!config.ipv4);
        assert_eq!(config.windows_proxy, cfg!(windows));
        let mut old = saved.clone();
        old["ipv4"] = true.into();
        let migrated: Config = serde_json::from_value(old.clone()).unwrap();
        assert_eq!(migrated.windows_proxy, cfg!(windows));
        old["windows_proxy"] = false.into();
        let forced: Config = serde_json::from_value(old).unwrap();
        assert!(!forced.windows_proxy && forced.ipv4);
        assert!(serde_json::from_value::<Probe>(saved).is_err());
        assert!(success(serde_json::json!({"status":"failed","error":{"code":10}})).is_err());
    }

    #[test]
    fn roots() {
        assert_eq!(
            endpoint("https://music.example/prefix/rest/")
                .unwrap()
                .as_str(),
            "https://music.example/prefix/rest/"
        );
        assert!(endpoint("http://192.168.1.11:4690").is_ok());
        for bad in [
            "file:///music",
            "http://public.example",
            "https://secret@example.org",
            "https://music.example/?apiKey=secret",
        ] {
            assert!(endpoint(bad).is_err());
        }
    }
    #[test]
    fn headers() {
        let mut config = Config {
            url: String::new(),
            user: String::new(),
            secret: String::new(),
            lyrics_online: false,
            key: true,
            ipv4: false,
            windows_proxy: true,
            headers: vec![("CF-Access-Client-Id".into(), "device".into())],
        };
        assert!(custom_headers(&config.headers, true).is_err());
        config
            .headers
            .push(("CF-Access-Client-Secret".into(), "secret".into()));
        assert!(custom_headers(&config.headers, false).is_err());
        assert!(
            custom_headers(&config.headers, true).unwrap()["cf-access-client-secret"]
                .is_sensitive()
        );
        for (name, value) in [
            ("host", "elsewhere"),
            ("CF-Access-Client-ID", "duplicate"),
            ("X-Test", "v\r\nHost: invalid"),
        ] {
            config.headers.push((name.into(), value.into()));
            assert!(custom_headers(&config.headers, true).is_err());
            config.headers.pop();
        }
    }
}
