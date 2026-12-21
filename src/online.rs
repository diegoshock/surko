// The browser may request a provider for an indexed song. Destinations and
// search fields are controlled by Surko. Neither paths nor audio are uploaded.
use crate::{App, HttpResult, blocking, library::normalize};
use axum::{
    extract::{Path, State},
    http::StatusCode,
};
use reqwest::{Client, redirect::Policy};
use serde::Deserialize;
use serde_json::Value;
use std::{
    collections::VecDeque,
    fmt::Write,
    sync::Mutex,
    time::{Duration, Instant},
};
use tokio::sync::Semaphore;

#[derive(Debug, PartialEq, Eq)]
pub struct Recording {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub seconds: u64,
}

#[derive(Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    LyricsPlus,
    Lrclib,
}

struct Cached {
    provider: Provider,
    song: Recording,
    text: String,
    expires: Instant,
}

pub struct Resolver {
    client: Client,
    limit: Semaphore,
    cache: Mutex<VecDeque<Cached>>,
}

impl Resolver {
    pub fn new() -> anyhow::Result<Self> {
        let client = Client::builder()
            .user_agent(concat!(
                "Surko/",
                env!("CARGO_PKG_VERSION"),
                " (https://github.com/diegoshock/surko)"
            ))
            .https_only(true)
            .redirect(Policy::none())
            .connect_timeout(Duration::from_secs(3))
            .timeout(Duration::from_secs(7))
            .build()?;
        Ok(Self {
            client,
            limit: Semaphore::new(4),
            cache: Mutex::default(),
        })
    }

    async fn resolve(&self, song: Recording, provider: Provider) -> HttpResult<String> {
        if song.artist == "Artista desconocido"
            || song.artist.len() > 400
            || song.title.len() > 400
            || song.seconds == 0
        {
            return Ok(String::new());
        }
        {
            let mut cache = self.cache.lock().unwrap();
            cache.retain(|entry| entry.expires > Instant::now());
            if let Some(hit) = cache
                .iter()
                .find(|entry| entry.provider == provider && entry.song == song)
            {
                return Ok(hit.text.clone());
            }
        }
        let _permit = self
            .limit
            .try_acquire()
            .map_err(|_| StatusCode::TOO_MANY_REQUESTS)?;
        let request = match provider {
            Provider::LyricsPlus => self
                .client
                .get("https://lyricsplus.binimum.org/v2/lyrics/get")
                .query(&[
                    ("title", &song.title),
                    ("artist", &song.artist),
                    ("duration", &song.seconds.to_string()),
                ]),
            Provider::Lrclib => self
                .client
                .get("https://lrclib.net/api/search")
                .query(&[("track_name", &song.title), ("artist_name", &song.artist)]),
        };
        let mut response = request.send().await.map_err(|_| StatusCode::BAD_GATEWAY)?;
        if response.status() == StatusCode::NOT_FOUND {
            return Ok(String::new());
        }
        if !response.status().is_success() {
            return Err(StatusCode::BAD_GATEWAY);
        }
        let mut body = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| StatusCode::BAD_GATEWAY)?
        {
            if body.len() + chunk.len() > 2 * 1024 * 1024 {
                return Err(StatusCode::BAD_GATEWAY);
            }
            body.extend_from_slice(&chunk);
        }
        let data: Value = serde_json::from_slice(&body).map_err(|_| StatusCode::BAD_GATEWAY)?;
        let text = match provider {
            Provider::LyricsPlus => lyrics_plus(&song, &data),
            Provider::Lrclib => lrclib(&song, &data),
        }
        .unwrap_or_default();
        if text.len() > 256 * 1024 {
            return Err(StatusCode::BAD_GATEWAY);
        }
        // Keep only successful lookups, in memory, and bound the total size.
        if !text.is_empty() {
            let mut cache = self.cache.lock().unwrap();
            if cache.len() >= 64 {
                cache.pop_front();
            }
            cache.push_back(Cached {
                provider,
                song,
                text: text.clone(),
                expires: Instant::now() + Duration::from_secs(3600),
            });
        }
        Ok(text)
    }
}

pub async fn lookup(
    State(app): State<App>,
    Path((id, provider)): Path<(i64, Provider)>,
) -> HttpResult<String> {
    let song = blocking(move || app.library.recording(id)).await?;
    app.resolver.resolve(song, provider).await
}

fn key(text: &str) -> String {
    normalize(text)
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect()
}
fn matches(song: &Recording, title: &Value, artist: &Value) -> bool {
    let name = key(title.as_str().unwrap_or_default());
    let credit = key(artist.as_str().unwrap_or_default());
    !name.is_empty()
        && name == key(&song.title)
        && !credit.is_empty()
        && (credit == key(&song.artist) || song.artist.split(';').any(|s| key(s) == credit))
}

fn lrclib(song: &Recording, response: &Value) -> Option<String> {
    response
        .as_array()?
        .iter()
        .filter_map(|row| {
            if !matches(song, &row["trackName"], &row["artistName"]) {
                return None;
            }
            let diff = (row["duration"].as_f64()? - song.seconds as f64).abs();
            let lrc = row["syncedLyrics"].as_str()?.trim();
            if diff > 4.0 || lrc.is_empty() {
                return None;
            }
            let other_album =
                key(row["albumName"].as_str().unwrap_or_default()) != key(&song.album);
            Some(((other_album, (diff * 1000.) as u64), lrc))
        })
        .min_by_key(|entry| entry.0)
        .map(|(_, lrc)| lrc.to_owned())
}

fn stamp(ms: u64) -> String {
    format!("{:02}:{:02}.{:03}", ms / 60000, (ms / 1000) % 60, ms % 1000)
}

// Convert the provider's millisecond word/syllable runs to enhanced LRC.
// Preserve its spaces so split syllables are joined exactly as supplied.
fn lyrics_plus(song: &Recording, response: &Value) -> Option<String> {
    let meta = &response["metadata"];
    if !matches(song, &meta["title"], &meta["artist"]) || response["type"] == "None" {
        return None;
    }
    let end = song.seconds * 1000 + 3000;
    let mut lrc = String::new();
    for line in response["lyrics"].as_array()? {
        let Some(time) = line["time"].as_u64() else {
            continue;
        };
        if time > end {
            return None;
        }
        let mut parts = String::new();
        let mut first = time;
        if let Some(words) = line["syllabus"].as_array() {
            for word in words {
                let (Some(start), Some(text)) = (word["time"].as_u64(), word["text"].as_str())
                else {
                    continue;
                };
                if start > end || text.is_empty() {
                    continue;
                }
                first = first.min(start);
                write!(parts, "<{}>{}", stamp(start), text).ok()?;
            }
        }
        let text = if parts.is_empty() {
            line["text"].as_str().unwrap_or_default()
        } else {
            &parts
        };
        if !text.trim().is_empty() {
            writeln!(lrc, "[{}]{}", stamp(first), text.replace(['\r', '\n'], " ")).ok()?;
        }
    }
    if lrc.is_empty() {
        return None;
    }
    Some(lrc)
}
