// Web renditions only. Clients and the full-size player still get the source bytes.
use crate::{
    App, HttpResult, blocking,
    library::{ArtworkFile, ArtworkKind},
};
use anyhow::{Result, ensure};
use axum::{
    body::Bytes,
    extract::{Path, Query, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, codecs::jpeg::JpegEncoder};
use serde::{Deserialize, Serialize};
use std::{collections::VecDeque, io::Cursor, os::unix::fs::MetadataExt, sync::Mutex};
use tokio::sync::Semaphore;

const MAX_BYTES: usize = 24 * 1024 * 1024;
const MAX_ITEMS: usize = 1536;
// Serialize thumbnail jobs before spawning blocking work, including requests for
// the same album. Audio, original covers and the metrics endpoint never wait here.
static SLOT: Semaphore = Semaphore::const_new(1);

#[derive(Default, Deserialize)]
pub struct Options {
    size: Option<u16>,
    #[serde(default)]
    fallback: bool,
}

pub async fn cover(
    State(app): State<App>,
    Path(id): Path<i64>,
    Query(opts): Query<Options>,
) -> HttpResult<Response> {
    serve(app, id, ArtworkKind::Cover, opts.size).await
}

pub async fn portrait(
    State(app): State<App>,
    Path(id): Path<i64>,
    Query(opts): Query<Options>,
) -> HttpResult<Response> {
    serve(
        app,
        id,
        ArtworkKind::Portrait {
            fallback: opts.fallback,
        },
        opts.size,
    )
    .await
}

async fn serve(app: App, id: i64, kind: ArtworkKind, size: Option<u16>) -> HttpResult<Response> {
    let permit = match size {
        None => None,
        Some(96 | 384) => Some(
            SLOT.acquire()
                .await
                .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?,
        ),
        _ => return Err(StatusCode::BAD_REQUEST),
    };
    let result = blocking(move || {
        // Retain the permit if the HTTP request is cancelled during a decode.
        let _permit = permit;
        let Some(input) = app.library.artwork(id, kind)? else {
            return Ok(None);
        };
        match size {
            Some(edge) => app.thumbnails.get(input, edge),
            None => Ok(input.read()?.map(|(mime, data)| (mime, Bytes::from(data)))),
        }
    })
    .await?;
    Ok(match result {
        Some((mime, data)) => ([(header::CONTENT_TYPE, mime)], data).into_response(),
        None => StatusCode::NO_CONTENT.into_response(),
    })
}

// Use the opened file, not a track id or a client-provided revision. Adjacent
// tracks share sidecars. A replacement or an in-place write changes the key.
#[derive(PartialEq, Eq)]
struct Key {
    device: u64,
    inode: u64,
    len: u64,
    modified: (i64, i64),
    changed: (i64, i64),
    embedded: bool,
    edge: u16,
}

type Picture = (&'static str, Bytes);
struct Entry {
    key: Key,
    picture: Picture,
    original_len: usize,
}

#[derive(Default, Serialize, Clone)]
pub struct Metrics {
    bytes: usize,
    entries: usize,
    hits: u64,
    generated: u64,
    failures: u64,
    original_bytes: u64,
    served_bytes: u64,
}

#[derive(Default)]
struct Store {
    lru: VecDeque<Entry>,
    stats: Metrics,
}

impl Store {
    fn record(&mut self, entry: Entry) -> Picture {
        let picture = entry.picture.clone();
        self.stats.original_bytes += entry.original_len as u64;
        self.stats.served_bytes += picture.1.len() as u64;
        self.stats.bytes += picture.1.len();
        self.lru.push_back(entry);
        while self.stats.bytes > MAX_BYTES || self.lru.len() > MAX_ITEMS {
            self.stats.bytes -= self.lru.pop_front().unwrap().picture.1.len();
        }
        self.stats.entries = self.lru.len();
        picture
    }
}

#[derive(Default)]
pub struct Cache(Mutex<Store>);

impl Cache {
    pub fn metrics(&self) -> Metrics {
        self.0.lock().unwrap().stats.clone()
    }

    fn get(&self, input: ArtworkFile, edge: u16) -> Result<Option<Picture>> {
        let meta = input.file.metadata()?;
        let key = Key {
            device: meta.dev(),
            inode: meta.ino(),
            len: meta.len(),
            modified: (meta.mtime(), meta.mtime_nsec()),
            changed: (meta.ctime(), meta.ctime_nsec()),
            embedded: input.embedded,
            edge,
        };
        {
            let mut store = self.0.lock().unwrap();
            if let Some(index) = store.lru.iter().position(|entry| entry.key == key) {
                let entry = store.lru.remove(index).unwrap();
                store.stats.bytes -= entry.picture.1.len();
                store.stats.hits += 1;
                return Ok(Some(store.record(entry)));
            }
        }
        let Some((mime, data)) = input.read()? else {
            return Ok(None);
        };
        let original_len = data.len();
        let picture = resize(mime, data, edge.into());
        let mut store = self.0.lock().unwrap();
        let Ok(picture) = picture else {
            store.stats.failures += 1;
            return Ok(None);
        };
        store.stats.generated += 1;
        Ok(Some(store.record(Entry {
            key,
            picture,
            original_len,
        })))
    }
}

fn resize(mime: &'static str, data: Vec<u8>, edge: u32) -> Result<Picture> {
    let format = ImageFormat::from_mime_type(mime)
        .ok_or_else(|| anyhow::anyhow!("Formato de imagen desconocido"))?;
    let mut reader = ImageReader::with_format(Cursor::new(&data), format);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(96 * 1024 * 1024);
    reader.limits(limits);
    let mut decoder = reader.into_decoder()?;
    let (width, height) = decoder.dimensions();
    ensure!(
        u64::from(width) * u64::from(height) <= 20_000_000
            && decoder.total_bytes() <= 96 * 1024 * 1024,
        "Imagen demasiado grande"
    );
    if width.max(height) <= edge {
        drop(decoder);
        return Ok((mime, Bytes::from(data.into_boxed_slice())));
    }
    let orientation = decoder.orientation()?;
    let mut image = DynamicImage::from_decoder(decoder)?.thumbnail(edge, edge);
    image.apply_orientation(orientation);
    let mut out = Vec::new();
    let kind = if image.color().has_alpha() && image.to_rgba8().pixels().any(|p| p[3] < 255) {
        image.write_to(&mut Cursor::new(&mut out), ImageFormat::Png)?;
        "image/png"
    } else {
        JpegEncoder::new_with_quality(&mut out, 84).encode_image(&image.to_rgb8())?;
        "image/jpeg"
    };
    Ok((kind, Bytes::from(out.into_boxed_slice())))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transparent_png_is_not_flattened_or_upscaled() {
        let mut png = Cursor::new(Vec::new());
        DynamicImage::new_rgba8(120, 240)
            .write_to(&mut png, ImageFormat::Png)
            .unwrap();
        let data = png.into_inner();
        let (mime, small) = resize("image/png", data.clone(), 96).unwrap();
        assert_eq!(mime, "image/png");
        let result = image::load_from_memory(&small).unwrap().to_rgba8();
        assert_eq!(result.dimensions(), (48, 96));
        assert_eq!(result[(20, 40)][3], 0);
        let (_, large) = resize("image/png", data.clone(), 384).unwrap();
        assert_eq!(large, data);
    }

    #[test]
    fn evicts_by_count_and_bytes() {
        let mut store = Store::default();
        let entry = |inode, bytes: Bytes| Entry {
            key: Key {
                device: 1,
                inode,
                len: 100,
                modified: (1, 0),
                changed: (1, 0),
                embedded: false,
                edge: 96,
            },
            original_len: bytes.len(),
            picture: ("image/jpeg", bytes),
        };
        for i in 0..=MAX_ITEMS {
            store.record(entry(i as u64, Bytes::from_static(b"x")));
        }
        assert_eq!(store.stats.entries, MAX_ITEMS);
        assert_eq!(store.lru[0].key.inode, 1);
        let shared = Bytes::from(vec![0; MAX_BYTES / 4]);
        for i in 1..=5 {
            store.record(entry(i, shared.clone()));
        }
        assert_eq!(store.stats.bytes, MAX_BYTES);
        assert_eq!(store.stats.entries, 4);
        assert_eq!(store.lru[0].key.inode, 2);
    }
}
