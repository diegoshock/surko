// Optional web-only MP3 renditions. Originals and Subsonic keep their normal path.
use anyhow::{Result, ensure};
use axum::http::StatusCode;
use serde::Serialize;
use std::{
    collections::VecDeque,
    fs::{self, File, OpenOptions},
    os::unix::{
        fs::{MetadataExt, OpenOptionsExt},
        io::AsRawFd,
    },
    process::{Command, Stdio},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering::Relaxed},
    },
    time::{Duration, Instant},
};
use tokio::sync::Semaphore;
use uuid::Uuid;

const MAX_BYTES: u64 = 32 * 1024 * 1024;
#[derive(PartialEq)]
struct Key {
    device: u64,
    inode: u64,
    bytes: u64,
    modified: std::time::SystemTime,
    kbps: u16,
}

#[derive(Default)]
pub struct Encoder {
    cache: Mutex<VecDeque<(Key, File)>>,
    hits: AtomicU64,
    conversions: AtomicU64,
    failures: AtomicU64,
    prepared: AtomicU64,
    elapsed_ms: AtomicU64,
}

static SLOT: Semaphore = Semaphore::const_new(1);

#[derive(Serialize)]
pub struct Metrics {
    version: &'static str,
    rss_kib: Option<u64>,
    cpu_seconds: Option<f64>,
    child_seconds: Option<f64>,
    entries: usize,
    bytes: u64,
    busy: bool,
    hits: u64,
    conversions: u64,
    failures: u64,
    prepared: u64,
    elapsed_ms: u64,
}

// Read only our own process, not host-wide statistics or other containers.
// Fields 14..17 are in clock ticks. The command name may contain spaces or ')'.
fn cpu_times(stat: &str) -> Option<(f64, f64)> {
    let mut fields = stat.rsplit_once(')')?.1.split_whitespace().skip(11);
    let mut seconds = || {
        let user = fields.next()?.parse::<u64>().ok()?;
        let kernel = fields.next()?.parse::<u64>().ok()?;
        Some((user + kernel) as f64 / rustix::param::clock_ticks_per_second() as f64)
    };
    Some((seconds()?, seconds()?))
}

impl Encoder {
    pub fn metrics(&self) -> Metrics {
        let cpu = fs::read_to_string("/proc/self/stat")
            .ok()
            .and_then(|s| cpu_times(&s));
        let rss_kib = fs::read_to_string("/proc/self/status").ok().and_then(|s| {
            s.lines().find_map(|line| {
                line.strip_prefix("VmRSS:")?
                    .split_whitespace()
                    .next()?
                    .parse()
                    .ok()
            })
        });
        let cache = self.cache.lock().unwrap();
        Metrics {
            version: env!("CARGO_PKG_VERSION"),
            rss_kib,
            cpu_seconds: cpu.map(|t| t.0),
            child_seconds: cpu.map(|t| t.1),
            entries: cache.len(),
            bytes: cache
                .iter()
                .filter_map(|(_, file)| file.metadata().ok())
                .map(|m| m.len())
                .sum(),
            busy: SLOT.available_permits() == 0,
            hits: self.hits.load(Relaxed),
            conversions: self.conversions.load(Relaxed),
            failures: self.failures.load(Relaxed),
            prepared: self.prepared.load(Relaxed),
            elapsed_ms: self.elapsed_ms.load(Relaxed),
        }
    }

    fn cached(&self, key: &Key) -> Result<Option<File>> {
        let mut cache = self.cache.lock().unwrap();
        let Some(index) = cache.iter().position(|(k, _)| k == key) else {
            return Ok(None);
        };
        let entry = cache.remove(index).unwrap();
        // dup/try_clone would share the seek position with other HTTP ranges.
        let reader = reopen(&entry.1)?;
        cache.push_front(entry);
        self.hits.fetch_add(1, Relaxed);
        Ok(Some(reader))
    }

    pub async fn render(
        self: Arc<Self>,
        input: File,
        kbps: u16,
        background: bool,
    ) -> crate::HttpResult<File> {
        if !matches!(kbps, 96 | 160 | 256) {
            return Err(StatusCode::BAD_REQUEST);
        }
        let meta = input.metadata().map_err(|_| StatusCode::NOT_FOUND)?;
        let key = Key {
            device: meta.dev(),
            inode: meta.ino(),
            bytes: meta.len(),
            modified: meta.modified().map_err(|_| StatusCode::NOT_FOUND)?,
            kbps,
        };
        if let Ok(Some(file)) = self.cached(&key) {
            return Ok(file);
        }

        // Bound CPU and queue time even when browsers retry or cancel a request.
        // Speculative preparation never queues behind actual playback.
        let permit = if background {
            SLOT.try_acquire()
                .map_err(|_| StatusCode::TOO_MANY_REQUESTS)?
        } else {
            tokio::time::timeout(Duration::from_secs(15), SLOT.acquire())
                .await
                .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?
                .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?
        };
        tokio::task::spawn_blocking(move || -> Result<File> {
            let _permit = permit;
            if let Some(file) = self.cached(&key)? {
                return Ok(file);
            }
            let start = Instant::now();
            let file = encode(input, kbps).inspect_err(|_| {
                self.failures.fetch_add(1, Relaxed);
            })?;
            self.elapsed_ms
                .fetch_add(start.elapsed().as_millis() as u64, Relaxed);
            self.conversions.fetch_add(1, Relaxed);
            if background {
                self.prepared.fetch_add(1, Relaxed);
            }
            let reader = reopen(&file)?;
            let mut cache = self.cache.lock().unwrap();
            cache.push_front((key, file));
            cache.truncate(4);
            Ok(reader)
        })
        .await
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
        .map_err(|err| {
            eprintln!("No se pudo preparar el MP3: {err}");
            StatusCode::UNPROCESSABLE_ENTITY
        })
    }
}

fn reopen(file: &File) -> Result<File> {
    Ok(File::open(format!("/proc/self/fd/{}", file.as_raw_fd()))?)
}

fn encode(input: File, kbps: u16) -> Result<File> {
    // Keep the output seekable for MP3 duration headers and HTTP Range. The
    // temporary inode disappears as soon as the cache and readers release it.
    let path = std::env::temp_dir().join(format!("surko-{}", Uuid::new_v4()));
    let output = OpenOptions::new()
        .create_new(true)
        .read(true)
        .write(true)
        .mode(0o600)
        .open(&path)?;
    fs::remove_file(path)?;
    let mut child = Command::new("ffmpeg")
        .args([
            "-nostdin",
            "-v",
            "error",
            "-y",
            "-threads",
            "1",
            "-filter_threads",
            "1",
            "-protocol_whitelist",
            "file",
            "-format_whitelist",
            "flac,mp3,wav,mov,ogg,aac",
            "-i",
            "/proc/self/fd/0",
            "-map",
            "0:a:0",
            "-map_metadata",
            "-1",
            "-map_chapters",
            "-1",
            "-ac",
            "2",
            "-ar",
            "44100",
            "-c:a",
            "libmp3lame",
            "-compression_level",
            "7",
            "-b:a",
            &format!("{kbps}k"),
            "-fs",
            &MAX_BYTES.to_string(),
            "-f",
            "mp3",
            "/proc/self/fd/1",
        ])
        .stdin(input)
        .stdout(output.try_clone()?)
        .stderr(Stdio::null())
        .spawn()?;
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                ensure!(status.success(), "FFmpeg terminó con {status}");
                break;
            }
            Ok(None) if started.elapsed() < Duration::from_secs(45) => {
                std::thread::sleep(Duration::from_millis(25))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                anyhow::bail!("Se interrumpió la conversión");
            }
        }
    }
    ensure!(
        (1024..MAX_BYTES - 65536).contains(&output.metadata()?.len()),
        "Tamaño de MP3 fuera de límites"
    );
    Ok(output)
}
