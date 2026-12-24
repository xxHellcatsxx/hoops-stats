'use strict';
// Hoops: a small self-hosted app for kids' basketball box scores.
// No npm dependencies: Node's built-in http, crypto and sqlite modules only.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const store = require('./db');

const PORT = +(process.env.PORT || 8080);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const COOKIE_SECURE = /^(1|true|yes)$/i.test(process.env.COOKIE_SECURE || '');
const TRUST_PROXY = /^(1|true|yes)$/i.test(process.env.TRUST_PROXY || '');
const SESSION_DAYS = +(process.env.SESSION_DAYS || 30);
const SEED_SAMPLE = !/^(0|false|no)$/i.test(process.env.SEED_SAMPLE || 'true');
// Anyone can read the stats pages without signing in, unless PUBLIC_VIEW=false.
const PUBLIC_VIEW = !/^(0|false|no)$/i.test(process.env.PUBLIC_VIEW || 'true');
const PUBLIC = path.join(__dirname, 'public');
// The app's version, plain semver like 1.1.0. Bump it in app/VERSION (and package.json) for every change.
const VERSION = (() => { try { return fs.readFileSync(path.join(__dirname, 'VERSION'), 'utf8').trim(); } catch { return 'dev'; } })();
const COOKIE = COOKIE_SECURE ? '__Host-hoops_sid' : 'hoops_sid';

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = store.open(path.join(DATA_DIR, 'hoops.db'));

// ---------- first run ----------
(function firstRun() {
  const n = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  if (n === 0) {
    const u = (process.env.ADMIN_USERNAME || '').trim();
    const p = process.env.ADMIN_PASSWORD || '';
    if (!u || p.length < 10) {
      console.error('No users yet. Set ADMIN_USERNAME and ADMIN_PASSWORD (10+ characters) for the first start.');
      process.exit(1);
    }
    db.prepare('INSERT INTO users (username, display_name, pw_hash, role) VALUES (?,?,?,?)')
      .run(u, u, store.hashPassword(p), 'admin');
    console.log(`Created admin user "${u}". You can remove ADMIN_PASSWORD from the environment now.`);
    if (SEED_SAMPLE && db.prepare('SELECT COUNT(*) AS n FROM kids').get().n === 0) {
      store.seedSample(db);
      console.log('Loaded sample data (marked "sample"; remove it from the Manage page).');
    }
  }
})();

// ---------- helpers ----------
const ROLE_RANK = { viewer: 1, editor: 2, admin: 3 };
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');

function send(res, status, body, headers = {}) {
  const isJson = typeof body !== 'string' && !Buffer.isBuffer(body);
  const data = isJson ? JSON.stringify(body) : body;
  res.writeHead(status, {
    'Content-Type': isJson ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(data);
}

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  if (COOKIE_SECURE) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
}

function clientIp(req) {
  if (TRUST_PROXY) {
    const xf = req.headers['x-forwarded-for'];
    if (xf) return String(xf).split(',')[0].trim();
  }
  return req.socket.remoteAddress || '?';
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 1e6) { reject(new HttpError(413, 'Too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new HttpError(400, 'Bad JSON')); }
    });
    req.on('error', reject);
  });
}

function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('='); if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function sessionUser(req) {
  const tok = cookies(req)[COOKIE];
  if (!tok) return null;
  const row = db.prepare(`SELECT u.id, u.username, u.display_name, u.role, s.expires_at FROM sessions s
    JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`).get(sha256(tok));
  if (!row || row.expires_at < Date.now()) return null;
  return { id: row.id, username: row.username, display_name: row.display_name, role: row.role, tokenHash: sha256(tok) };
}

function setSessionCookie(res, token, maxAgeSec) {
  const parts = [`${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`];
  if (COOKIE_SECURE) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

// Login throttling: 8 failures per IP per 15 minutes, then wait.
const fails = new Map();
function throttled(ip) {
  const f = fails.get(ip); const now = Date.now();
  if (!f || now - f.first > 15 * 60e3) return false;
  return f.n >= 8;
}
function noteFail(ip) {
  const now = Date.now(); const f = fails.get(ip);
  if (!f || now - f.first > 15 * 60e3) fails.set(ip, { n: 1, first: now }); else f.n += 1;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, f] of fails) if (now - f.first > 15 * 60e3) fails.delete(k);
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
}, 10 * 60e3).unref();

// ---------- validation ----------
const str = (v, max = 120) => String(v ?? '').trim().slice(0, max);
const int = (v, lo = 0, hi = 999) => {
  if (v === '' || v === null || v === undefined) return 0;
  const n = Math.trunc(Number(v));
  if (!Number.isFinite(n) || n < lo || n > hi) throw new HttpError(400, `Number out of range: ${v}`);
  return n;
};
const optInt = (v, lo, hi) => (v === '' || v === null || v === undefined ? null : int(v, lo, hi));
const date = (v, required = true) => {
  const s = str(v, 10);
  if (!s && !required) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new HttpError(400, 'Dates must look like 2026-12-13');
  return s;
};
const color = v => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v) : '#e8590c');
const need = (v, what) => { if (!v) throw new HttpError(400, `${what} is required`); return v; };
const oneOf = (v, list, dflt) => (list.includes(v) ? v : dflt);
const exists = (table, id) => {
  if (!db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id)) throw new HttpError(400, `Unknown ${table.slice(0, -1)}`);
  return id;
};

const STAT_KEYS = ['minutes', 'fg2m', 'fg2a', 'fg3m', 'fg3a', 'ftm', 'fta', 'reb', 'ast', 'stl', 'blk', 'tov', 'pf'];
const TEAM_KINDS = ['School', 'Travel / AAU', 'Rec league', 'Camp', 'Other'];
const GAME_TYPES = ['Regular', 'Tournament', 'Playoff', 'Scrimmage'];

const entities = {
  kids: {
    cols: ['name', 'birth_year', 'color'],
    clean: b => ({ name: need(str(b.name, 60), 'Name'), birth_year: optInt(b.birth_year, 1990, 2100), color: color(b.color) }),
  },
  teams: {
    cols: ['name', 'kind', 'level'],
    clean: b => ({ name: need(str(b.name, 80), 'Team name'), kind: oneOf(b.kind, TEAM_KINDS, 'Other'), level: str(b.level, 60) }),
  },
  seasons: {
    cols: ['name', 'start_date', 'end_date'],
    clean: b => {
      const o = { name: need(str(b.name, 60), 'Season name'), start_date: date(b.start_date), end_date: date(b.end_date, false) };
      if (o.end_date && o.end_date < o.start_date) throw new HttpError(400, 'Season ends before it starts');
      return o;
    },
  },
  rosters: {
    cols: ['kid_id', 'team_id', 'season_id', 'jersey'],
    clean: b => ({ kid_id: exists('kids', int(b.kid_id, 1, 1e9)), team_id: exists('teams', int(b.team_id, 1, 1e9)),
      season_id: exists('seasons', int(b.season_id, 1, 1e9)), jersey: str(b.jersey, 6) }),
  },
  tournaments: {
    cols: ['name', 'team_id', 'season_id', 'start_date', 'end_date', 'location'],
    clean: b => {
      const o = { name: need(str(b.name, 80), 'Tournament name'), team_id: exists('teams', int(b.team_id, 1, 1e9)),
        season_id: exists('seasons', int(b.season_id, 1, 1e9)), start_date: date(b.start_date), end_date: date(b.end_date, false), location: str(b.location, 80) };
      if (o.end_date && o.end_date < o.start_date) throw new HttpError(400, 'The tournament ends before it starts');
      return o;
    },
  },
  games: {
    cols: ['kid_id', 'team_id', 'season_id', 'tournament_id', 'game_date', 'opponent', 'location', 'game_type', 'team_score', 'opp_score', 'started', 'notes', ...STAT_KEYS],
    clean: b => {
      const o = {
        kid_id: exists('kids', int(b.kid_id, 1, 1e9)), team_id: exists('teams', int(b.team_id, 1, 1e9)),
        season_id: exists('seasons', int(b.season_id, 1, 1e9)), game_date: date(b.game_date),
        opponent: str(b.opponent, 80), location: oneOf(b.location, ['home', 'away', 'neutral'], 'home'),
        game_type: oneOf(b.game_type, GAME_TYPES, 'Regular'),
        team_score: optInt(b.team_score, 0, 300), opp_score: optInt(b.opp_score, 0, 300),
        started: b.started ? 1 : 0, notes: str(b.notes, 500),
        tournament_id: optInt(b.tournament_id, 1, 1e9),
      };
      if (o.tournament_id) {
        // A game in a tournament plays for that tournament's team and season.
        const tr = db.prepare('SELECT team_id, season_id FROM tournaments WHERE id = ?').get(o.tournament_id);
        if (!tr) throw new HttpError(400, 'Unknown tournament');
        if (tr.team_id !== o.team_id || tr.season_id !== o.season_id) throw new HttpError(400, 'That tournament is for another team or season. Pick the same team and season, or another tournament.');
        if (o.game_type === 'Regular') o.game_type = 'Tournament';
      }
      // A page loaded before the rebounds change still sends offensive and defensive separately: add them up.
      if (b.reb == null && (b.oreb != null || b.dreb != null)) b = { ...b, reb: (+b.oreb || 0) + (+b.dreb || 0) };
      for (const k of STAT_KEYS) o[k] = int(b[k], 0, k === 'minutes' ? 90 : 200);
      for (const [m, a, label] of [['fg2m', 'fg2a', '2-pointers'], ['fg3m', 'fg3a', '3-pointers'], ['ftm', 'fta', 'Free throws']])
        if (o[m] > o[a]) throw new HttpError(400, `${label}: makes can't be more than attempts`);
      return o;
    },
  },
};

function insertRow(table, o, extra = {}) {
  const all = { ...o, ...extra };
  const keys = Object.keys(all);
  const r = db.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map(k => all[k]));
  return db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(r.lastInsertRowid);
}
function updateRow(table, id, o) {
  const keys = Object.keys(o);
  // An edited kid, team or season becomes real. A sample game stays sample, so "Remove sample data" still clears it.
  const extra = table === 'games' ? ", updated_at = datetime('now')" : ', sample = 0';
  const r = db.prepare(`UPDATE ${table} SET ${keys.map(k => `${k} = ?`).join(', ')}${extra} WHERE id = ?`).run(...keys.map(k => o[k]), id);
  if (!r.changes) throw new HttpError(404, 'Not found');
  return db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
}

function friendlyDbError(e) {
  const m = String(e.message || e);
  if (/FOREIGN KEY/i.test(m)) return new HttpError(409, 'Still in use by games or tournaments. Delete or move those first.');
  if (/UNIQUE/i.test(m)) return new HttpError(409, 'That already exists.');
  if (/CHECK constraint/i.test(m)) return new HttpError(400, 'Some numbers do not add up (makes more than attempts?)');
  return e;
}

function allData() {
  return {
    kids: db.prepare('SELECT * FROM kids ORDER BY name').all(),
    teams: db.prepare('SELECT * FROM teams ORDER BY name').all(),
    seasons: db.prepare('SELECT * FROM seasons ORDER BY start_date DESC').all(),
    rosters: db.prepare('SELECT * FROM rosters').all(),
    tournaments: db.prepare('SELECT * FROM tournaments ORDER BY start_date DESC, id DESC').all(),
    games: db.prepare('SELECT * FROM games ORDER BY game_date, id').all(),
  };
}

function csvEscape(v) {
  const s = v === null || v === undefined ? '' : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? "'" + s : s; // stop spreadsheet formula injection
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
function gamesCsv() {
  const rows = db.prepare(`SELECT g.*, k.name AS kid, t.name AS team, s.name AS season, tr.name AS tournament FROM games g
    JOIN kids k ON k.id = g.kid_id JOIN teams t ON t.id = g.team_id JOIN seasons s ON s.id = g.season_id
    LEFT JOIN tournaments tr ON tr.id = g.tournament_id
    ORDER BY k.name, g.game_date`).all();
  const cols = ['kid', 'season', 'team', 'game_date', 'opponent', 'location', 'game_type', 'tournament', 'team_score', 'opp_score', 'started',
    'minutes', 'pts', 'fg2m', 'fg2a', 'fg3m', 'fg3a', 'ftm', 'fta', 'reb', 'ast', 'stl', 'blk', 'tov', 'pf', 'notes'];
  const lines = [cols.join(',')];
  for (const r of rows) {
    r.pts = 2 * r.fg2m + 3 * r.fg3m + r.ftm;
    lines.push(cols.map(c => csvEscape(r[c])).join(','));
  }
  return lines.join('\n') + '\n';
}

// ---------- routes ----------
async function api(req, res, url) {
  const method = req.method;
  const p = url.pathname.replace(/\/+$/, '');

  // Cross-site request protection: every write must be same-origin JSON with our header.
  if (method !== 'GET' && method !== 'HEAD') {
    if (req.headers['x-hoops'] !== '1') throw new HttpError(403, 'Missing request header');
    const origin = req.headers.origin;
    if (origin) {
      const host = req.headers['x-forwarded-host'] && TRUST_PROXY ? req.headers['x-forwarded-host'] : req.headers.host;
      try { if (new URL(origin).host !== host) throw new Error(); } catch { throw new HttpError(403, 'Cross-site request blocked'); }
    }
  }

  if (p === '/api/health') return send(res, 200, { ok: true, version: VERSION });
  if (p === '/api/config' && method === 'GET') return send(res, 200, { public_view: PUBLIC_VIEW, version: VERSION });

  if (p === '/api/login' && method === 'POST') {
    const ip = clientIp(req);
    if (throttled(ip)) throw new HttpError(429, 'Too many tries. Wait 15 minutes and try again.');
    const b = await readJson(req);
    const u = db.prepare('SELECT * FROM users WHERE username = ?').get(str(b.username, 60));
    const ok = u ? store.verifyPassword(String(b.password || ''), u.pw_hash) : (store.verifyPassword('x', 'scrypt$16384$8$1$AAAA$AAAA'), false);
    if (!ok) { noteFail(ip); throw new HttpError(401, 'Wrong username or password'); }
    fails.delete(ip);
    const token = crypto.randomBytes(32).toString('base64url');
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)').run(sha256(token), u.id, Date.now() + SESSION_DAYS * 864e5);
    setSessionCookie(res, token, SESSION_DAYS * 86400);
    return send(res, 200, { id: u.id, username: u.username, display_name: u.display_name, role: u.role });
  }

  const user = sessionUser(req);
  if (!user) {
    // Visitors who aren't signed in can read the stats when public viewing is on, nothing else.
    if (PUBLIC_VIEW && p === '/api/data' && method === 'GET') {
      const d = allData();
      d.games = d.games.map(({ created_by: _c, ...g }) => g);
      return send(res, 200, d);
    }
    throw new HttpError(401, 'Please sign in');
  }
  const must = role => { if (ROLE_RANK[user.role] < ROLE_RANK[role]) throw new HttpError(403, 'Your account can only view stats'); };

  if (p === '/api/logout' && method === 'POST') {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(user.tokenHash);
    setSessionCookie(res, '', 0);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/me' && method === 'GET') {
    const { tokenHash: _t, ...me } = user; return send(res, 200, me);
  }
  if (p === '/api/password' && method === 'POST') {
    const b = await readJson(req);
    const row = db.prepare('SELECT pw_hash FROM users WHERE id = ?').get(user.id);
    if (!store.verifyPassword(String(b.current || ''), row.pw_hash)) throw new HttpError(400, 'Current password is wrong');
    if (String(b.next || '').length < 10) throw new HttpError(400, 'New password needs 10 or more characters');
    db.prepare('UPDATE users SET pw_hash = ? WHERE id = ?').run(store.hashPassword(String(b.next)), user.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(user.id, user.tokenHash);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/data' && method === 'GET') return send(res, 200, allData());
  if (p === '/api/export.csv' && method === 'GET') {
    return send(res, 200, gamesCsv(), { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="basketball-games.csv"' });
  }

  // ----- admin -----
  if (p === '/api/backup' && method === 'GET') {
    must('admin');
    const tmp = path.join(DATA_DIR, `backup-${Date.now()}.db`);
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    const buf = fs.readFileSync(tmp); fs.unlinkSync(tmp);
    const stamp = new Date().toISOString().slice(0, 10);
    return send(res, 200, buf, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="hoops-backup-${stamp}.db"` });
  }
  if (p === '/api/sample' && method === 'DELETE') { must('admin'); store.removeSample(db); return send(res, 200, { ok: true }); }
  if (p === '/api/sample' && method === 'POST') {
    must('admin');
    if (db.prepare('SELECT COUNT(*) AS n FROM kids WHERE sample = 1').get().n) throw new HttpError(409, 'Sample data is already loaded');
    store.seedSample(db); return send(res, 200, { ok: true });
  }
  if (p === '/api/users' && method === 'GET') {
    must('admin');
    return send(res, 200, db.prepare('SELECT id, username, display_name, role, created_at FROM users ORDER BY username').all());
  }
  if (p === '/api/users' && method === 'POST') {
    must('admin');
    const b = await readJson(req);
    const username = need(str(b.username, 40), 'Username');
    if (!/^[A-Za-z0-9._-]{2,40}$/.test(username)) throw new HttpError(400, 'Usernames use letters, numbers, dots, dashes or underscores');
    if (String(b.password || '').length < 10) throw new HttpError(400, 'Password needs 10 or more characters');
    try {
      const r = db.prepare('INSERT INTO users (username, display_name, pw_hash, role) VALUES (?,?,?,?)')
        .run(username, str(b.display_name, 60) || username, store.hashPassword(String(b.password)), oneOf(b.role, ['admin', 'editor', 'viewer'], 'viewer'));
      return send(res, 201, { id: Number(r.lastInsertRowid) });
    } catch (e) { throw friendlyDbError(e); }
  }
  let m = p.match(/^\/api\/users\/(\d+)$/);
  if (m) {
    must('admin');
    const id = +m[1];
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!target) throw new HttpError(404, 'Not found');
    const admins = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get().n;
    if (method === 'DELETE') {
      if (id === user.id) throw new HttpError(400, "You can't delete your own account");
      db.prepare('DELETE FROM users WHERE id = ?').run(id);
      return send(res, 200, { ok: true });
    }
    if (method === 'PUT') {
      const b = await readJson(req);
      const role = oneOf(b.role, ['admin', 'editor', 'viewer'], target.role);
      if (target.role === 'admin' && role !== 'admin' && admins <= 1) throw new HttpError(400, 'Keep at least one admin');
      db.prepare('UPDATE users SET role = ?, display_name = ? WHERE id = ?').run(role, str(b.display_name, 60) || target.display_name, id);
      if (b.password) {
        if (String(b.password).length < 10) throw new HttpError(400, 'Password needs 10 or more characters');
        db.prepare('UPDATE users SET pw_hash = ? WHERE id = ?').run(store.hashPassword(String(b.password)), id);
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
      }
      return send(res, 200, { ok: true });
    }
  }

  // ----- kids, teams, seasons, rosters, tournaments, games -----
  m = p.match(/^\/api\/(kids|teams|seasons|rosters|tournaments|games)(?:\/(\d+))?$/);
  if (m) {
    const [, table, idStr] = m; const ent = entities[table];
    if (method === 'GET' && !idStr) return send(res, 200, allData()[table]);
    must('editor');
    try {
      if (method === 'POST' && !idStr) {
        const o = ent.clean(await readJson(req));
        return send(res, 201, insertRow(table, o, table === 'games' ? { created_by: user.id } : {}));
      }
      if (method === 'PUT' && idStr) {
        let body = await readJson(req);
        if (table === 'games') {
          // Editing a past game: anything the page leaves out keeps its saved value, so a change to one number never wipes the rest.
          if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Bad JSON');
          const old = db.prepare('SELECT * FROM games WHERE id = ?').get(+idStr);
          if (!old) throw new HttpError(404, 'That game is no longer here');
          body = { ...old, ...(body.reb == null && (body.oreb != null || body.dreb != null) ? { reb: undefined } : {}), ...body };
        }
        if (table === 'tournaments') {
          // Moving a tournament to another team or season would leave its games behind, so ask for those games to move first.
          const o = ent.clean(body);
          const off = db.prepare('SELECT COUNT(*) AS n FROM games WHERE tournament_id = ? AND (team_id <> ? OR season_id <> ?)').get(+idStr, o.team_id, o.season_id).n;
          if (off) throw new HttpError(409, `This tournament has ${off} game${off === 1 ? '' : 's'} for its current team and season. Take them out of the tournament first, or keep the same team and season.`);
          return send(res, 200, updateRow(table, +idStr, o));
        }
        return send(res, 200, updateRow(table, +idStr, ent.clean(body)));
      }
      if (method === 'DELETE' && idStr) {
        const r = db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(+idStr);
        if (!r.changes) throw new HttpError(404, 'Not found');
        return send(res, 200, { ok: true });
      }
    } catch (e) { throw friendlyDbError(e); }
  }
  throw new HttpError(404, 'Not found');
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' };

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 404, 'Not found');
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, 'Not found');
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': rel === '/index.html' ? 'no-cache' : 'public, max-age=300' });
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  securityHeaders(res);
  let url;
  try { url = new URL(req.url, 'http://x'); } catch { return send(res, 400, 'Bad request'); }
  try {
    if (url.pathname.startsWith('/api/')) await api(req, res, url);
    else if (req.method === 'GET' || req.method === 'HEAD') serveStatic(req, res, url);
    else send(res, 405, 'Method not allowed');
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error(e);
    if (!res.headersSent) send(res, status, { error: status === 500 ? 'Something went wrong on the server' : e.message });
  }
});

server.listen(PORT, () => console.log(`Hoops ${VERSION} listening on :${PORT} (data in ${DATA_DIR}; public viewing ${PUBLIC_VIEW ? 'on' : 'off'})`));
const stop = () => { server.close(); try { db.close(); } catch {} process.exit(0); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
