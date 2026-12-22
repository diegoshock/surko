-- Applied once, in one transaction. The installation owner always has ID 1.
CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    admin INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1,
    totp BLOB,
    last_step INTEGER NOT NULL DEFAULT -1
);
CREATE TABLE installation (signing_key BLOB NOT NULL);
CREATE TABLE sessions (
    digest BLOB PRIMARY KEY,
    owner INTEGER NOT NULL,
    expires INTEGER NOT NULL,
    pending BLOB,
    pending_until INTEGER
);
CREATE TABLE local_codes (owner INTEGER PRIMARY KEY, digest BLOB NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE recovery_codes (owner INTEGER NOT NULL, digest BLOB NOT NULL, PRIMARY KEY(owner,digest));

ALTER TABLE devices ADD COLUMN owner INTEGER NOT NULL DEFAULT 1;
ALTER TABLE devices ADD COLUMN legacy_secret TEXT;
ALTER TABLE playlist_tracks RENAME TO old_playlist_tracks;
CREATE TABLE playlist_tracks (
    position INTEGER PRIMARY KEY AUTOINCREMENT,
    owner INTEGER NOT NULL,
    name TEXT NOT NULL,
    track_id INTEGER NOT NULL REFERENCES tracks(id),
    UNIQUE(owner,name,track_id)
);
INSERT INTO playlist_tracks(position,owner,name,track_id)
    SELECT position,1,name,track_id FROM old_playlist_tracks;
DROP TABLE old_playlist_tracks;

DROP TRIGGER IF EXISTS favorite_added;
DROP TRIGGER IF EXISTS favorite_removed;
CREATE TABLE favorites (
    owner INTEGER NOT NULL,
    track_id INTEGER NOT NULL,
    since TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    PRIMARY KEY(owner,track_id)
);
CREATE INDEX favorites_track ON favorites(track_id);
INSERT INTO favorites(owner,track_id,since)
    SELECT 1,t.id,coalesce(d.since,strftime('%Y-%m-%dT%H:%M:%SZ','now'))
    FROM tracks t LEFT JOIN favorite_dates d ON d.track_id=t.id WHERE t.favorite=1;
DROP TABLE favorite_dates;
