'use strict';
const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SCHEMA = [
  // v1
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL DEFAULT '',
    pw_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin','editor','viewer')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE kids (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    birth_year INTEGER,
    color TEXT NOT NULL DEFAULT '#e8590c',
    sample INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE teams (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'School',
    level TEXT NOT NULL DEFAULT '',
    sample INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE seasons (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    start_date TEXT NOT NULL,
    end_date TEXT,
    sample INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE rosters (
    id INTEGER PRIMARY KEY,
    kid_id INTEGER NOT NULL REFERENCES kids(id) ON DELETE CASCADE,
    team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    season_id INTEGER NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    jersey TEXT NOT NULL DEFAULT '',
    sample INTEGER NOT NULL DEFAULT 0,
    UNIQUE (kid_id, team_id, season_id)
  );
  CREATE TABLE games (
    id INTEGER PRIMARY KEY,
    kid_id INTEGER NOT NULL REFERENCES kids(id) ON DELETE RESTRICT,
    team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE RESTRICT,
    season_id INTEGER NOT NULL REFERENCES seasons(id) ON DELETE RESTRICT,
    game_date TEXT NOT NULL,
    opponent TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT 'home' CHECK (location IN ('home','away','neutral')),
    game_type TEXT NOT NULL DEFAULT 'Regular',
    team_score INTEGER,
    opp_score INTEGER,
    started INTEGER NOT NULL DEFAULT 0,
    minutes INTEGER NOT NULL DEFAULT 0,
    fg2m INTEGER NOT NULL DEFAULT 0, fg2a INTEGER NOT NULL DEFAULT 0,
    fg3m INTEGER NOT NULL DEFAULT 0, fg3a INTEGER NOT NULL DEFAULT 0,
    ftm INTEGER NOT NULL DEFAULT 0,  fta INTEGER NOT NULL DEFAULT 0,
    oreb INTEGER NOT NULL DEFAULT 0, dreb INTEGER NOT NULL DEFAULT 0,
    ast INTEGER NOT NULL DEFAULT 0, stl INTEGER NOT NULL DEFAULT 0,
    blk INTEGER NOT NULL DEFAULT 0, tov INTEGER NOT NULL DEFAULT 0,
    pf INTEGER NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    sample INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (fg2m <= fg2a AND fg3m <= fg3a AND ftm <= fta)
  );
  CREATE INDEX games_kid ON games(kid_id, game_date);
  `,
  // v2: one rebounds number instead of offensive and defensive. Existing games keep their total.
  `
  ALTER TABLE games ADD COLUMN reb INTEGER NOT NULL DEFAULT 0;
  UPDATE games SET reb = oreb + dreb;
  ALTER TABLE games DROP COLUMN oreb;
  ALTER TABLE games DROP COLUMN dreb;
  `,
  // v3: tournaments. A tournament is a named group of games for one team in one season, with whatever dates it has.
  // Existing games keep everything they had and simply belong to no tournament until someone groups them.
  `
  CREATE TABLE tournaments (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE RESTRICT,
    season_id INTEGER NOT NULL REFERENCES seasons(id) ON DELETE RESTRICT,
    start_date TEXT NOT NULL,
    end_date TEXT,
    location TEXT NOT NULL DEFAULT '',
    sample INTEGER NOT NULL DEFAULT 0
  );
  ALTER TABLE games ADD COLUMN tournament_id INTEGER REFERENCES tournaments(id) ON DELETE SET NULL;
  CREATE INDEX games_tournament ON games(tournament_id);
  `,
];

function open(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  let v = db.prepare('PRAGMA user_version').get().user_version;
  if (v > 0 && v < SCHEMA.length) {
    // Keep a copy of the database as it was before an upgrade changes it.
    const copy = path.join(path.dirname(file), `hoops-before-v${SCHEMA.length}.db`);
    if (!fs.existsSync(copy)) db.exec(`VACUUM INTO '${copy.replace(/'/g, "''")}'`);
  }
  while (v < SCHEMA.length) {
    db.exec('BEGIN');
    try {
      db.exec(SCHEMA[v]);
      v += 1;
      db.exec(`PRAGMA user_version = ${v}`);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  return db;
}

// Passwords: scrypt with a random salt, stored as scrypt$N$r$p$salt$hash
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const N = 16384, r = 8, p = 1;
  const hash = crypto.scryptSync(pw, salt, 64, { N, r, p });
  return `scrypt$${N}$${r}$${p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}
function verifyPassword(pw, stored) {
  try {
    const [alg, N, r, p, salt, hash] = String(stored).split('$');
    if (alg !== 'scrypt') return false;
    const want = Buffer.from(hash, 'base64');
    const got = crypto.scryptSync(pw, Buffer.from(salt, 'base64'), want.length, { N: +N, r: +r, p: +p });
    return crypto.timingSafeEqual(want, got);
  } catch { return false; }
}

// Sample data, all marked sample = 1 so it can be removed in one step.
function seedSample(db) {
  const ins = (sql, ...a) => Number(db.prepare(sql).run(...a).lastInsertRowid);
  db.exec('BEGIN');
  try {
    const ava = ins(`INSERT INTO kids (name,birth_year,color,sample) VALUES (?,?,?,1)`, 'Ava (sample)', 2013, '#e8590c');
    const leo = ins(`INSERT INTO kids (name,birth_year,color,sample) VALUES (?,?,?,1)`, 'Leo (sample)', 2017, '#1d4ed8');
    const school = ins(`INSERT INTO teams (name,kind,level,sample) VALUES (?,?,?,1)`, 'Westbrook Middle', 'School', '7th grade girls');
    const travel = ins(`INSERT INTO teams (name,kind,level,sample) VALUES (?,?,?,1)`, 'Lady Hawks', 'Travel / AAU', '13U');
    const rec = ins(`INSERT INTO teams (name,kind,level,sample) VALUES (?,?,?,1)`, 'Rec league Blue', 'Rec league', '3rd–4th grade');
    const s1 = ins(`INSERT INTO seasons (name,start_date,end_date,sample) VALUES (?,?,?,1)`, '2025–26 winter', '2025-11-01', '2026-03-15');
    const s2 = ins(`INSERT INTO seasons (name,start_date,end_date,sample) VALUES (?,?,?,1)`, '2026 spring and summer', '2026-04-01', '2026-08-15');
    const s3 = ins(`INSERT INTO seasons (name,start_date,end_date,sample) VALUES (?,?,?,1)`, '2026–27 winter', '2026-11-01', '2027-03-15');
    const ros = (k, t, s, j) => ins(`INSERT INTO rosters (kid_id,team_id,season_id,jersey,sample) VALUES (?,?,?,?,1)`, k, t, s, j);
    ros(ava, school, s1, '12'); ros(ava, travel, s2, '12'); ros(ava, school, s3, '12'); ros(ava, travel, s3, '4'); ros(leo, rec, s3, '7');

    // deterministic pseudo-random so sample data is the same every time
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
    const ri = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
    const opps = ['Lincoln', 'Riverside', 'St. Mary', 'Oak Hill', 'Central', 'Eastview', 'Pine Ridge', 'Northgate', 'Lakeside', 'Summit'];
    const g = db.prepare(`INSERT INTO games (kid_id,team_id,season_id,game_date,opponent,location,game_type,team_score,opp_score,started,minutes,
      fg2m,fg2a,fg3m,fg3a,ftm,fta,reb,ast,stl,blk,tov,pf,notes,sample)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)`);
    const addGames = (kid, team, season, dates, skill) => dates.forEach((d, i) => {
      const fg2a = ri(4, 9) + skill, fg2m = Math.min(fg2a, ri(1, 4) + Math.floor(skill / 2));
      const fg3a = skill > 0 ? ri(0, 4) : ri(0, 1), fg3m = Math.min(fg3a, ri(0, 2));
      const fta = ri(0, 6), ftm = Math.min(fta, ri(0, 5));
      const ts = ri(28, 52), os = ri(26, 50);
      g.run(kid, team, season, d, opps[(i + team) % opps.length], ['home', 'away', 'neutral'][i % 3], i === dates.length - 1 && skill > 1 ? 'Playoff' : 'Regular',
        ts, os, skill > 0 ? 1 : 0, ri(10, 24), fg2m, fg2a, fg3m, fg3a, ftm, fta, ri(1, 8), ri(0, 5), ri(0, 4), ri(0, 2), ri(0, 4), ri(0, 4), '');
    });
    addGames(ava, school, s1, ['2025-12-02', '2025-12-09', '2025-12-16', '2026-01-08', '2026-01-15', '2026-01-27', '2026-02-05', '2026-02-19'], 1);
    addGames(ava, travel, s2, ['2026-04-25', '2026-04-26', '2026-05-16', '2026-06-06', '2026-06-07', '2026-07-11'], 2);
    addGames(ava, school, s3, ['2026-12-01', '2026-12-04', '2026-12-08', '2026-12-11'], 2);
    addGames(ava, travel, s3, ['2026-11-15', '2026-12-06'], 2);
    addGames(leo, rec, s3, ['2026-11-21', '2026-12-05', '2026-12-12'], 0);
    // Two sample tournaments for the travel team, with their games grouped under them.
    const tour = (name, s, e, where, dates) => {
      const id = ins(`INSERT INTO tournaments (name,team_id,season_id,start_date,end_date,location,sample) VALUES (?,?,?,?,?,?,1)`, name, travel, s2, s, e, where);
      for (const d of dates) db.prepare(`UPDATE games SET tournament_id = ?, game_type = 'Tournament' WHERE kid_id = ? AND team_id = ? AND game_date = ?`).run(id, ava, travel, d);
    };
    tour('Spring Shootout', '2026-04-25', '2026-04-26', 'Hoop City Fieldhouse', ['2026-04-25', '2026-04-26']);
    tour('Summer Classic', '2026-06-05', '2026-06-07', 'Riverside Sports Complex', ['2026-06-06', '2026-06-07']);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

function removeSample(db) {
  db.exec('BEGIN');
  try {
    for (const t of ['games', 'tournaments', 'rosters', 'seasons', 'teams', 'kids']) db.exec(`DELETE FROM ${t} WHERE sample = 1`);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

module.exports = { SCHEMA, open, hashPassword, verifyPassword, seedSample, removeSample };
