use anyhow::{Context, Result, ensure};
use lofty::{file::TaggedFile, picture::PictureType, prelude::*};
use rusqlite::{Connection, OptionalExtension, params};
use rustix::fs::{Mode, OFlags, openat};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    path::{Component, Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, UNIX_EPOCH},
};
use unicode_normalization::{UnicodeNormalization, char::is_combining_mark};
use walkdir::WalkDir;

#[derive(Clone)]
pub struct Library {
    music: PathBuf,
    db: PathBuf,
    pub status: Arc<Mutex<Status>>,
}

#[derive(Serialize, Default, Clone)]
pub struct Status {
    pub busy: bool,
    pub(crate) visited: u64,
    updated: u64,
    skipped: u64,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    issues: Vec<ScanIssue>,
    missing: usize,
    pub failed: bool,
    pub revision: u64,
}

#[derive(Clone, Serialize)]
struct ScanIssue {
    path: String,
    reason: &'static str,
}

impl Status {
    fn skip(&mut self, path: &Path, reason: &'static str) {
        self.skipped += 1;
        if self.issues.len() < 10 {
            self.issues.push(ScanIssue {
                path: path.to_string_lossy().into_owned(),
                reason,
            });
        }
    }
    pub fn for_user(&self, admin: bool) -> Self {
        let mut result = self.clone();
        if !admin {
            result.issues.clear();
        }
        result
    }
}

#[derive(Serialize)]
pub struct Track {
    id: i64,
    title: String,
    artist: String,
    album: String,
    album_artist: String,
    number: u32,
    disc: u32,
    track_gain: Option<f64>,
    album_gain: Option<f64>,
    track_peak: Option<f64>,
    album_peak: Option<f64>,
    channels: Option<u32>,
    length: f64,
    format: String,
    hz: Option<u32>,
    bits: Option<u8>,
    bitrate: Option<u32>,
    favorite: bool,
    genre: Option<String>,
    year: Option<u32>,
}
impl Track {
    pub(crate) const COLUMNS: &str = "id,title,artist,album,album_artist,number,duration,format,hz,bits,bitrate,f.track_id IS NOT NULL,genre,year,coalesce(disc,1),track_gain,album_gain,track_peak,album_peak,channels";
    pub(crate) fn read(r: &rusqlite::Row) -> rusqlite::Result<Self> {
        Ok(Track {
            id: r.get(0)?,
            title: r.get(1)?,
            artist: r.get(2)?,
            album: r.get(3)?,
            album_artist: r.get(4)?,
            number: r.get(5)?,
            length: r.get(6)?,
            format: r.get(7)?,
            hz: r.get(8)?,
            bits: r.get(9)?,
            bitrate: r.get(10)?,
            favorite: r.get(11)?,
            genre: r.get(12)?,
            year: r.get(13)?,
            disc: r.get(14)?,
            track_gain: r.get(15)?,
            album_gain: r.get(16)?,
            track_peak: r.get(17)?,
            album_peak: r.get(18)?,
            channels: r.get(19)?,
        })
    }
}

#[derive(Serialize)]
pub struct Page {
    items: Vec<Track>,
    total: u64,
    songs: u64,
    albums: u64,
    artists: u64,
}
#[derive(Deserialize, Default)]
#[serde(rename_all = "lowercase")]
enum View {
    #[default]
    Tracks,
    Albums,
    Artists,
    Recent,
}

#[derive(Deserialize, Default, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Playback {
    #[default]
    Page,
    Ordered,
    Shuffle,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "lowercase")]
enum Sort {
    #[default]
    Library,
    Title,
    Artist,
    Album,
    Added,
    Year,
    Longest,
    Shortest,
}

#[derive(Serialize)]
pub struct Facets {
    formats: Vec<String>,
    years: Vec<u32>,
}

pub const QUEUE_LIMIT: usize = 3000;

#[derive(Serialize)]
pub struct Playlist {
    name: String,
    count: u64,
    contains: bool,
}

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct Filter {
    q: String,
    favorites: bool,
    offset: u32,
    album: Option<String>,
    album_artist: Option<String>,
    artist: Option<String>,
    playlist: Option<String>,
    smart: Option<crate::smart::List>,
    view: View,
    playback: Playback,
    sort: Sort,
    genre: Option<String>,
    format: Option<String>,
    year: Option<u32>,
}

pub(crate) fn normalize(text: &str) -> String {
    text.to_lowercase()
        .nfd()
        .filter(|c| !is_combining_mark(*c))
        .collect()
}
fn extension(path: &Path) -> String {
    path.extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase()
}
pub fn mime(path: &Path) -> Option<&'static str> {
    Some(match extension(path).as_str() {
        "flac" => "audio/flac",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "m4a" | "mp4" => "audio/mp4",
        "ogg" | "oga" | "opus" => "audio/ogg",
        "aac" => "audio/aac",
        "aif" | "aiff" => "audio/aiff",
        _ => return None,
    })
}

impl Library {
    pub fn new(music: PathBuf, data: &Path) -> Result<Self> {
        ensure!(music.is_dir(), "No se encuentra /music");
        let lib = Self {
            music,
            db: data.join("surko.sqlite3"),
            status: Default::default(),
        };
        let mut db = lib.connect()?;
        db.execute_batch("
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS tracks (
              id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT UNIQUE NOT NULL,
              size INTEGER NOT NULL, modified INTEGER NOT NULL,
              title TEXT NOT NULL, artist TEXT NOT NULL, album TEXT NOT NULL, album_artist TEXT NOT NULL,
              disc INTEGER, number INTEGER, duration REAL, format TEXT, hz INTEGER, bits INTEGER,
              bitrate INTEGER, search TEXT, embedded INTEGER,
              channels INTEGER, genre TEXT, year INTEGER,
              favorite INTEGER NOT NULL DEFAULT 0, available INTEGER NOT NULL DEFAULT 1
            );
            CREATE TABLE IF NOT EXISTS playlist_tracks (
                position INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL, track_id INTEGER NOT NULL REFERENCES tracks(id),
                UNIQUE(name,track_id)
            );
            CREATE TABLE IF NOT EXISTS devices (
                id TEXT PRIMARY KEY, label TEXT NOT NULL, kind TEXT NOT NULL, base TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS listens (
                owner INTEGER NOT NULL, track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
                first_play INTEGER NOT NULL, last_play INTEGER NOT NULL,
                PRIMARY KEY(owner,track_id)
            );
            CREATE TABLE IF NOT EXISTS playback (
                owner INTEGER PRIMARY KEY, writer TEXT NOT NULL, sequence INTEGER NOT NULL,
                ids TEXT NOT NULL, slot INTEGER NOT NULL, position_ms INTEGER NOT NULL,
                source TEXT NOT NULL, updated INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS listening_time (
                owner INTEGER PRIMARY KEY, played_ms INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS listens_by_track ON listens(track_id);
            CREATE INDEX IF NOT EXISTS play_order ON tracks(available,album_artist COLLATE NOCASE,album COLLATE NOCASE,disc,number,path);
        ")?;
        // Preserve track IDs, favorites and playlist entries on upgrades.
        // NULL marks a pre-0.5 row. The next scan reads its missing tags once.
        if !db
            .prepare("SELECT * FROM tracks LIMIT 0")?
            .column_names()
            .contains(&"channels")
        {
            let tx = db.transaction()?;
            tx.execute_batch(
                "
                ALTER TABLE tracks ADD COLUMN channels INTEGER;
                ALTER TABLE tracks ADD COLUMN genre TEXT;
                ALTER TABLE tracks ADD COLUMN year INTEGER;
            ",
            )?;
            tx.commit()?;
        }
        // Earlier builds indexed just one GENRE value. Re-read existing FLACs
        // once, preserving the ID associated with each path.
        if db.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))? < 1 {
            let tx = db.transaction()?;
            tx.execute_batch(
                "UPDATE tracks SET channels=NULL WHERE format='FLAC'; PRAGMA user_version=1;",
            )?;
            tx.commit()?;
        }
        // NULL channels schedules the existing metadata pass, preserving IDs and user data.
        if !db
            .prepare("SELECT * FROM tracks LIMIT 0")?
            .column_names()
            .contains(&"track_gain")
        {
            let tx = db.transaction()?;
            tx.execute_batch(
                "ALTER TABLE tracks ADD COLUMN track_gain REAL;
                ALTER TABLE tracks ADD COLUMN album_gain REAL;
                ALTER TABLE tracks ADD COLUMN track_peak REAL;
                ALTER TABLE tracks ADD COLUMN album_peak REAL;
                UPDATE tracks SET channels=NULL;",
            )?;
            tx.commit()?;
        }
        // Older releases retained first/last dates, not play counts.
        if !db
            .prepare("SELECT * FROM listens LIMIT 0")?
            .column_names()
            .contains(&"plays")
        {
            let tx = db.transaction()?;
            tx.execute_batch(
                "ALTER TABLE listens ADD COLUMN plays INTEGER NOT NULL DEFAULT 0;
               ALTER TABLE listens ADD COLUMN last_ms INTEGER NOT NULL DEFAULT 0;
               UPDATE listens SET last_ms=last_play*1000;",
            )?;
            tx.commit()?;
        }
        Ok(lib)
    }
    pub(crate) fn connect(&self) -> Result<Connection> {
        let db = Connection::open(&self.db)?;
        db.busy_timeout(Duration::from_secs(5))?;
        db.execute_batch("PRAGMA temp_store=MEMORY; PRAGMA synchronous=NORMAL;")?;
        Ok(db)
    }

    // Open each component relative to its parent descriptor. A link substituted
    // after the scan must never redirect a request outside the mounted library.
    fn open(&self, path: &Path) -> Result<File> {
        let mut file = File::open(&self.music)?;
        for part in path.components() {
            let Component::Normal(name) = part else {
                anyhow::bail!("Ruta no válida")
            };
            let fd = openat(
                &file,
                name,
                OFlags::RDONLY | OFlags::CLOEXEC | OFlags::NOFOLLOW | OFlags::NONBLOCK,
                Mode::empty(),
            )?;
            file = File::from(fd);
        }
        ensure!(file.metadata()?.is_file(), "Se requiere un archivo normal");
        Ok(file)
    }

    pub fn start_scan(&self) -> bool {
        let mut status = self.status.lock().unwrap();
        if status.busy {
            return false;
        }
        *status = Status {
            busy: true,
            revision: status.revision,
            ..Default::default()
        };
        let lib = self.clone();
        tokio::spawn(async move {
            let worker = lib.clone();
            let result = tokio::task::spawn_blocking(move || worker.scan()).await;
            let mut s = lib.status.lock().unwrap();
            s.busy = false;
            s.revision += 1;
            if !matches!(result, Ok(Ok(()))) {
                s.failed = true;
                eprintln!("Escaneo interrumpido: {result:?}");
            }
            eprintln!(
                "Biblioteca: {} revisados, {} actualizados, {} omitidos",
                s.visited, s.updated, s.skipped
            );
        });
        true
    }

    fn scan(&self) -> Result<()> {
        let mut db = self.connect()?;
        db.execute_batch("CREATE TEMP TABLE seen(path TEXT PRIMARY KEY);")?;
        let mut complete = true;
        let entries = WalkDir::new(&self.music)
            .follow_links(false)
            .into_iter()
            .filter_entry(|e| e.depth() == 0 || !e.file_name().to_string_lossy().starts_with('.'));
        for item in entries {
            let entry = match item {
                Ok(e) => e,
                Err(err) => {
                    eprintln!("Carpeta inaccesible: {err}");
                    complete = false;
                    let relative = err
                        .path()
                        .and_then(|p| p.strip_prefix(&self.music).ok())
                        .unwrap_or(Path::new("."));
                    self.status.lock().unwrap().skip(
                        relative,
                        "Ruta inaccesible. Revisa el montaje y los permisos.",
                    );
                    continue;
                }
            };
            if !entry.file_type().is_file() || mime(entry.path()).is_none() {
                continue;
            }
            let path = entry.path().strip_prefix(&self.music)?;
            let Some(name) = path.to_str() else {
                self.status.lock().unwrap().skip(
                    path,
                    "Nombre incompatible con UTF-8. Revisa los caracteres del archivo.",
                );
                continue;
            };
            db.prepare_cached("INSERT OR IGNORE INTO seen VALUES(?)")?
                .execute([name])?;
            let result = self.index(&db, path, name);
            let mut s = self.status.lock().unwrap();
            s.visited += 1;
            match result {
                Ok(changed) => s.updated += u64::from(changed),
                Err(err) if err.is::<rusqlite::Error>() => return Err(err),
                Err(err) => {
                    if s.skipped < 10 {
                        eprintln!("Archivo omitido {name:?}: {err}")
                    }
                    let reason = if err.is::<std::io::Error>() || err.is::<rustix::io::Errno>() {
                        "Error de lectura. Revisa la ruta y los permisos."
                    } else {
                        "No se pudo leer el audio. Comprueba el formato y la duración."
                    };
                    s.skip(path, reason);
                    drop(s);
                    db.execute("UPDATE tracks SET available=0 WHERE path=?", [name])?;
                }
            }
        }
        // Only a complete walk can establish that a path is absent. Keep IDs
        // with account data so a remounted disk can restore the same tracks.
        if complete {
            let tx = db.transaction()?;
            let missing = tx.execute(
                "UPDATE tracks SET available=0 WHERE available=1 AND path NOT IN (SELECT path FROM seen)",
                [],
            )?;
            tx.execute(
                "DELETE FROM tracks WHERE available=0
                 AND NOT EXISTS (SELECT 1 FROM favorites WHERE track_id=tracks.id)
                 AND NOT EXISTS (SELECT 1 FROM playlist_tracks WHERE track_id=tracks.id)
                 AND NOT EXISTS (SELECT 1 FROM listens WHERE track_id=tracks.id)",
                [],
            )?;
            tx.commit()?;
            self.status.lock().unwrap().missing = missing;
        } else {
            self.status.lock().unwrap().failed = true;
        }
        Ok(())
    }

    fn index(&self, db: &Connection, path: &Path, name: &str) -> Result<bool> {
        let stat = fs::symlink_metadata(self.music.join(path))?;
        ensure!(stat.is_file(), "Archivo no disponible");
        let size = stat.len() as i64;
        let stamp = stat
            .modified()?
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos() as i64;
        if db
            .prepare_cached(
                "SELECT 1 FROM tracks WHERE path=? AND size=? AND modified=? AND available=1 AND channels IS NOT NULL",
            )?
            .exists(params![name, size, stamp])?
        {
            return Ok(false);
        }
        let mut file = self.open(path)?;
        let audio = lofty::read_from(&mut file)?;
        let properties = audio.properties();
        let seconds = properties.duration().as_secs_f64();
        ensure!(seconds > 0., "Duración desconocida");
        let tag = audio.primary_tag().or_else(|| audio.first_tag());
        let title = tag
            .and_then(|t| t.title())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| path.file_stem().unwrap_or_default().to_string_lossy());
        let folder = path
            .parent()
            .and_then(|p| p.file_name())
            .and_then(|n| n.to_str());
        let album = tag
            .and_then(|t| t.album())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| folder.unwrap_or("Sin álbum").into());
        let artist = tag
            .and_then(|t| t.artist())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "Artista desconocido".into());
        let album_artist = tag
            .and_then(|t| t.get_string(&ItemKey::AlbumArtist))
            .unwrap_or(&artist);
        let search = normalize(&format!("{title} {artist} {album} {album_artist}"));
        let embedded = picture(&audio).is_some();
        let genre = tag.and_then(|tag| {
            let mut genres = Vec::new();
            for value in tag
                .get_strings(&ItemKey::Genre)
                .flat_map(|v| v.split([';', '|']))
                .map(str::trim)
            {
                if !value.is_empty() && !genres.contains(&value) {
                    genres.push(value);
                }
            }
            (!genres.is_empty()).then(|| genres.join("; "))
        });
        let gain = |key| tag.and_then(|t| t.get_string(&key)).and_then(parse_gain);
        let peak = |key| tag.and_then(|t| t.get_string(&key)).and_then(parse_peak);
        db.prepare_cached("
            INSERT INTO tracks (path,size,modified,title,artist,album,album_artist,disc,number,duration,format,hz,bits,bitrate,search,embedded,channels,genre,year,track_gain,album_gain,track_peak,album_peak)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(path) DO UPDATE SET
              size=excluded.size, modified=excluded.modified, title=excluded.title, artist=excluded.artist,
              album=excluded.album, album_artist=excluded.album_artist, disc=excluded.disc, number=excluded.number,
              duration=excluded.duration, format=excluded.format, hz=excluded.hz, bits=excluded.bits,
              bitrate=excluded.bitrate, search=excluded.search, embedded=excluded.embedded,
              channels=excluded.channels, genre=excluded.genre, year=excluded.year, available=1,
              track_gain=excluded.track_gain,album_gain=excluded.album_gain,
              track_peak=excluded.track_peak,album_peak=excluded.album_peak")?
          .execute(params![name,size,stamp,title.as_ref(),artist.as_ref(),album.as_ref(),album_artist,
             tag.and_then(|t|t.disk()).unwrap_or(1),tag.and_then(|t|t.track()).unwrap_or(0),
             seconds,extension(path).to_uppercase(),properties.sample_rate(),properties.bit_depth(),
             properties.audio_bitrate().or(properties.overall_bitrate()),search,embedded,
             properties.channels().unwrap_or(0), genre, tag.and_then(|t|t.year()),
             gain(ItemKey::ReplayGainTrackGain),gain(ItemKey::ReplayGainAlbumGain),
             peak(ItemKey::ReplayGainTrackPeak),peak(ItemKey::ReplayGainAlbumPeak)])?;
        Ok(true)
    }

    pub fn facets(&self) -> Result<Facets> {
        let db = self.connect()?;
        let formats = db.prepare("SELECT DISTINCT format FROM tracks WHERE available=1 AND format IS NOT NULL ORDER BY format")?
            .query_map([], |row| row.get(0))?.collect::<rusqlite::Result<_>>()?;
        let years = db
            .prepare(
                "SELECT DISTINCT year FROM tracks WHERE available=1 AND year>0 ORDER BY year DESC",
            )?
            .query_map([], |row| row.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(Facets { formats, years })
    }

    pub fn page(&self, owner: i64, f: Filter) -> Result<Page> {
        let mut db = self.connect()?;
        let tx = db.transaction()?;
        let selected = if let Some(kind) = f.smart {
            crate::smart::select(&tx, owner, kind)?;
            "JOIN temp.chosen ON pick=tracks.id"
        } else {
            ""
        };
        // Split each distinct set of genre tags just once per request, even
        // when the same tags appear on thousands of tracks.
        let genre_clause = if let Some(value) = f.genre {
            let wanted = normalize(value.trim());
            let mut genres =
                tx.prepare("SELECT DISTINCT coalesce(genre,'') FROM tracks WHERE available=1")?;
            let matching = genres
                .query_map([], |r| r.get::<_, String>(0))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            tx.execute_batch("CREATE TEMP TABLE matches_genre (raw TEXT PRIMARY KEY)")?;
            let mut insert = tx.prepare("INSERT INTO matches_genre VALUES (?)")?;
            for raw in matching {
                if crate::mixes::tags(&raw).contains_key(&wanted) {
                    insert.execute([raw])?;
                }
            }
            "AND coalesce(genre,'') IN matches_genre"
        } else {
            ""
        };
        let criteria = format!(" FROM tracks {selected} LEFT JOIN favorites f ON f.owner=?7 AND f.track_id=tracks.id WHERE available=1 AND instr(search,?1)>0 AND (f.track_id IS NOT NULL)>=?2
               AND (?3 IS NULL OR album=?3) AND (?4 IS NULL OR album_artist=?4)
               AND (?5 IS NULL OR artist=?5 OR album_artist=?5)
               AND (?6 IS NULL OR id IN (SELECT track_id FROM playlist_tracks WHERE owner=?7 AND name=?6))
               AND (?8 IS NULL OR format=?8) AND (?9 IS NULL OR coalesce(year,0)=?9) {genre_clause}");
        let q = normalize(f.q.trim());
        let (songs,albums,artists)=tx.query_row(&format!(
            "SELECT count(*),count(DISTINCT album_artist||char(0)||album),count(DISTINCT artist){criteria}"),
            params![q,f.favorites,f.album,f.album_artist,f.artist,f.playlist,owner,f.format,f.year], |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?)))?;
        // Group the entire selection before paginating. Only these constant SQL
        // fragments vary between views. All user input is bound below.
        let (total, selection) = match f.view {
            View::Artists => (artists, "GROUP BY artist ORDER BY artist COLLATE NOCASE"),
            View::Albums => (
                albums,
                "GROUP BY album_artist,album ORDER BY album COLLATE NOCASE,album_artist COLLATE NOCASE",
            ),
            View::Recent => (albums, "GROUP BY album_artist,album ORDER BY max(id) DESC"),
            View::Tracks if f.playback == Playback::Shuffle => (songs, "ORDER BY random()"),
            View::Tracks if !matches!(f.sort, Sort::Library) => (
                songs,
                match f.sort {
                    Sort::Title => "ORDER BY title COLLATE NOCASE,id",
                    Sort::Artist => "ORDER BY artist COLLATE NOCASE,title COLLATE NOCASE,id",
                    Sort::Album => {
                        "ORDER BY album COLLATE NOCASE,album_artist COLLATE NOCASE,disc,number,id"
                    }
                    Sort::Added => "ORDER BY id DESC",
                    Sort::Year => "ORDER BY year DESC,title COLLATE NOCASE,id",
                    Sort::Longest => "ORDER BY duration DESC,id",
                    Sort::Shortest => "ORDER BY duration,id",
                    Sort::Library => unreachable!(),
                },
            ),
            View::Tracks if f.smart.is_some() => (songs, "ORDER BY slot"),
            View::Tracks if f.playlist.is_some() => (
                songs,
                "ORDER BY (SELECT position FROM playlist_tracks WHERE owner=?7 AND name=?6 AND track_id=tracks.id)",
            ),
            View::Tracks => (
                songs,
                "ORDER BY album_artist COLLATE NOCASE,album COLLATE NOCASE,disc,number,path",
            ),
        };
        // Playback samples the whole filtered selection, independently of display pages.
        let limit = if matches!(f.view, View::Tracks) && f.playback != Playback::Page {
            QUEUE_LIMIT
        } else if f.playlist.is_some() || f.artist.is_some() || f.album.is_some() {
            300
        } else {
            60
        };
        let columns = Track::COLUMNS;
        // SQLite takes bare columns from the row containing the single min/max.
        let representative = match f.view {
            View::Tracks => "",
            View::Recent => ",max(id)",
            _ => ",min(id)",
        };
        let mut stmt = tx.prepare(&format!(
            "SELECT {columns}{representative}{criteria} {selection} LIMIT {limit} OFFSET ?10"
        ))?;
        let items = stmt
            .query_map(
                params![
                    q,
                    f.favorites,
                    f.album,
                    f.album_artist,
                    f.artist,
                    f.playlist,
                    owner,
                    f.format,
                    f.year,
                    f.offset
                ],
                Track::read,
            )?
            .collect::<rusqlite::Result<_>>()?;
        Ok(Page {
            items,
            total,
            songs,
            albums,
            artists,
        })
    }
    pub fn playlists(&self, owner: i64, track_id: i64) -> Result<Vec<Playlist>> {
        let db = self.connect()?;
        let mut stmt = db.prepare(
            "SELECT name,count(*),max(track_id=?1)
            FROM playlist_tracks JOIN tracks ON tracks.id=track_id
            WHERE available=1 AND owner=?2 GROUP BY name ORDER BY name COLLATE NOCASE",
        )?;
        let rows = stmt.query_map([track_id, owner], |row| {
            Ok(Playlist {
                name: row.get(0)?,
                count: row.get(1)?,
                contains: row.get(2)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn membership(&self, owner: i64, track_id: i64, name: &str, add: bool) -> Result<()> {
        let db = self.connect()?;
        if add {
            db.execute(
                "INSERT OR IGNORE INTO playlist_tracks(owner,name,track_id)
                SELECT ?3,?1,id FROM tracks WHERE id=?2 AND available=1",
                params![name, track_id, owner],
            )?;
        } else {
            db.execute(
                "DELETE FROM playlist_tracks WHERE name=?1 AND track_id=?2 AND owner=?3",
                params![name, track_id, owner],
            )?;
        }
        Ok(())
    }

    pub fn favorite(&self, owner: i64, id: i64, enabled: bool) -> Result<bool> {
        let db = self.connect()?;
        if !db
            .prepare("SELECT 1 FROM tracks WHERE id=? AND available=1")?
            .exists([id])?
        {
            return Ok(false);
        }
        let sql = if enabled {
            "INSERT OR IGNORE INTO favorites(owner,track_id) VALUES(?,?)"
        } else {
            "DELETE FROM favorites WHERE owner=? AND track_id=?"
        };
        db.execute(sql, [owner, id])?;
        Ok(true)
    }
    fn lookup(&self, id: i64) -> Result<(PathBuf, bool)> {
        self.connect()?
            .query_row(
                "SELECT path,embedded FROM tracks WHERE id=? AND available=1",
                [id],
                |row| Ok((PathBuf::from(row.get::<_, String>(0)?), row.get(1)?)),
            )
            .optional()?
            .context("Pista no disponible")
    }
    pub fn stream(&self, id: i64) -> Result<(File, &'static str)> {
        let (path, _) = self.lookup(id)?;
        Ok((
            self.open(&path)?,
            mime(&path).context("Formato no admitido")?,
        ))
    }
    pub fn recording(&self, id: i64) -> Result<crate::online::Recording> {
        self.connect()?
            .query_row(
                "SELECT title,artist,album,duration FROM tracks WHERE id=? AND available=1",
                [id],
                |row| {
                    Ok(crate::online::Recording {
                        title: row.get(0)?,
                        artist: row.get(1)?,
                        album: row.get(2)?,
                        seconds: row.get::<_, f64>(3)?.round() as u64,
                    })
                },
            )
            .optional()?
            .context("Pista no disponible")
    }
    pub fn lyrics(&self, id: i64) -> Result<String> {
        Ok(self.local_lyrics(id)?.1)
    }

    pub fn local_lyrics(&self, id: i64) -> Result<(&'static str, String)> {
        use lofty::{config::ParseOptions, probe::Probe};
        use std::io::Read;
        const LIMIT: usize = 256 * 1024;
        let (path, _) = self.lookup(id)?;
        for ext in ["elrc", "ELRC", "lrc", "LRC"] {
            if let Ok(file) = self.open(&path.with_extension(ext)) {
                let mut text = String::new();
                if file
                    .take(LIMIT as u64 + 1)
                    .read_to_string(&mut text)
                    .is_ok()
                    && text.len() <= LIMIT
                    && !text.trim().is_empty()
                {
                    return Ok((
                        if ext.eq_ignore_ascii_case("elrc") {
                            "elrc"
                        } else {
                            "lrc"
                        },
                        text,
                    ));
                }
            }
        }
        // Read tags only on demand. Skip artwork and duration analysis on the NAS.
        let options = ParseOptions::new()
            .read_cover_art(false)
            .read_properties(false);
        let audio = Probe::new(self.open(&path)?)
            .guess_file_type()?
            .options(options)
            .read()?;
        let mut plain = None;
        for item in audio.tags().iter().flat_map(|tag| tag.items()) {
            match item.key() {
                ItemKey::Lyrics => {}
                ItemKey::Unknown(name)
                    if ["SYNCEDLYRICS", "UNSYNCEDLYRICS", "LYRICS"]
                        .iter()
                        .any(|alias| name.eq_ignore_ascii_case(alias)) => {}
                _ => continue,
            }
            let Some(text) = item
                .value()
                .text()
                .filter(|t| t.len() <= LIMIT && !t.trim().is_empty())
            else {
                continue;
            };
            if text.lines().any(has_lyric_timestamp) {
                return Ok(("embedded", text.to_owned()));
            }
            plain.get_or_insert(text);
        }
        Ok(match plain {
            Some(text) => ("embedded", text.to_owned()),
            None => ("none", String::new()),
        })
    }
    // Only fixed sidecar names relative to a catalog track. Never accept a
    // filesystem path from the client or traverse a symlink on the NAS.
    pub fn artwork(&self, id: i64, kind: ArtworkKind) -> Result<Option<ArtworkFile>> {
        let (path, embedded) = self.lookup(id)?;
        if let ArtworkKind::Portrait { fallback } = kind {
            for folder in path
                .ancestors()
                .skip(1)
                .take(2)
                .filter(|p| !p.as_os_str().is_empty())
            {
                for name in [
                    "artist.jpg",
                    "artist.png",
                    "artist.webp",
                    "artist.jpeg",
                    "Artist.jpg",
                ] {
                    if let Some(photo) = self.image_file(&folder.join(name))? {
                        return Ok(Some(photo));
                    }
                }
            }
            if !fallback {
                return Ok(None);
            }
        }
        for name in [
            "cover.jpg",
            "folder.jpg",
            "cover.png",
            "folder.png",
            "Cover.jpg",
            "Folder.jpg",
            "cover.jpeg",
            "cover.webp",
        ] {
            if let Some(image) = self.image_file(&path.with_file_name(name))? {
                return Ok(Some(image));
            }
        }
        if embedded {
            return Ok(Some(ArtworkFile {
                file: self.open(&path)?,
                embedded: true,
            }));
        }
        Ok(None)
    }

    fn image_file(&self, path: &Path) -> Result<Option<ArtworkFile>> {
        use std::os::unix::fs::FileExt;
        let Ok(file) = self.open(path) else {
            return Ok(None);
        };
        // Check only the signature until we know if the thumbnail is cached.
        let mut header = [0; 12];
        let n = file.read_at(&mut header, 0)?;
        if file.metadata()?.len() > MAX_IMAGE_BYTES || image_type(&header[..n]).is_none() {
            return Ok(None);
        }
        Ok(Some(ArtworkFile {
            file,
            embedded: false,
        }))
    }
}

const MAX_IMAGE_BYTES: u64 = 8 * 1024 * 1024;

pub enum ArtworkKind {
    Cover,
    Portrait { fallback: bool },
}

pub struct ArtworkFile {
    pub file: File,
    pub embedded: bool,
}

impl ArtworkFile {
    pub fn read(mut self) -> Result<Option<(&'static str, Vec<u8>)>> {
        use std::io::Read;
        if self.embedded {
            let audio = lofty::read_from(&mut self.file)?;
            return Ok(
                picture(&audio).and_then(|data| image_type(data).map(|kind| (kind, data.to_vec())))
            );
        }
        let mut bytes = Vec::new();
        self.file
            .take(MAX_IMAGE_BYTES + 1)
            .read_to_end(&mut bytes)?;
        Ok(image_type(&bytes).map(|kind| (kind, bytes)))
    }
}

// A file can contain both plain and time-coded text in different fields.
fn has_lyric_timestamp(line: &str) -> bool {
    line.split('[').skip(1).any(|part| {
        let Some((stamp, _)) = part.split_once(']') else {
            return false;
        };
        let Some((minutes, seconds)) = stamp.split_once(':') else {
            return false;
        };
        let seconds = seconds.split(['.', ':']).next().unwrap_or_default();
        minutes.parse::<u32>().is_ok()
            && seconds.len() == 2
            && seconds.parse::<u8>().is_ok_and(|s| s < 60)
    })
}

fn picture(audio: &TaggedFile) -> Option<&[u8]> {
    audio
        .tags()
        .iter()
        .find_map(|tag| {
            tag.get_picture_type(PictureType::CoverFront)
                .or_else(|| tag.pictures().first())
        })
        .map(|p| p.data())
}
fn parse_gain(raw: &str) -> Option<f64> {
    let lower = raw.trim().to_ascii_lowercase();
    lower
        .strip_suffix("db")
        .unwrap_or(&lower)
        .trim()
        .parse::<f64>()
        .ok()
        .filter(|v| (-60.0..=30.0).contains(v))
}
fn parse_peak(raw: &str) -> Option<f64> {
    raw.trim()
        .parse::<f64>()
        .ok()
        .filter(|v| *v > 0.0 && *v <= 16.0)
}
#[test]
fn replay_gain_tags() {
    assert_eq!(parse_gain(" -7.25 dB "), Some(-7.25));
    assert_eq!(parse_gain("+2DB"), Some(2.0));
    assert_eq!(parse_gain("NaN"), None);
    assert_eq!(parse_gain("90"), None);
    assert_eq!(parse_peak("0.97"), Some(0.97));
    assert_eq!(parse_peak("0"), None);
}
pub(crate) fn image_type(data: &[u8]) -> Option<&'static str> {
    if data.len() as u64 > MAX_IMAGE_BYTES {
        return None;
    }
    if data.starts_with(b"\xff\xd8\xff") {
        Some("image/jpeg")
    } else if data.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if data.starts_with(b"RIFF") && data.get(8..12) == Some(b"WEBP") {
        Some("image/webp")
    } else {
        None
    }
}
