import { DatabaseSync } from 'node:sqlite'
import { chmodSync } from 'node:fs'
import { ensureRoot, resolveConfig } from './paths.mjs'

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  device TEXT NOT NULL,
  session TEXT NOT NULL,
  seq INTEGER NOT NULL,
  ts TEXT NOT NULL,
  role TEXT NOT NULL,
  text TEXT NOT NULL,
  meta TEXT NOT NULL DEFAULT '{}',
  entry_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);
CREATE INDEX IF NOT EXISTS idx_events_session ON events(session);
CREATE INDEX IF NOT EXISTS idx_events_entry ON events(entry_id);

CREATE TABLE IF NOT EXISTS entries (
  id TEXT PRIMARY KEY,
  session TEXT,
  from_ts TEXT,
  to_ts TEXT,
  n INTEGER,
  title TEXT,
  gist TEXT,
  text TEXT,
  topics TEXT,
  entities TEXT,
  scene TEXT,
  question TEXT,
  salience TEXT,
  importance INTEGER,
  tier TEXT,
  signals TEXT,
  cue TEXT,
  sources TEXT,
  note_text TEXT,
  index_text TEXT,
  embed_hash TEXT,
  embedding TEXT
);
CREATE INDEX IF NOT EXISTS idx_entries_to ON entries(to_ts);

CREATE VIRTUAL TABLE IF NOT EXISTS entries_fts USING fts5(entry_id UNINDEXED, terms);

CREATE TABLE IF NOT EXISTS anchors (
  id TEXT PRIMARY KEY,
  file TEXT,
  title TEXT,
  body TEXT,
  topic TEXT,
  kind TEXT,
  cue TEXT,
  scene TEXT,
  tags TEXT,
  created_at TEXT,
  supersedes TEXT,
  embed_hash TEXT,
  embedding TEXT
);
CREATE INDEX IF NOT EXISTS idx_anchors_created ON anchors(created_at);

CREATE VIRTUAL TABLE IF NOT EXISTS anchors_fts USING fts5(anchor_id UNINDEXED, terms);

CREATE TABLE IF NOT EXISTS usages (
  id TEXT,
  at TEXT,
  kind TEXT
);
CREATE INDEX IF NOT EXISTS idx_usages_id ON usages(id);

CREATE TABLE IF NOT EXISTS tombstones (
  id TEXT PRIMARY KEY,
  why TEXT,
  at TEXT
);

CREATE TABLE IF NOT EXISTS state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`

export function openDb(root) {
  const cfg = resolveConfig(root)
  ensureRoot(cfg)
  const db = new DatabaseSync(cfg.dbFile)
  db.exec(SCHEMA)
  try { chmodSync(cfg.dbFile, 0o600) } catch { /* ignore */ }
  return { db, cfg }
}

export function getState(db, key) {
  const row = db.prepare('SELECT value FROM state WHERE key = ?').get(key)
  if (!row) return null
  try { return JSON.parse(row.value) } catch { return row.value }
}

export function setState(db, key, value) {
  const text = typeof value === 'string' ? JSON.stringify(value) : JSON.stringify(value)
  db.prepare('INSERT INTO state(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, text)
  return value
}

export function delState(db, key) {
  db.prepare('DELETE FROM state WHERE key = ?').run(key)
}

export function getMeta(db, key) {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key)
  return row ? row.value : null
}

export function setMeta(db, key, value) {
  db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value))
}

export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const out = fn()
    db.exec('COMMIT')
    return out
  } catch (err) {
    try { db.exec('ROLLBACK') } catch { /* ignore */ }
    throw err
  }
}
