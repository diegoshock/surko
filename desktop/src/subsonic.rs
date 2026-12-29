use md5::{Digest, Md5};
use reqwest::{
    Client, Response, Url,
    header::{HeaderMap, HeaderName, HeaderValue, RANGE},
    redirect::Policy,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::Duration;
use uuid::Uuid;

pub type Result<T> = std::result::Result<T, &'static str>;

#[derive(Serialize, Deserialize)]
pub struct Config {
    pub url: String,
    user: String,
    secret: String,
    key: bool,
    headers: Vec<(String, String)>,
}

pub struct Server {
    pub name: String,
    base: Url,
    client: Client,
    config: Config,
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

fn custom_headers(config: &Config, https: bool) -> Result<HeaderMap> {
    if config.headers.len() > 12 {
        return Err("Se admiten hasta 12 cabeceras.");
    }
    let mut map = HeaderMap::new();
    for (name, value) in &config.headers {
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

impl Server {
    pub fn new(config: Config) -> Result<Self> {
        let base = endpoint(&config.url)?;
        if config.secret.is_empty() || (!config.key && config.user.trim().is_empty()) {
            return Err("Completa las credenciales del dispositivo.");
        }
        let headers = custom_headers(&config, base.scheme() == "https")?;
        let client = Client::builder()
            .redirect(Policy::none())
            .default_headers(headers)
            .connect_timeout(Duration::from_secs(10))
            .read_timeout(Duration::from_secs(30))
            .build()
            .map_err(|_| "No se pudo iniciar la conexión segura.")?;
        Ok(Self {
            name: base.host_str().unwrap_or_default().to_owned(),
            base,
            client,
            config,
        })
    }
    pub fn save(&self) -> Result<()> {
        crate::vault::save(&self.config)
    }

    // Only fixed method names are supplied by the local router. Authentication
    // is in the form body, never in media URLs, browser history or error text.
    pub async fn request(
        &self,
        method: &str,
        params: &[(&str, &str)],
        range: Option<&HeaderValue>,
    ) -> Result<Response> {
        let mut form = vec![("c", "SurkoDesktop"), ("v", "1.16.1"), ("f", "json")];
        let (salt, token);
        if self.config.key {
            form.push(("apiKey", self.config.secret.trim()));
        } else {
            salt = Uuid::new_v4().simple().to_string();
            token = format!(
                "{:x}",
                Md5::new()
                    .chain_update(&self.config.secret)
                    .chain_update(&salt)
                    .finalize()
            );
            form.extend([
                ("u", self.config.user.trim()),
                ("t", token.as_str()),
                ("s", salt.as_str()),
            ]);
        }
        form.extend_from_slice(params);
        let url = self
            .base
            .join(&format!("{method}.view"))
            .map_err(|_| "Dirección incorrecta.")?;
        let mut request = self.client.post(url).form(&form);
        if let Some(range) = range {
            request = request.header(RANGE, range);
        }
        let response = request.send().await.map_err(|e| {
            if e.is_timeout() {
                "El servidor tardó demasiado en responder."
            } else {
                "No se pudo conectar. Revisa la dirección, la red y el certificado TLS."
            }
        })?;
        match response.status().as_u16() {
            200 | 206 => Ok(response),
            300..=399 | 401 | 403 => Err(
                "El servidor bloqueó o redirigió la conexión. Revisa la URL y la autorización de Access.",
            ),
            404 => Err("No se encontró el recurso Subsonic. Revisa la ruta del servidor."),
            _ => Err("Error al consultar el servidor Subsonic."),
        }
    }

    pub async fn json(&self, method: &str, params: &[(&str, &str)]) -> Result<Value> {
        let mut response = self.request(method, params, None).await?;
        let mut bytes = Vec::new();
        while let Some(part) = response
            .chunk()
            .await
            .map_err(|_| "Se interrumpió la conexión.")?
        {
            if bytes.len() + part.len() > 16 * 1024 * 1024 {
                return Err("La respuesta supera el límite de 16 MiB.");
            }
            bytes.extend_from_slice(&part);
        }
        let mut data: Value = serde_json::from_slice(&bytes).map_err(
            |_| "Se esperaba JSON de Subsonic. Revisa la dirección y Cloudflare Access.",
        )?;
        let body = data["subsonic-response"].take();
        if body["status"] == "ok" {
            return Ok(body);
        }
        Err(match body["error"]["code"].as_u64() {
            Some(40..=44) => {
                "Credenciales inválidas. Usa las de Perfil → Dispositivos, no la contraseña web."
            }
            Some(50) => "Este dispositivo no tiene permiso para continuar.",
            Some(70) => "No se encontró este elemento en el servidor.",
            _ => "El servidor no admite la operación o devolvió un error Subsonic.",
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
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
            key: true,
            headers: vec![("CF-Access-Client-Id".into(), "device".into())],
        };
        assert!(custom_headers(&config, true).is_err());
        config
            .headers
            .push(("CF-Access-Client-Secret".into(), "secret".into()));
        assert!(custom_headers(&config, false).is_err());
        assert!(custom_headers(&config, true).unwrap()["cf-access-client-secret"].is_sensitive());
        for (name, value) in [
            ("host", "elsewhere"),
            ("CF-Access-Client-ID", "duplicate"),
            ("X-Test", "v\r\nHost: invalid"),
        ] {
            config.headers.push((name.into(), value.into()));
            assert!(custom_headers(&config, true).is_err());
            config.headers.pop();
        }
    }
}
