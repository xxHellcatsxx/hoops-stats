// End-to-end check of the API. Run: node test/smoke.mjs  (starts its own server on a temp data folder)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

async function startServer(extra = {}, dir = mkdtempSync(join(tmpdir(), 'hoops-'))) {
  const port = 18080 + Math.floor(Math.random() * 1000);
  const proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'app/server.js'], {
    env: { ...process.env, PUBLIC_VIEW: '', PORT: String(port), DATA_DIR: dir, ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'correct-horse-1', ...extra }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise(r => proc.stdout.on('data', d => { if (String(d).includes('listening')) r(); }));
  return { proc, dir, base: `http://127.0.0.1:${port}`, stop() { proc.kill(); rmSync(dir, { recursive: true, force: true }); } };
}
const main = await startServer();
const base = main.base;
const jar = {};
async function call(path, { method = 'GET', body, who = 'admin', header = true } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (header) headers['X-Hoops'] = '1';
  if (jar[who]) headers.Cookie = jar[who];
  const r = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = r.headers.get('set-cookie'); if (sc) jar[who] = sc.split(';')[0];
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, data: ct.includes('json') ? await r.json() : await r.text() };
}
let ok = 0; const t = (name, fn) => fn().then(() => { ok++; console.log('ok  ', name); });
try {
  await t('visitors can read stats by default', async () => {
    assert.equal((await call('/api/config')).data.public_view, true);
    const r = await call('/api/data', { who: 'guest' }); assert.equal(r.status, 200); assert.equal(r.data.kids.length, 2);
    assert.ok(r.data.games.every(g => !('created_by' in g)));
  });
  await t('version is plain semver, matches package.json and is shown', async () => {
    const { readFileSync } = await import('node:fs');
    const v = readFileSync(new URL('../app/VERSION', import.meta.url), 'utf8').trim();
    assert.match(v, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
    assert.equal(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version, v);
    assert.equal((await call('/api/config')).data.version, v);
    assert.equal((await call('/api/health')).data.version, v);
    assert.ok((await (await fetch(base + '/')).text()).includes('id="foot"'));
  });
  await t('visitors cannot change anything', async () => {
    assert.equal((await call('/api/me', { who: 'guest' })).status, 401);
    assert.equal((await call('/api/kids', { method: 'POST', who: 'guest', body: { name: 'x' } })).status, 401);
    assert.equal((await call('/api/games/1', { method: 'DELETE', who: 'guest' })).status, 401);
    assert.equal((await call('/api/users', { who: 'guest' })).status, 401);
    assert.equal((await call('/api/export.csv', { who: 'guest' })).status, 401);
    assert.equal((await call('/api/backup', { who: 'guest' })).status, 401);
  });
  await t('wrong password refused', async () => assert.equal((await call('/api/login', { method: 'POST', body: { username: 'admin', password: 'nope' }, who: 'x' })).status, 401));
  await t('write without header refused', async () => assert.equal((await call('/api/login', { method: 'POST', body: {}, header: false })).status, 403));
  await t('admin login', async () => assert.equal((await call('/api/login', { method: 'POST', body: { username: 'admin', password: 'correct-horse-1' } })).status, 200));
  let data;
  await t('sample data loaded', async () => { data = (await call('/api/data')).data; assert.equal(data.kids.length, 2); assert.ok(data.games.length >= 20); });
  await t('sample makes <= attempts', async () => { for (const g of data.games) { assert.ok(g.fg2m <= g.fg2a && g.fg3m <= g.fg3a && g.ftm <= g.fta); } });
  let kid, team, season;
  await t('add kid, team, season, roster', async () => {
    kid = (await call('/api/kids', { method: 'POST', body: { name: 'Real Kid', color: '#123456' } })).data;
    team = (await call('/api/teams', { method: 'POST', body: { name: 'Varsity', kind: 'School' } })).data;
    season = (await call('/api/seasons', { method: 'POST', body: { name: '2026–27', start_date: '2026-11-01', end_date: '2027-03-01' } })).data;
    const r = await call('/api/rosters', { method: 'POST', body: { kid_id: kid.id, team_id: team.id, season_id: season.id, jersey: '3' } });
    assert.equal(r.status, 201);
  });
  await t('bad season dates refused', async () => assert.equal((await call('/api/seasons', { method: 'POST', body: { name: 'x', start_date: '2026-11-01', end_date: '2026-01-01' } })).status, 400));
  await t('makes > attempts refused', async () => assert.equal((await call('/api/games', { method: 'POST', body: { kid_id: kid.id, team_id: team.id, season_id: season.id, game_date: '2026-12-10', fg2m: 3, fg2a: 2 } })).status, 400));
  let game;
  await t('add game', async () => {
    const r = await call('/api/games', { method: 'POST', body: { kid_id: kid.id, team_id: team.id, season_id: season.id, game_date: '2026-12-10', opponent: 'Rivals', fg2m: 3, fg2a: 7, fg3m: 1, fg3a: 4, ftm: 2, fta: 2, reb: 5, ast: 2, pf: 3, started: true, team_score: 40, opp_score: 33 } });
    assert.equal(r.status, 201); game = r.data; assert.equal(game.started, 1);
  });
  await t('edit game', async () => {
    const r = await call(`/api/games/${game.id}`, { method: 'PUT', body: { ...game, ftm: 1 } });
    assert.equal(r.status, 200); assert.equal(r.data.ftm, 1);
  });
  await t('edit a past game: details and stats change and are saved', async () => {
    const r = await call(`/api/games/${game.id}`, { method: 'PUT', body: { ...game, ftm: 1, game_date: '2026-12-09', opponent: 'Rivals', location: 'away', game_type: 'Tournament', team_score: 41, opp_score: 44, reb: 7, notes: 'Scorebook fixed' } });
    assert.equal(r.status, 200);
    const saved = (await call('/api/data')).data.games.find(g => g.id === game.id);
    for (const [k, v] of Object.entries({ game_date: '2026-12-09', location: 'away', game_type: 'Tournament', team_score: 41, opp_score: 44, reb: 7, ftm: 1, fg2m: 3, notes: 'Scorebook fixed' })) assert.equal(saved[k], v, k);
    assert.equal(saved.created_by, game.created_by);
    game = saved;
  });
  await t('editing one number keeps everything else', async () => {
    const r = await call(`/api/games/${game.id}`, { method: 'PUT', body: { ast: 4 } });
    assert.equal(r.status, 200); assert.equal(r.data.ast, 4);
    for (const k of ['game_date', 'opponent', 'team_score', 'fg2m', 'fg2a', 'fg3m', 'ftm', 'reb', 'started', 'notes']) assert.equal(r.data[k], game[k], k);
    game = r.data;
  });
  await t('a bad edit is refused and the game is unchanged', async () => {
    assert.equal((await call(`/api/games/${game.id}`, { method: 'PUT', body: { fg3m: 9 } })).status, 400);
    assert.equal((await call(`/api/games/${game.id}`, { method: 'PUT', body: { game_date: 'yesterday' } })).status, 400);
    assert.equal((await call(`/api/games/${game.id}`, { method: 'PUT', body: null })).status, 400);
    const saved = (await call('/api/data')).data.games.find(g => g.id === game.id);
    assert.equal(saved.fg3m, game.fg3m); assert.equal(saved.game_date, game.game_date);
  });
  await t('editing a game that is gone says so', async () => assert.equal((await call('/api/games/999999', { method: 'PUT', body: { ast: 1 } })).status, 404));
  await t('visitors cannot edit games', async () => {
    assert.equal((await call(`/api/games/${game.id}`, { method: 'PUT', who: 'guest', body: { ast: 0 } })).status, 401);
    assert.equal((await call('/api/data')).data.games.find(g => g.id === game.id).ast, 4);
  });
  await t('editing a sample game keeps it removable with the sample data', async () => {
    const sg = data.games.find(g => g.sample);
    const r = await call(`/api/games/${sg.id}`, { method: 'PUT', body: { ...sg, notes: 'tried editing' } });
    assert.equal(r.status, 200); assert.equal(r.data.sample, 1); assert.equal(r.data.notes, 'tried editing');
  });
  await t('csv export has points', async () => {
    const r = await call('/api/export.csv'); assert.equal(r.status, 200);
    const row = r.data.split('\n').find(l => l.includes('Rivals')); assert.ok(row.split(',').includes('10')); // 2*3+3*1+1
  });
  await t('cannot delete kid with games', async () => assert.equal((await call(`/api/kids/${kid.id}`, { method: 'DELETE' })).status, 409));
  await t('add editor and viewer', async () => {
    assert.equal((await call('/api/users', { method: 'POST', body: { username: 'mom', password: 'longpassword1', role: 'editor' } })).status, 201);
    assert.equal((await call('/api/users', { method: 'POST', body: { username: 'grandpa', password: 'longpassword2', role: 'viewer' } })).status, 201);
  });
  await t('editor can add games, not users', async () => {
    await call('/api/login', { method: 'POST', body: { username: 'MOM', password: 'longpassword1' }, who: 'mom' });
    assert.equal((await call('/api/games', { method: 'POST', who: 'mom', body: { kid_id: kid.id, team_id: team.id, season_id: season.id, game_date: '2026-12-12' } })).status, 201);
    assert.equal((await call('/api/users', { who: 'mom' })).status, 403);
  });
  await t('editor can fix a game someone else entered', async () => {
    const r = await call(`/api/games/${game.id}`, { method: 'PUT', who: 'mom', body: { stl: 2 } });
    assert.equal(r.status, 200); assert.equal(r.data.stl, 2); assert.equal(r.data.ast, 4);
    game = r.data;
  });
  await t('viewer is read-only', async () => {
    await call('/api/login', { method: 'POST', body: { username: 'grandpa', password: 'longpassword2' }, who: 'gp' });
    assert.equal((await call('/api/data', { who: 'gp' })).status, 200);
    assert.equal((await call('/api/games', { method: 'POST', who: 'gp', body: {} })).status, 403);
    assert.equal((await call(`/api/games/${game.id}`, { method: 'PUT', who: 'gp', body: { ast: 0 } })).status, 403);
  });
  await t('cross-site origin blocked', async () => {
    const r = await fetch(base + '/api/kids', { method: 'POST', headers: { 'X-Hoops': '1', 'Content-Type': 'application/json', Origin: 'https://evil.example', Cookie: jar.admin }, body: '{"name":"x"}' });
    assert.equal(r.status, 403);
  });
  await t('remove sample keeps real data', async () => {
    await call('/api/sample', { method: 'DELETE' });
    const d = (await call('/api/data')).data;
    assert.deepEqual(d.kids.map(k => k.name), ['Real Kid']); assert.equal(d.games.length, 2);
  });
  await t('backup downloads', async () => { const r = await call('/api/backup'); assert.equal(r.status, 200); assert.ok(r.data.startsWith('SQLite format 3')); });
  await t('static files and headers', async () => {
    const r = await fetch(base + '/'); assert.equal(r.status, 200); assert.ok(r.headers.get('content-security-policy'));
    assert.equal((await fetch(base + '/../app/server.js')).status, 404);
  });
  await t('login throttled after repeated failures', async () => {
    let last; for (let i = 0; i < 10; i++) last = await call('/api/login', { method: 'POST', body: { username: 'admin', password: 'bad' }, who: 'z' });
    assert.equal(last.status, 429);
  });
  await t('PUBLIC_VIEW=false needs a sign-in', async () => {
    const priv = await startServer({ PUBLIC_VIEW: 'false' });
    try {
      assert.equal((await (await fetch(priv.base + '/api/config')).json()).public_view, false);
      assert.equal((await fetch(priv.base + '/api/data')).status, 401);
    } finally { priv.stop(); }
  });
  await t('old games keep their rebounds after the upgrade', async () => {
    // A database from before rebounds were combined, with offensive and defensive kept apart.
    const { SCHEMA } = createRequire(import.meta.url)('../app/db.js');
    const dir = mkdtempSync(join(tmpdir(), 'hoops-'));
    const old = new DatabaseSync(join(dir, 'hoops.db'));
    old.exec(SCHEMA[0]); old.exec('PRAGMA user_version = 1');
    old.exec(`INSERT INTO kids (id, name) VALUES (1, 'Kid'); INSERT INTO teams (id, name) VALUES (1, 'Team');
      INSERT INTO seasons (id, name, start_date) VALUES (1, 'Season', '2026-11-01');
      INSERT INTO games (kid_id, team_id, season_id, game_date, oreb, dreb) VALUES (1, 1, 1, '2026-12-01', 2, 3)`);
    old.close();
    const up = await startServer({ SEED_SAMPLE: 'false' }, dir);
    try {
      const d = await (await fetch(up.base + '/api/data')).json();
      assert.equal(d.games[0].reb, 5); assert.ok(!('oreb' in d.games[0]));
      assert.ok(existsSync(join(dir, `hoops-before-v${SCHEMA.length}.db`)));
    } finally { up.stop(); }
  });
  await t('older page editing with offensive and defensive gets the total', async () => {
    const r = await call(`/api/games/${game.id}`, { method: 'PUT', body: { oreb: 2, dreb: 2 } });
    assert.equal(r.status, 200); assert.equal(r.data.reb, 4); assert.equal(r.data.stl, 2);
  });
  await t('front-end has the games list and edit form', async () => {
    const js = await (await fetch(base + '/app.js')).text();
    assert.ok(js.includes('function renderGames') && js.includes('data-open-game') && js.includes("method: 'PUT'"));
  });
  await t('personal bests: career highs and firsts', async () => {
    const { personalBests } = createRequire(import.meta.url)('../app/public/stats.js');
    const G = (id, date, o) => ({ id, game_date: date, fg2m: 0, fg2a: 0, fg3m: 0, fg3a: 0, ftm: 0, fta: 0, reb: 0, ast: 0, stl: 0, blk: 0, ...o });
    const games = [
      G(4, '2026-12-20', { fg2m: 3, fg2a: 6, fg3m: 2, fg3a: 3 }),          // 12 pts, 2 threes
      G(1, '2026-12-01', { fg2m: 2, fg2a: 5, reb: 3 }),                     // 4 pts, first game
      G(2, '2026-12-05', { fg2m: 5, fg2a: 9, reb: 10, ast: 1 }),            // 10 pts + 10 reb
      G(3, '2026-12-10', { fg2m: 1, fg2a: 4, fg3m: 1, fg3a: 2, ftm: 3, fta: 4 }), // 8 pts, first three
    ];
    const pb = personalBests(games);
    const labels = id => (pb.byGame.get(id) || []).map(m => m.label);
    assert.deepEqual(labels(1), ['First points']);
    assert.deepEqual(labels(2), ['Career high: 10 points', 'Career high: 10 rebounds', 'First 10-point game', 'First double-double']);
    assert.deepEqual(labels(3), ['First 3-pointer']);
    assert.deepEqual(labels(4), ['Career high: 12 points', 'Career high: 2 3-pointers']);
    assert.equal(pb.highs.pts.value, 12); assert.equal(pb.highs.pts.game.id, 4);
    assert.equal(pb.highs.reb.game.id, 2); assert.ok(!pb.highs.stl);
    assert.deepEqual(pb.firsts.map(f => f.game.id), [1, 2, 2, 3]);
  });
  await t('season summary: record, averages, best games and bests set', async () => {
    const { seasonSummary } = createRequire(import.meta.url)('../app/public/stats.js');
    const G = (id, season, date, pts2, o = {}) => ({ id, season_id: season, game_date: date, fg2m: pts2, fg2a: pts2 + 2, fg3m: 0, fg3a: 0, ftm: 0, fta: 0, reb: 2, ast: 1, stl: 0, blk: 0, minutes: 20, started: 1, ...o });
    const last = [G(1, 1, '2025-12-01', 4, { team_score: 30, opp_score: 20 }), G(2, 1, '2026-01-01', 6, { team_score: 20, opp_score: 25 })];
    const now = [G(3, 2, '2026-12-01', 3, { team_score: 40, opp_score: 30 }), G(4, 2, '2026-12-08', 8, { team_score: 33, opp_score: 33 }), G(5, 2, '2026-12-15', 5)];
    const sm = seasonSummary(now, [...last, ...now]);
    assert.equal(sm.gp, 3); assert.deepEqual(sm.record, { w: 1, l: 0, t: 1 });
    assert.equal(sm.avg.pts, 10.7); assert.equal(sm.avg.reb, 2); assert.equal(sm.totals.pts, 32);
    assert.equal(sm.pct.fg, 72.7); assert.equal(sm.pct.fg3, null);
    assert.deepEqual(sm.topGames.map(g => g.id), [4, 5, 3]);
    assert.equal(sm.seasonHighs.pts.value, 16); assert.equal(sm.seasonHighs.pts.game.id, 4);
    // Game 4's 16 points beat last season's best (12), so it's a career high set this season. The first 10-point game was last season.
    assert.deepEqual(sm.set.map(m => [m.game.id, m.label]), [[4, 'Career high: 16 points']]);
    assert.equal(sm.careerHighsInSeason.pts.game.id, 4); assert.ok(!sm.careerHighsInSeason.reb);
  });
  await t('front-end has personal bests and the season summary', async () => {
    assert.ok((await (await fetch(base + '/')).text()).includes('<script src="stats.js">'));
    const r = await fetch(base + '/stats.js'); assert.equal(r.status, 200);
    const js = await (await fetch(base + '/app.js')).text();
    assert.ok(js.includes('function renderSummary') && js.includes('function bestsCard') && js.includes('window.print()'));
  });
  await t('tournaments: sample ones load with their games grouped, and go with the sample data', async () => {
    assert.deepEqual((await call('/api/data')).data.tournaments, []);
    assert.equal((await call('/api/sample', { method: 'POST' })).status, 200);
    const d = (await call('/api/data', { who: 'guest' })).data;
    assert.equal(d.tournaments.length, 2);
    const ss = d.tournaments.find(x => x.name === 'Spring Shootout');
    const gs = d.games.filter(g => g.tournament_id === ss.id);
    assert.equal(gs.length, 2); assert.ok(gs.every(g => g.game_type === 'Tournament' && g.team_id === ss.team_id && g.season_id === ss.season_id));
    assert.equal((await call('/api/sample', { method: 'DELETE' })).status, 200);
    const after = (await call('/api/data')).data;
    assert.deepEqual(after.tournaments, []); assert.deepEqual(after.kids.map(k => k.name), ['Real Kid']);
  });
  let tour;
  await t('tournaments: add one, put a game in it, record and averages add up', async () => {
    const bad = await call('/api/tournaments', { method: 'POST', body: { name: 'X', team_id: team.id, season_id: season.id, start_date: '2026-12-20', end_date: '2026-12-19' } });
    assert.equal(bad.status, 400);
    assert.equal((await call('/api/tournaments', { method: 'POST', body: { team_id: team.id, season_id: season.id, start_date: '2026-12-20' } })).status, 400);
    const r = await call('/api/tournaments', { method: 'POST', body: { name: 'Holiday Classic', team_id: team.id, season_id: season.id, start_date: '2026-12-20', end_date: '2026-12-23', location: 'Rec Center' } });
    assert.equal(r.status, 201); tour = r.data;
    // A Tuesday game counts as much as a weekend one: dates are whatever the tournament has.
    const g1 = await call('/api/games', { method: 'POST', body: { kid_id: kid.id, team_id: team.id, season_id: season.id, tournament_id: tour.id, game_date: '2026-12-22', fg2m: 4, fg2a: 8, reb: 6, team_score: 50, opp_score: 40 } });
    assert.equal(g1.status, 201); assert.equal(g1.data.tournament_id, tour.id); assert.equal(g1.data.game_type, 'Tournament');
    const g2 = await call('/api/games', { method: 'POST', body: { kid_id: kid.id, team_id: team.id, season_id: season.id, tournament_id: tour.id, game_type: 'Playoff', game_date: '2026-12-23', fg2m: 1, fg2a: 5, ftm: 2, fta: 2, reb: 2, team_score: 30, opp_score: 35 } });
    assert.equal(g2.data.game_type, 'Playoff');
    const { byTournament } = createRequire(import.meta.url)('../app/public/stats.js');
    const d = (await call('/api/data')).data;
    const row = byTournament(d.games.filter(g => g.kid_id === kid.id)).find(x => x.tournament_id === tour.id);
    assert.equal(row.gp, 2); assert.deepEqual(row.record, { w: 1, l: 1, t: 0 });
    assert.equal(row.avg.pts, 6); assert.equal(row.avg.reb, 4); assert.equal(row.first, '2026-12-22'); assert.equal(row.last, '2026-12-23');
  });
  await t('tournaments: a game for another team or season is refused', async () => {
    const other = (await call('/api/teams', { method: 'POST', body: { name: 'AAU', kind: 'Travel / AAU' } })).data;
    const r = await call('/api/games', { method: 'POST', body: { kid_id: kid.id, team_id: other.id, season_id: season.id, tournament_id: tour.id, game_date: '2026-12-22' } });
    assert.equal(r.status, 400);
    assert.equal((await call('/api/games', { method: 'POST', body: { kid_id: kid.id, team_id: team.id, season_id: season.id, tournament_id: 999999, game_date: '2026-12-22' } })).status, 400);
    // Moving the tournament to another team would strand its games.
    const mv = await call(`/api/tournaments/${tour.id}`, { method: 'PUT', body: { ...tour, team_id: other.id } });
    assert.equal(mv.status, 409);
    assert.equal((await call(`/api/teams/${other.id}`, { method: 'DELETE' })).status, 200);
  });
  await t('tournaments: an existing game can be added, and editing other fields keeps it in', async () => {
    let r = await call(`/api/games/${game.id}`, { method: 'PUT', body: { tournament_id: tour.id } });
    assert.equal(r.status, 200); assert.equal(r.data.tournament_id, tour.id); assert.equal(r.data.ast, game.ast);
    r = await call(`/api/games/${game.id}`, { method: 'PUT', body: { ast: game.ast + 1 } });
    assert.equal(r.data.tournament_id, tour.id); assert.equal(r.data.ast, game.ast + 1);
    r = await call(`/api/games/${game.id}`, { method: 'PUT', body: { ast: game.ast, tournament_id: '' } });
    assert.equal(r.data.tournament_id, null);
    game = r.data;
    const csv = (await call('/api/export.csv')).data;
    assert.ok(csv.split('\n')[0].includes('tournament')); assert.ok(csv.includes('Holiday Classic'));
  });
  await t('tournaments: deleting one keeps its games and their stats', async () => {
    const before = (await call('/api/data')).data.games.filter(g => g.tournament_id === tour.id);
    assert.ok(before.length >= 2);
    assert.equal((await call(`/api/tournaments/${tour.id}`, { method: 'DELETE' })).status, 200);
    const after = (await call('/api/data')).data.games;
    for (const g of before) { const a = after.find(x => x.id === g.id); assert.ok(a); assert.equal(a.tournament_id, null); assert.equal(a.fg2m, g.fg2m); assert.equal(a.game_type, g.game_type); }
  });
  await t('tournaments: viewers and visitors cannot add one', async () => {
    assert.equal((await call('/api/tournaments', { method: 'POST', who: 'gp', body: { name: 'X', team_id: team.id, season_id: season.id, start_date: '2026-12-20' } })).status, 403);
    assert.equal((await call('/api/tournaments', { method: 'POST', who: 'guest', body: { name: 'X', team_id: team.id, season_id: season.id, start_date: '2026-12-20' } })).status, 401);
  });
  await t('upgrade from 1.1: every game and stat stays, no game is put in a tournament', async () => {
    const { SCHEMA } = createRequire(import.meta.url)('../app/db.js');
    const dir = mkdtempSync(join(tmpdir(), 'hoops-'));
    const old = new DatabaseSync(join(dir, 'hoops.db'));
    old.exec(SCHEMA[0]); old.exec(SCHEMA[1]); old.exec('PRAGMA user_version = 2');
    old.exec(`INSERT INTO kids (id, name) VALUES (1, 'Kid'); INSERT INTO teams (id, name) VALUES (1, 'Team');
      INSERT INTO seasons (id, name, start_date) VALUES (1, 'Season', '2026-11-01');
      INSERT INTO games (kid_id, team_id, season_id, game_date, game_type, fg2m, fg2a, reb, notes) VALUES (1, 1, 1, '2026-12-01', 'Tournament', 3, 6, 4, 'kept'), (1, 1, 1, '2026-12-03', 'Regular', 1, 2, 1, '')`);
    old.close();
    const up = await startServer({ SEED_SAMPLE: 'false' }, dir);
    try {
      const d = await (await fetch(up.base + '/api/data')).json();
      assert.equal(d.games.length, 2); assert.deepEqual(d.tournaments, []);
      const g = d.games[0];
      assert.equal(g.game_type, 'Tournament'); assert.equal(g.tournament_id, null); assert.equal(g.fg2m, 3); assert.equal(g.reb, 4); assert.equal(g.notes, 'kept');
      assert.ok(existsSync(join(dir, `hoops-before-v${SCHEMA.length}.db`)));
    } finally { up.stop(); }
  });
  await t('front-end has tournaments', async () => {
    const js = await (await fetch(base + '/app.js')).text();
    assert.ok(js.includes('function renderTournament') && js.includes('function tournamentsCard') && js.includes('name="tournament_id"') && js.includes("'/api/tournaments'"));
  });
  await t('older page sending offensive and defensive gets the total', async () => {
    const r = await call('/api/games', { method: 'POST', body: { kid_id: kid.id, team_id: team.id, season_id: season.id, game_date: '2026-12-13', oreb: 1, dreb: 2 } });
    assert.equal(r.status, 201); assert.equal(r.data.reb, 3);
  });
  console.log(`\n${ok} checks passed`);
} catch (e) { console.error('FAIL', e); process.exitCode = 1; }
finally { main.stop(); }
