// Both wire protocols share these queries. The web UI's 60-row page size
// must not truncate a sync, playlist, or an album with multiple discs.
use crate::library::{mime, normalize};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use rusqlite::{Connection, OptionalExtension, Row, params_from_iter};
use serde_json::{Value, json};
use std::path::Path;

pub type Result<T> = rusqlite::Result<T>;

pub struct Song {
    pub id: i64,
    pub title: String,
    pub artist: String,
    pub album: String,
    album_artist: String,
    pub seconds: f64,
    pub suffix: String,
    pub bits: Option<i64>,
    pub hz: Option<i64>,
    pub bitrate: Option<i64>,
    track: i64,
    disc: i64,
    size: i64,
    starred: Option<String>,
    channels: Option<i64>,
    genre: Option<String>,
    year: Option<i64>,
}

// Group IDs depend on tags rather than the first available file. In
// particular, two albums with the same title can have different artists.
fn album_id(artist: &str, title: &str) -> String {
    format!(
        "al-{}",
        B64.encode(serde_json::to_vec(&(artist, title)).unwrap())
    )
}
pub fn decode_album(id: &str) -> Option<(String, String)> {
    serde_json::from_slice(&B64.decode(id.strip_prefix("al-")?).ok()?).ok()
}
fn named_id(prefix: &str, name: &str) -> String {
    format!("{prefix}-{}", B64.encode(name))
}
pub fn decode_name(prefix: &str, id: &str) -> Option<String> {
    String::from_utf8(
        B64.decode(id.strip_prefix(prefix)?.strip_prefix('-')?)
            .ok()?,
    )
    .ok()
}

impl Song {
    fn read(row: &Row<'_>) -> Result<Self> {
        Ok(Self {
            id: row.get(0)?,
            title: row.get(1)?,
            artist: row.get(2)?,
            album: row.get(3)?,
            album_artist: row.get(4)?,
            seconds: row.get(5)?,
            suffix: row.get::<_, String>(6)?.to_lowercase(),
            bits: row.get(7)?,
            hz: row.get(8)?,
            bitrate: row.get(9)?,
            track: row.get(10)?,
            disc: row.get(11)?,
            size: row.get(12)?,
            starred: row.get(13)?,
            channels: row.get(14)?,
            genre: row.get(15)?,
            year: row.get(16)?,
        })
    }
    pub fn content_type(&self) -> &'static str {
        mime(Path::new(&format!("track.{}", self.suffix))).unwrap_or("application/octet-stream")
    }
    pub fn json(&self) -> Value {
        let mut item = json!({
            "id":self.id.to_string(),"title":self.title,"artist":self.artist,
            "displayArtist":self.artist,"albumArtist":self.album_artist,"displayAlbumArtist":self.album_artist,
            "album":self.album,"albumId":album_id(&self.album_artist,&self.album),
            "artistId":named_id("ar",&self.album_artist),
            "parent":album_id(&self.album_artist,&self.album),
            "track":self.track,"discNumber":self.disc,"isDir":false,"isVideo":false,
            "size":self.size,"coverArt":self.id.to_string(),"suffix":self.suffix,
            "contentType":self.content_type(),"duration":self.seconds.round() as i64,
            "type":"music","mediaType":"song"
        });
        for (key, value) in [
            ("bitRate", self.bitrate),
            ("samplingRate", self.hz),
            ("bitDepth", self.bits),
            ("channelCount", self.channels.filter(|n| *n > 0)),
            ("year", self.year.filter(|n| *n > 0)),
        ] {
            if let Some(v) = value {
                item[key] = json!(v);
            }
        }
        if let Some(genre) = &self.genre {
            item["genre"] = json!(genre);
        }
        if let Some(date) = &self.starred {
            item["starred"] = json!(date);
        }
        item
    }
}

const SONG_FIELDS: &str = "t.id,t.title,t.artist,t.album,t.album_artist,t.duration,t.format,
    t.bits,t.hz,t.bitrate,t.number,t.disc,t.size,(SELECT since FROM favorites WHERE owner=?1 AND track_id=t.id),
    t.channels,t.genre,t.year";
pub fn song(db: &Connection, owner: i64, id: i64) -> Result<Option<Song>> {
    db.query_row(
        &format!("SELECT {SONG_FIELDS} FROM tracks t WHERE t.available=1 AND t.id=?"),
        [owner, id],
        Song::read,
    )
    .optional()
}

pub enum Selection<'a> {
    Search(&'a str),
    Album(&'a str, &'a str),
    Playlist(&'a str),
    Smart,
    Favorites,
    Random,
}

pub fn songs(
    db: &Connection,
    owner: i64,
    selection: Selection<'_>,
    limit: i64,
    offset: i64,
) -> Result<Vec<Song>> {
    if limit == 0 {
        return Ok(vec![]);
    }
    let mut args: Vec<String> = vec![owner.to_string()];
    let mut criteria = String::from("WHERE t.available=1");
    let mut join = "";
    let mut order = "t.album_artist COLLATE NOCASE,t.album COLLATE NOCASE,t.disc,t.number,t.id";
    match selection {
        Selection::Search(terms) => {
            let normalized = normalize(terms);
            for term in normalized
                .split(|c: char| !c.is_alphanumeric())
                .filter(|s| !s.is_empty())
                .take(20)
            {
                criteria.push_str(" AND instr(t.search,?)>0");
                args.push(term.to_owned());
            }
            if args.len() > 1 {
                order = "(t.title=? COLLATE NOCASE) DESC,(t.title LIKE ? COLLATE NOCASE) DESC,t.title COLLATE NOCASE,t.id";
                args.push(terms.to_owned());
                args.push(format!("{terms}%"));
            }
        }
        Selection::Album(artist, title) => {
            criteria.push_str(" AND t.album_artist=? AND t.album=?");
            args.extend([artist.to_owned(), title.to_owned()]);
        }
        Selection::Smart => {
            join = "JOIN temp.chosen ON pick=t.id";
            order = "slot";
        }
        Selection::Playlist(name) => {
            join = "JOIN playlist_tracks p ON p.track_id=t.id";
            criteria.push_str(" AND p.owner=?1 AND p.name=?");
            args.push(name.to_owned());
            order = "p.position";
        }
        Selection::Favorites => criteria
            .push_str(" AND EXISTS (SELECT 1 FROM favorites WHERE owner=?1 AND track_id=t.id)"),
        Selection::Random => order = "random()",
    }
    args.extend([limit.to_string(), offset.to_string()]);
    let mut stmt = db.prepare(&format!(
        "SELECT {SONG_FIELDS} FROM tracks t {join} {criteria} ORDER BY {order} LIMIT ? OFFSET ?"
    ))?;
    stmt.query_map(params_from_iter(args), Song::read)?
        .collect()
}

pub enum Albums<'a> {
    List(&'a str),
    Artist(&'a str),
    One(&'a str, &'a str),
    Search(&'a str),
}
pub fn albums(db: &Connection, filter: Albums<'_>, limit: i64, offset: i64) -> Result<Vec<Value>> {
    if limit == 0 {
        return Ok(vec![]);
    }
    let mut criteria = "";
    let mut args = Vec::new();
    let mut order = "album COLLATE NOCASE,album_artist COLLATE NOCASE,min(id)";
    match filter {
        Albums::List("newest") => order = "max(id) DESC",
        Albums::List("random") => order = "random()",
        Albums::List("alphabeticalByArtist") => {
            order = "album_artist COLLATE NOCASE,album COLLATE NOCASE,min(id)"
        }
        Albums::List(_) => {}
        Albums::Artist(artist) => {
            criteria = "AND album_artist=?";
            args.push(artist.to_owned())
        }
        Albums::One(artist, title) => {
            criteria = "AND album_artist=? AND album=?";
            args.extend([artist.to_owned(), title.to_owned()])
        }
        Albums::Search("") => {}
        Albums::Search(q) => {
            criteria = "AND instr(surko_norm(album),?)>0";
            args.push(normalize(q))
        }
    }
    args.extend([limit.to_string(), offset.to_string()]);
    let mut stmt = db.prepare(&format!(
        "SELECT album,album_artist,min(id),count(*),sum(duration)
        FROM tracks WHERE available=1 {criteria} GROUP BY album_artist,album
        ORDER BY {order} LIMIT ? OFFSET ?"
    ))?;
    stmt.query_map(params_from_iter(args), |row| {
        let title: String = row.get(0)?;
        let artist: String = row.get(1)?;
        Ok(
            json!({"id":album_id(&artist,&title),"name":title,"artist":artist,
            "artistId":named_id("ar",&artist),"coverArt":row.get::<_,i64>(2)?.to_string(),
            "songCount":row.get::<_,i64>(3)?,"duration":row.get::<_,f64>(4)?.round() as i64}),
        )
    })?
    .collect()
}

pub fn artists(db: &Connection, q: &str, limit: i64, offset: i64) -> Result<Vec<Value>> {
    if limit == 0 {
        return Ok(vec![]);
    }
    let mut stmt = db.prepare(
        "SELECT album_artist,min(id),count(DISTINCT album) FROM tracks
        WHERE available=1 AND (?1='' OR instr(surko_norm(album_artist),?1)>0)
        GROUP BY album_artist ORDER BY album_artist COLLATE NOCASE,min(id) LIMIT ?2 OFFSET ?3",
    )?;
    stmt.query_map(rusqlite::params![normalize(q), limit, offset], |row| {
        let name: String = row.get(0)?;
        Ok(json!({"id":named_id("ar",&name),"name":name,
            "coverArt":row.get::<_,i64>(1)?.to_string(),"albumCount":row.get::<_,i64>(2)?}))
    })?
    .collect()
}

pub fn playlists(
    db: &Connection,
    owner: i64,
    username: &str,
    selected: Option<&str>,
) -> Result<Vec<Value>> {
    let mut stmt = db.prepare(
        "SELECT p.name,min(t.id),count(*),sum(t.duration)
        FROM playlist_tracks p JOIN tracks t ON t.id=p.track_id
        WHERE t.available=1 AND p.owner=?2 AND (?1 IS NULL OR p.name=?1)
        GROUP BY p.name ORDER BY p.name COLLATE NOCASE",
    )?;
    stmt.query_map(rusqlite::params![selected, owner], |row| {
        let name: String = row.get(0)?;
        Ok(
            json!({"id":named_id("pl",&name),"name":name,"owner":username,"public":false,
            "coverArt":row.get::<_,i64>(1)?.to_string(),"songCount":row.get::<_,i64>(2)?,
            "duration":row.get::<_,f64>(3)?.round() as i64}),
        )
    })?
    .collect()
}

pub fn smart_playlist(
    db: &Connection,
    owner: i64,
    username: &str,
    (kind, id, name): (crate::smart::List, &str, &str),
) -> Result<Value> {
    crate::smart::select(db, owner, kind)?;
    db.query_row("SELECT count(*),coalesce(sum(duration),0),min(pick) FROM temp.chosen JOIN tracks ON tracks.id=pick", [], |row|{
        let mut item=json!({"id":id,"name":name,"owner":username,"public":false,
            "songCount":row.get::<_,i64>(0)?,"duration":row.get::<_,f64>(1)?.round() as i64});
        if let Some(cover)=row.get::<_,Option<i64>>(2)? {item["coverArt"]=json!(cover.to_string());}
        Ok(item)
    })
}
