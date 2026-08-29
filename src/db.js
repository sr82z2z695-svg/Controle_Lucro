'use strict';
const Database = require('better-sqlite3');
const config = require('./config');
const BOOKMAKER_SEED = require('./data/bookmakers');

const db = new Database(config.DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

function exec(sql) {
  db.exec(sql);
}

exec(`
CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  base_bankroll REAL NOT NULL DEFAULT 0,
  settings      TEXT NOT NULL DEFAULT '{}',
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bookmakers (
  id          TEXT PRIMARY KEY,
  user_id     TEXT,
  name        TEXT NOT NULL,
  color       TEXT NOT NULL DEFAULT '#3B5BDB',
  accent      TEXT NOT NULL DEFAULT '#FFFFFF',
  initials    TEXT NOT NULL DEFAULT '',
  logo_url    TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  archived    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bookmakers_user ON bookmakers(user_id);

CREATE TABLE IF NOT EXISTS bets (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  event_date    TEXT,
  sport         TEXT NOT NULL DEFAULT 'Futebol',
  league        TEXT,
  home          TEXT,
  away          TEXT,
  market        TEXT,
  selection     TEXT,
  line          REAL,
  bookmaker_id  TEXT,
  stake         REAL NOT NULL DEFAULT 0,
  odd           REAL NOT NULL DEFAULT 1,
  prob          REAL,
  fair_odd      REAL,
  ev            REAL,
  kelly_stake   REAL,
  is_multiple   INTEGER NOT NULL DEFAULT 0,
  legs          TEXT,
  status        TEXT NOT NULL DEFAULT 'pending',
  return_amount REAL NOT NULL DEFAULT 0,
  profit        REAL,
  settled_at    TEXT,
  notes         TEXT,
  external_id   TEXT,
  provider      TEXT,
  auto_settle   INTEGER NOT NULL DEFAULT 1,
  settled_by    TEXT
);
CREATE INDEX IF NOT EXISTS idx_bets_user ON bets(user_id);
CREATE INDEX IF NOT EXISTS idx_bets_status ON bets(user_id, status);
CREATE INDEX IF NOT EXISTS idx_bets_date ON bets(user_id, created_at);

CREATE TABLE IF NOT EXISTS transactions (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL,
  bookmaker_id TEXT,
  type         TEXT NOT NULL,
  amount       REAL NOT NULL,
  note         TEXT,
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tx_user ON transactions(user_id);

CREATE TABLE IF NOT EXISTS cache (
  key        TEXT PRIMARY KEY,
  payload    TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
`);

// --- Migrações leves (adiciona colunas novas em bancos já existentes) ---
function ensureColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}
ensureColumn('bets', 'updated_at', 'TEXT');
ensureColumn('bets', 'settled_by', 'TEXT');
ensureColumn('bets', 'kelly_stake', 'REAL');
ensureColumn('bets', 'provider', 'TEXT');
ensureColumn('users', 'base_bankroll', 'REAL NOT NULL DEFAULT 0');

// --- Seed das casas globais ---
function seedBookmakers() {
  const count = db.prepare('SELECT COUNT(*) AS c FROM bookmakers WHERE user_id IS NULL').get().c;
  if (count > 0) return;
  const ins = db.prepare(
    `INSERT INTO bookmakers (id, user_id, name, color, accent, initials, logo_url, sort_order, created_at)
     VALUES (?, NULL, ?, ?, ?, ?, NULL, ?, ?)`
  );
  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    BOOKMAKER_SEED.forEach((b, i) => {
      ins.run(`bm_${i + 1}`, b.name, b.color, b.accent || '#FFFFFF', b.initials || b.name.slice(0, 2).toUpperCase(), i, now);
    });
  });
  tx();
}
seedBookmakers();

module.exports = db;
