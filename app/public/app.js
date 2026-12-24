'use strict';
{
// ---------- small helpers ----------
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const fmtDate = (s, long) => {
  if (!s) return '';
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, long ? { month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' });
};
const local = {
  get(k, d) { try { const v = localStorage.getItem('hoops.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('hoops.' + k, JSON.stringify(v)); } catch { /* private mode */ } },
  del(k) { try { localStorage.removeItem('hoops.' + k); } catch { /* ignore */ } },
};

let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 2600);
}
function confirmBox(text, yes = 'Delete') {
  return new Promise(resolve => {
    $('#modalText').textContent = text; $('#modalYes').textContent = yes; $('#modal').hidden = false; $('#modalNo').focus();
    const done = v => { $('#modal').hidden = true; $('#modalYes').onclick = $('#modalNo').onclick = null; resolve(v); };
    $('#modalYes').onclick = () => done(true); $('#modalNo').onclick = () => done(false);
  });
}

async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET', headers: { 'X-Hoops': '1' }, credentials: 'same-origin' };
  if (opts.body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
  const r = await fetch(path, init);
  if (r.status === 401 && path !== '/api/login') {
    // Signed out or the sign-in ran out: back to the public view if there is one, or the sign-in form.
    me = PUBLIC ? GUEST : null;
    if (PUBLIC) { location.hash = '#stats'; render(); } else renderLogin();
    throw new Error('Please sign in');
  }
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json() : await r.text();
  if (!r.ok) throw new Error((data && data.error) || `Request failed (${r.status})`);
  return data;
}

// ---------- state ----------
let me = null;
let PUBLIC = false;
const GUEST = { id: 0, username: '', display_name: 'Visitor', role: 'guest', guest: true };
const D = { kids: [], teams: [], seasons: [], rosters: [], tournaments: [], games: [] };
const U = Object.assign({ kid: null, season: 'all', team: 'all', tour: 'all', stat: 'pts', mode: 'avg', gKid: 'all', gSeason: 'all', gFind: '' }, local.get('ui', {}));
const saveUI = () => local.set('ui', U);
const byId = (list, id) => D[list].find(x => x.id === +id);
const RANK = { guest: 0, viewer: 1, editor: 2, admin: 3 };
const can = role => !!me && RANK[me.role] >= RANK[role];

async function load() {
  Object.assign(D, await api('/api/data'));
  if (!D.kids.some(k => k.id === U.kid)) U.kid = D.kids[0] ? D.kids[0].id : null;
}

// ---------- stat math ----------
// FG (field goals) = 2-pointers + 3-pointers. Points = 2 x 2PM + 3 x 3PM + FTM.
// The math lives in stats.js so the tests can check it too.
const { line, total, result, personalBests, seasonSummary, groupSummary, byTournament, isTournamentGame, BEST_STATS } = window.HoopsStats;
const SHORT = { pts: 'PTS', reb: 'REB', ast: 'AST', stl: 'STL', blk: 'BLK', fg3m: '3PT' };
const STATNAME = Object.fromEntries(BEST_STATS.map(([k, n]) => [k, n[0].toUpperCase() + n.slice(1)]));
const pct = (m, a) => (a ? (100 * m / a).toFixed(1) : '–');
// A tournament's dates: one day, or first to last day.
const fmtRange = x => (x ? `${fmtDate(x.start_date, true)}${x.end_date && x.end_date !== x.start_date ? ' to ' + fmtDate(x.end_date, true) : ''}` : '');
const recText = r => (r.w + r.l + r.t ? `${r.w}-${r.l}${r.t ? '-' + r.t : ''}` : '');
const per = (t, k) => (t.gp ? (t[k] / t.gp).toFixed(1) : '–');

const TREND = {
  pts: ['Points', l => l.pts], reb: ['Rebounds', l => l.reb], ast: ['Assists', l => l.ast], stl: ['Steals', l => l.stl],
  blk: ['Blocks', l => l.blk], tov: ['Turnovers', l => l.tov], pf: ['Fouls', l => l.pf], minutes: ['Minutes', l => l.minutes],
  fgp: ['FG%', l => (l.fga ? 100 * l.fgm / l.fga : null)], p3p: ['3PT%', l => (l.fg3a ? 100 * l.fg3m / l.fg3a : null)],
  ftp: ['FT%', l => (l.fta ? 100 * l.ftm / l.fta : null)],
};

// ---------- shell ----------
function renderNav() {
  $('#top').hidden = !me;
  if (!me) return;
  const r0 = currentRoute();
  const route = r0 === 'game' && /^#game-\d/.test(location.hash) ? 'games' : r0 === 'summary' || r0 === 'tournament' ? 'stats' : r0;
  const links = [['stats', 'Stats']];
  if (can('editor')) links.push(['game', 'Add game'], ['games', 'Games'], ['manage', 'Manage']);
  if (me.guest) links.push(['login', 'Sign in']);
  else links.push(['account', can('admin') ? 'Users' : 'Account']);
  $('#nav').innerHTML = links.map(([h, t]) => `<a href="#${h}"${route === h ? ' aria-current="page"' : ''}>${t}</a>`).join('');
  const showKids = r0 === 'stats' && D.kids.length > 0;
  $('#kids').hidden = !showKids;
  $('#kids').innerHTML = D.kids.map(k => `<button role="tab" data-kid="${k.id}" aria-selected="${k.id === U.kid}"><span class="dot" style="background:${esc(k.color)}"></span>${esc(k.name)}</button>`).join('');
}
$('#kids').addEventListener('click', e => {
  const b = e.target.closest('[data-kid]'); if (!b) return;
  U.kid = +b.dataset.kid; U.season = 'all'; U.team = 'all'; U.tour = 'all'; saveUI(); render();
});

const currentRoute = () => (location.hash.replace('#', '').split('-')[0] || 'stats');

function render() {
  if (!me) return renderLogin();
  const r = currentRoute();
  if (me.guest && ['login', 'account', 'game', 'games', 'manage'].includes(r)) return renderLogin();
  renderNav();
  if (r === 'summary') return renderSummary();
  if (r === 'tournament') return renderTournament();
  if (r === 'game' && can('editor')) return renderGameForm();
  if (r === 'games' && can('editor')) return renderGames();
  if (r === 'manage' && can('editor')) return renderManage();
  if (r === 'account') return renderAccount();
  return renderStats();
}
window.addEventListener('hashchange', render);

// Open a saved game to change it, and come back to the same page afterwards.
let backTo = '#stats';
function openGame(id) { backTo = location.hash.startsWith('#game') ? backTo : (location.hash || '#stats'); location.hash = `#game-${id}`; }
$('#main').addEventListener('click', e => {
  const b = e.target.closest('[data-open-game]'); if (!b) return;
  e.preventDefault(); openGame(+b.dataset.openGame);
});

// ---------- login ----------
function renderLogin() {
  $('#top').hidden = true;
  $('#main').innerHTML = `
  <div class="login"><form class="card" id="loginForm">
    <img src="icon.svg" alt="" width="48" height="48">
    <h1>Hoops</h1><p class="sub">${PUBLIC ? 'Sign in to enter games or manage the app. <a href="#stats">Back to the stats</a>' : 'Sign in to see and enter game stats.'}</p>
    <label>Username<input name="username" autocomplete="username" autocapitalize="none" required></label><br>
    <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
    <p class="err" id="loginErr"></p>
    <button style="width:100%">Sign in</button>
  </form></div>`;
  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      me = await api('/api/login', { method: 'POST', body: { username: f.get('username'), password: f.get('password') } });
      await load();
      if (location.hash === '#login') location.hash = '#stats'; else render();
    } catch (err) { $('#loginErr').textContent = err.message; }
  });
}

// ---------- stats view ----------
let chartObserver = null;
function kidGames(kidId) { return D.games.filter(g => g.kid_id === kidId); }

function renderStats() {
  const main = $('#main');
  if (!D.kids.length) {
    main.innerHTML = `<div class="empty"><h2>No kids yet</h2><p>${can('editor') ? 'Add a kid, a team and a season on the <a href="#manage">Manage</a> page, then enter a game.' : 'Ask an admin to add a kid and some games.'}</p></div>`;
    return;
  }
  const kid = byId('kids', U.kid);
  const all = kidGames(kid.id);
  const seasonIds = [...new Set(all.map(g => g.season_id).concat(D.rosters.filter(r => r.kid_id === kid.id).map(r => r.season_id)))];
  const seasons = D.seasons.filter(s => seasonIds.includes(s.id));
  const teamIds = [...new Set(all.map(g => g.team_id).concat(D.rosters.filter(r => r.kid_id === kid.id).map(r => r.team_id)))];
  const teams = D.teams.filter(t => teamIds.includes(t.id));
  if (U.season !== 'all' && !seasons.some(s => s.id === +U.season)) U.season = 'all';
  if (U.team !== 'all' && !teams.some(t => t.id === +U.team)) U.team = 'all';
  const scoped = all.filter(g => (U.season === 'all' || g.season_id === +U.season) && (U.team === 'all' || g.team_id === +U.team));
  // Tournament filter: every game, any tournament game, or one tournament's games.
  const hasTour = scoped.some(isTournamentGame);
  const tourIds = [...new Set(scoped.map(g => g.tournament_id).filter(Boolean))];
  const tours = D.tournaments.filter(x => tourIds.includes(x.id));
  if (!hasTour || (U.tour !== 'all' && U.tour !== 'any' && !tours.some(x => x.id === +U.tour))) U.tour = 'all';
  const games = scoped.filter(g => U.tour === 'all' || (U.tour === 'any' ? isTournamentGame(g) : g.tournament_id === +U.tour));
  const t = total(games);
  const scope = [U.season === 'all' ? 'All seasons' : byId('seasons', U.season).name, U.team === 'all' ? 'all teams' : byId('teams', U.team).name,
    U.tour === 'all' ? '' : U.tour === 'any' ? 'tournament games only' : byId('tournaments', U.tour).name].filter(Boolean).join(', ');
  const tourRows = byTournament(scoped);
  const sample = kid.sample ? ' <span class="tag">sample</span>' : '';
  const pb = personalBests(all);
  const recapSeason = U.season !== 'all' ? +U.season : (seasons.filter(s => all.some(g => g.season_id === s.id))[0] || {}).id;

  const kpis = [
    ['Points', per(t, 'pts'), `${t.pts || 0} total`, true], ['Rebounds', per(t, 'reb'), `${t.reb || 0} total`],
    ['Assists', per(t, 'ast'), `${t.ast || 0} total`], ['Steals', per(t, 'stl'), `${t.stl || 0} total`],
    ['Blocks', per(t, 'blk'), `${t.blk || 0} total`], ['Turnovers', per(t, 'tov'), `${t.tov || 0} total`], ['Fouls', per(t, 'pf'), `${t.pf || 0} total`],
    ['FG%', pct(t.fgm, t.fga), `${t.fgm || 0} of ${t.fga || 0}`], ['2PT%', pct(t.fg2m, t.fg2a), `${t.fg2m || 0} of ${t.fg2a || 0}`],
    ['3PT%', pct(t.fg3m, t.fg3a), `${t.fg3m || 0} of ${t.fg3a || 0}`], ['FT%', pct(t.ftm, t.fta), `${t.ftm || 0} of ${t.fta || 0}`],
  ];

  main.innerHTML = `
  <h1>${esc(kid.name)}${sample}</h1>
  <p class="sub">${t.gp} game${t.gp === 1 ? '' : 's'} · ${esc(scope)}${t.gp ? ` · per-game averages, ${t.gs} start${t.gs === 1 ? '' : 's'}, ${per(t, 'minutes')} minutes a game` : ''}</p>
  <div class="row">
    <label>Season<select id="fSeason"><option value="all">All seasons (career)</option>${seasons.map(s => `<option value="${s.id}"${+U.season === s.id ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
    <label>Team<select id="fTeam"><option value="all">All teams</option>${teams.map(x => `<option value="${x.id}"${+U.team === x.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
    ${hasTour ? `<label>Games<select id="fTour"><option value="all">All games</option><option value="any"${U.tour === 'any' ? ' selected' : ''}>Tournament games only</option>${tours.map(x => `<option value="${x.id}"${+U.tour === x.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>` : ''}
    ${recapSeason ? `<a href="#summary-${kid.id}-${recapSeason}"><button type="button" class="ghost">Season summary</button></a>` : ''}
    ${can('editor') ? '<a href="#game"><button type="button">Add a game</button></a>' : ''}
  </div>
  ${t.gp ? `
  <div class="kpis">${kpis.map(([n, v, s, hi]) => `<div class="kpi${hi ? ' hi' : ''}"><span>${n}</span><b>${v}</b><small>${esc(s)}</small></div>`).join('')}</div>
  <div class="grid two">
    <section class="card">
      <h2>Game by game</h2>
      <div class="chips" id="trendChips">${Object.entries(TREND).map(([k, [n]]) => `<button type="button" data-stat="${k}" aria-pressed="${U.stat === k}">${n}</button>`).join('')}</div>
      <svg id="chart" role="img" aria-label="Trend chart"></svg>
      <div class="legend"><span><i style="background:var(--or)"></i>Each game</span><span><i style="background:var(--acc)"></i>Last 3 games average</span></div>
    </section>
    <section class="card">
      <h2>Where the points come from</h2>
      ${pointsSplit(t)}
      <h3 style="margin-top:18px">Shooting</h3>
      <div class="scroll"><table>
        <thead><tr><th>Shot</th><th>Made</th><th>Tried</th><th>%</th><th>Per game</th></tr></thead>
        <tbody>
          <tr><td>2-pointers</td><td>${t.fg2m}</td><td>${t.fg2a}</td><td>${pct(t.fg2m, t.fg2a)}</td><td>${per(t, 'fg2m')}-${per(t, 'fg2a')}</td></tr>
          <tr><td>3-pointers</td><td>${t.fg3m}</td><td>${t.fg3a}</td><td>${pct(t.fg3m, t.fg3a)}</td><td>${per(t, 'fg3m')}-${per(t, 'fg3a')}</td></tr>
          <tr><td>Free throws</td><td>${t.ftm}</td><td>${t.fta}</td><td>${pct(t.ftm, t.fta)}</td><td>${per(t, 'ftm')}-${per(t, 'fta')}</td></tr>
          <tr class="total"><td>All field goals</td><td>${t.fgm}</td><td>${t.fga}</td><td>${pct(t.fgm, t.fga)}</td><td>${per(t, 'fgm')}-${per(t, 'fga')}</td></tr>
        </tbody></table></div>
    </section>
  </div>
  ${bestsCard(pb)}
  ${tournamentsCard(tourRows)}
  <section class="card">
    <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:8px">
      <h2 style="margin:0">By season and team</h2>
      <div class="seg" id="modeSeg"><button type="button" data-mode="avg" aria-pressed="${U.mode === 'avg'}">Per game</button><button type="button" data-mode="tot" aria-pressed="${U.mode === 'tot'}">Totals</button></div>
    </div>
    <div class="scroll">${seasonTable(all)}</div>
    <p class="sub" style="margin-top:8px">The career row covers every season and team. The filters above don't change this table.</p>
  </section>
  <section class="card">
    <h2>Game log</h2>
    <div class="scroll">${gameLog(games, pb.byGame)}</div>
  </section>` : `<div class="empty"><h2>No games here yet</h2><p>${can('editor') ? '<a href="#game">Add a game</a> to start the stats.' : 'Games will show here once they are entered.'}</p></div>`}`;

  $('#fSeason').onchange = e => { U.season = e.target.value; saveUI(); renderStats(); };
  $('#fTeam').onchange = e => { U.team = e.target.value; saveUI(); renderStats(); };
  if ($('#fTour')) $('#fTour').onchange = e => { U.tour = e.target.value; saveUI(); renderStats(); };
  if (!t.gp) return;
  $('#trendChips').onclick = e => { const b = e.target.closest('[data-stat]'); if (!b) return; U.stat = b.dataset.stat; saveUI(); for (const x of $('#trendChips').children) x.setAttribute('aria-pressed', x === b); drawChart(games); };
  $('#modeSeg').onclick = e => { const b = e.target.closest('[data-mode]'); if (!b) return; U.mode = b.dataset.mode; saveUI(); renderStats(); };
  main.querySelectorAll('[data-del-game]').forEach(b => b.onclick = () => deleteGame(+b.dataset.delGame));
  if (chartObserver) chartObserver.disconnect();
  chartObserver = new ResizeObserver(() => drawChart(games));
  chartObserver.observe($('#chart'));
}

// One row per tournament the kid played in (within the season and team filters), with a link to its page.
function tournamentsCard(rows) {
  if (!rows.length) return '';
  return `<section class="card">
    <h2>Tournaments</h2>
    <div class="scroll"><table><thead><tr><th class="l">Tournament</th><th>Dates</th><th class="l">Team</th><th>GP</th><th>Record</th><th>PTS</th><th>REB</th><th>AST</th><th>STL</th><th>FG%</th></tr></thead><tbody>
    ${rows.map(r => { const x = byId('tournaments', r.tournament_id); const tm = x && byId('teams', x.team_id); const T = r.totals;
      return `<tr><td class="l"><a href="#tournament-${r.tournament_id}">${esc(x ? x.name : 'Tournament')}</a></td><td>${esc(fmtRange(x))}</td><td class="l">${esc(tm ? tm.name : '')}</td>
      <td>${r.gp}</td><td>${recText(r.record) || '–'}</td><td><b>${r.avg.pts.toFixed(1)}</b></td><td>${r.avg.reb.toFixed(1)}</td><td>${r.avg.ast.toFixed(1)}</td><td>${r.avg.stl.toFixed(1)}</td><td>${pct(T.fgm, T.fga)}</td></tr>`; }).join('')}
    </tbody></table></div>
    <p class="sub" style="margin-top:8px">Per-game averages in each tournament. Open one to see its games.</p>
  </section>`;
}

// The tag a game gets in a list: its tournament's name when it's grouped, otherwise its game type when that isn't Regular.
function typeTag(g) {
  const x = g.tournament_id && byId('tournaments', g.tournament_id);
  if (x) return `<a class="tag" href="#tournament-${x.id}">${esc(x.name)}${g.game_type !== 'Tournament' ? ' · ' + esc(g.game_type) : ''}</a>`;
  return g.game_type !== 'Regular' ? `<span class="tag">${esc(g.game_type)}</span>` : '';
}

function pointsSplit(t) {
  if (!t.pts) return '<p class="sub">No points yet.</p>';
  const parts = [['2-pointers', 2 * t.fg2m, 'var(--or)'], ['3-pointers', 3 * t.fg3m, 'var(--acc)'], ['Free throws', t.ftm, '#0f766e']];
  return `<div class="split">${parts.filter(p => p[1]).map(([n, v, c]) => `<div style="width:${(100 * v / t.pts).toFixed(1)}%;background:${c}" title="${n}">${Math.round(100 * v / t.pts)}%</div>`).join('')}</div>
  <div class="legend">${parts.map(([n, v, c]) => `<span><i style="background:${c}"></i>${n}: ${v} pts</span>`).join('')}</div>`;
}

function seasonTable(all) {
  const groups = new Map();
  for (const g of all) { const k = g.season_id + ':' + g.team_id; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(g); }
  const rows = [...groups.entries()].map(([k, gs]) => { const [s, tm] = k.split(':').map(Number); return { s: byId('seasons', s), tm: byId('teams', tm), t: total(gs) }; })
    .sort((a, b) => (b.s.start_date || '').localeCompare(a.s.start_date || '') || a.tm.name.localeCompare(b.tm.name));
  const avg = U.mode === 'avg';
  const v = (t, k) => (avg ? per(t, k) : t[k]);
  const cells = t => `<td>${t.gp}</td><td>${v(t, 'pts')}</td><td>${v(t, 'reb')}</td><td>${v(t, 'ast')}</td><td>${v(t, 'stl')}</td><td>${v(t, 'blk')}</td><td>${v(t, 'tov')}</td><td>${v(t, 'pf')}</td>
    <td>${t.fgm}-${t.fga}</td><td>${pct(t.fgm, t.fga)}</td><td>${t.fg2m}-${t.fg2a}</td><td>${pct(t.fg2m, t.fg2a)}</td><td>${t.fg3m}-${t.fg3a}</td><td>${pct(t.fg3m, t.fg3a)}</td><td>${t.ftm}-${t.fta}</td><td>${pct(t.ftm, t.fta)}</td><td>${v(t, 'minutes')}</td>`;
  return `<table><thead><tr><th>Season</th><th class="l">Team</th><th>GP</th><th>PTS</th><th>REB</th><th>AST</th><th>STL</th><th>BLK</th><th>TO</th><th>PF</th><th>FG</th><th>FG%</th><th>2PT</th><th>2P%</th><th>3PT</th><th>3P%</th><th>FT</th><th>FT%</th><th>MIN</th></tr></thead>
  <tbody>${rows.map(r => `<tr><td>${esc(r.s.name)}</td><td class="l">${esc(r.tm.name)}</td>${cells(r.t)}</tr>`).join('')}
  <tr class="total"><td>Career</td><td class="l">All teams</td>${cells(total(all))}</tr></tbody></table>`;
}

// Career highs and firsts, judged across every game the kid has.
const vsText = g => (g.opponent ? `${g.location === 'away' ? '@' : 'vs'} ${g.opponent}` : '');
const markTag = m => `<span class="tag pb" title="${esc(m.label)}">${m.kind === 'high' ? `★ ${SHORT[m.stat]} high` : esc(m.label.replace('First ', '1st '))}</span>`;
function bestsCard(pb) {
  const highs = BEST_STATS.filter(([k]) => pb.highs[k]);
  if (!highs.length && !pb.firsts.length) return '';
  return `<section class="card">
    <h2>Personal bests</h2>
    <div class="grid two">
      <div><h3>Career highs</h3><ul class="list">${highs.map(([k]) => { const h = pb.highs[k]; return `<li><div><b>${STATNAME[k]}: ${h.value}</b><div class="m">${esc(fmtDate(h.game.game_date, true))} ${esc(vsText(h.game))}</div></div></li>`; }).join('')}</ul></div>
      <div><h3>Firsts</h3><ul class="list">${pb.firsts.map(f => `<li><div><b>${esc(f.label)}</b><div class="m">${esc(fmtDate(f.game.game_date, true))} ${esc(vsText(f.game))}</div></div></li>`).join('') || '<li class="m">None yet</li>'}</ul></div>
    </div>
    <p class="sub" style="margin:10px 0 0">Across every season and team. Firsts count from the first game entered in Hoops. A ★ in the game log marks the game that set a new career high.</p>
  </section>`;
}

function gameLog(games, marks = new Map()) {
  const rows = [...games].sort((a, b) => b.game_date.localeCompare(a.game_date) || b.id - a.id);
  const ed = can('editor');
  return `<table><thead><tr>${ed ? '<th></th>' : ''}<th>Date</th><th class="l">Team</th><th class="l">Opponent</th><th>Result</th><th>MIN</th><th>PTS</th><th>REB</th><th>AST</th><th>STL</th><th>BLK</th><th>TO</th><th>PF</th><th>2PT</th><th>3PT</th><th>FT</th><th>FG%</th>${ed ? '<th></th>' : ''}</tr></thead><tbody>
  ${rows.map(g => {
    const l = line(g); const r = result(g); const tm = byId('teams', g.team_id);
    const where = g.location === 'away' ? '@ ' : g.location === 'neutral' ? 'vs ' : '';
    return `<tr>${ed ? `<td><button type="button" class="small" data-open-game="${g.id}" aria-label="Edit the ${esc(fmtDate(g.game_date, true))} game">Edit</button></td>` : ''}<td>${fmtDate(g.game_date, true)}</td><td class="l">${esc(tm ? tm.name : '')}</td>
    <td class="l">${esc(where + (g.opponent || ''))}${typeTag(g)}${g.notes ? `<span class="tag" title="${esc(g.notes)}">note</span>` : ''}${(marks.get(g.id) || []).map(markTag).join('')}</td>
    <td>${r ? `<span class="${r === 'W' ? 'w' : r === 'L' ? 'lo' : ''}">${r}</span> ${g.team_score}-${g.opp_score}` : ''}</td>
    <td>${l.minutes || ''}</td><td><b>${l.pts}</b></td><td>${l.reb}</td><td>${l.ast}</td><td>${l.stl}</td><td>${l.blk}</td><td>${l.tov}</td><td>${l.pf}</td>
    <td>${l.fg2m}-${l.fg2a}</td><td>${l.fg3m}-${l.fg3a}</td><td>${l.ftm}-${l.fta}</td><td>${pct(l.fgm, l.fga)}</td>
    ${ed ? `<td><button type="button" class="small ghost" data-del-game="${g.id}">Delete</button></td>` : ''}</tr>`;
  }).join('')}</tbody></table>`;
}

function drawChart(games) {
  const svg = $('#chart'); if (!svg) return;
  const W = svg.clientWidth || 600, H = 240, L = 36, R = 12, T = 14, B = 28;
  const f = TREND[U.stat][1];
  const pts = [...games].sort((a, b) => a.game_date.localeCompare(b.game_date) || a.id - b.id).map(g => ({ g, y: f(line(g)) })).filter(p => p.y !== null);
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  if (!pts.length) { svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle">No ${esc(TREND[U.stat][0])} data in these games</text>`; return; }
  const isPct = U.stat.endsWith('p') && U.stat !== 'pts';
  let max = isPct ? 100 : Math.max(4, ...pts.map(p => p.y));
  const step = isPct ? 25 : max <= 8 ? 2 : max <= 20 ? 5 : 10;
  max = Math.ceil(max / step) * step;
  const x = i => (pts.length === 1 ? (L + W - R) / 2 : L + i * (W - L - R) / (pts.length - 1));
  const y = v => T + (H - T - B) * (1 - v / max);
  let s = '';
  for (let v = 0; v <= max; v += step) s += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="currentColor" stroke-opacity=".12"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
  // season boundaries
  pts.forEach((p, i) => {
    if (i && p.g.season_id !== pts[i - 1].g.season_id) {
      const xm = (x(i) + x(i - 1)) / 2; const sn = byId('seasons', p.g.season_id);
      s += `<line x1="${xm}" x2="${xm}" y1="${T}" y2="${H - B}" stroke="currentColor" stroke-opacity=".3" stroke-dasharray="3 4"/>`;
      if (W > 420) s += `<text x="${xm + 4}" y="${T + 10}">${esc(sn ? sn.name : '')}</text>`;
    }
  });
  s += `<polyline fill="none" stroke="var(--or)" stroke-width="2" stroke-opacity=".55" points="${pts.map((p, i) => `${x(i)},${y(p.y)}`).join(' ')}"/>`;
  const roll = pts.map((p, i) => { const w = pts.slice(Math.max(0, i - 2), i + 1); return w.reduce((a, b) => a + b.y, 0) / w.length; });
  if (pts.length > 2) s += `<polyline fill="none" stroke="var(--acc)" stroke-width="3" points="${roll.map((v, i) => `${x(i)},${y(v)}`).join(' ')}"/>`;
  s += pts.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.y)}" r="5" fill="var(--or)"><title>${esc(fmtDate(p.g.game_date, true))} vs ${esc(p.g.opponent || '')}: ${Math.round(p.y * 10) / 10}</title></circle>`).join('');
  s += `<text x="${L}" y="${H - 6}">${esc(fmtDate(pts[0].g.game_date, true))}</text><text x="${W - R}" y="${H - 6}" text-anchor="end">${esc(fmtDate(pts[pts.length - 1].g.game_date, true))}</text>`;
  svg.innerHTML = s;
}

async function deleteGame(id, after) {
  const g = byId('games', id); if (!g) return;
  if (!await confirmBox(`Delete the ${fmtDate(g.game_date, true)} game${g.opponent ? ' against ' + g.opponent : ''}? This can't be undone.`)) return;
  try {
    await api(`/api/games/${id}`, { method: 'DELETE' }); await load(); toast('Game deleted');
    if (after) location.hash = after; else render();
  } catch (e) { toast(e.message); }
}

// ---------- games list (find a past game to fix) ----------
const gameTitle = g => (g.opponent ? (g.location === 'away' ? '@ ' : 'vs ') + g.opponent : 'No opponent entered');

function renderGames() {
  const main = $('#main');
  if (!D.games.length) {
    main.innerHTML = `<div class="empty"><h2>No games yet</h2><p><a href="#game">Add a game</a> and it will show here, ready to change later.</p></div>`;
    return;
  }
  if (U.gKid !== 'all' && !byId('kids', U.gKid)) U.gKid = 'all';
  if (U.gSeason !== 'all' && !byId('seasons', U.gSeason)) U.gSeason = 'all';
  const q = (U.gFind || '').trim().toLowerCase();
  const list = D.games
    .filter(g => (U.gKid === 'all' || g.kid_id === +U.gKid) && (U.gSeason === 'all' || g.season_id === +U.gSeason))
    .filter(g => !q || [g.opponent, g.notes, byId('teams', g.team_id)?.name, byId('kids', g.kid_id)?.name, byId('tournaments', g.tournament_id)?.name].some(v => String(v || '').toLowerCase().includes(q)))
    .sort((a, b) => b.game_date.localeCompare(a.game_date) || b.id - a.id);

  main.innerHTML = `
  <h1>Games</h1>
  <p class="sub">Every game entered, newest first. Tap a game to fix its details or stats.</p>
  <div class="row">
    <label>Kid<select id="gKid"><option value="all">All kids</option>${D.kids.map(k => `<option value="${k.id}"${+U.gKid === k.id ? ' selected' : ''}>${esc(k.name)}</option>`).join('')}</select></label>
    <label>Season<select id="gSeason"><option value="all">All seasons</option>${D.seasons.map(x => `<option value="${x.id}"${+U.gSeason === x.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
    <label>Find<input id="gFind" type="search" placeholder="Opponent, team, tournament or note" value="${esc(U.gFind || '')}"></label>
  </div>
  <section class="card" style="margin-top:14px">
    <p class="sub" style="margin:0 0 4px">${list.length} game${list.length === 1 ? '' : 's'}</p>
    <ul class="list games">${list.map(g => {
      const l = line(g); const r = result(g); const kid = byId('kids', g.kid_id); const tm = byId('teams', g.team_id); const sn = byId('seasons', g.season_id); const tr = byId('tournaments', g.tournament_id);
      return `<li><button type="button" class="gamerow" data-open-game="${g.id}">
        <span><span><b>${esc(fmtDate(g.game_date, true))} · ${esc(gameTitle(g))}</b>${r ? ` <span class="${r === 'W' ? 'w' : r === 'L' ? 'lo' : ''}">${r} ${g.team_score}-${g.opp_score}</span>` : ''}${g.sample ? ' <span class="tag">sample</span>' : ''}</span>
        <span class="m">${esc([kid?.name, tm?.name, sn?.name, tr?.name].filter(Boolean).join(' · '))}</span>
        <span class="m">${l.pts} pts · ${l.reb} reb · ${l.ast} ast · ${l.stl} stl</span></span>
        <span class="go">Edit</span></button></li>`;
    }).join('') || '<li class="m">No games match.</li>'}</ul>
  </section>`;

  $('#gKid').onchange = e => { U.gKid = e.target.value; saveUI(); renderGames(); };
  $('#gSeason').onchange = e => { U.gSeason = e.target.value; saveUI(); renderGames(); };
  $('#gFind').oninput = e => { U.gFind = e.target.value; saveUI(); clearTimeout(findTimer); findTimer = setTimeout(() => { renderGames(); const f = $('#gFind'); f.focus(); f.setSelectionRange(f.value.length, f.value.length); }, 250); };
}
let findTimer;

// ---------- season summary (one page to print or send to family) ----------
function renderSummary() {
  const main = $('#main');
  const [, kidStr, seasonStr] = location.hash.replace('#', '').split('-');
  const kid = byId('kids', kidStr);
  if (!kid) { main.innerHTML = `<div class="empty"><h2>That kid isn't here</h2><p>Go back to the <a href="#stats">stats</a>.</p></div>`; return; }
  const career = kidGames(kid.id);
  const seasons = D.seasons.filter(x => career.some(g => g.season_id === x.id));
  const season = seasonStr === 'all' ? null : byId('seasons', seasonStr) || seasons[0] || null;
  const games = season ? career.filter(g => g.season_id === season.id) : career;
  const sm = seasonSummary(games, career);
  const teamIds = [...new Set(games.map(g => g.team_id))];
  const teams = teamIds.map(id => {
    const tm = byId('teams', id); const ro = season && D.rosters.find(r => r.kid_id === kid.id && r.team_id === id && r.season_id === season.id);
    return `${ro && ro.jersey ? '#' + esc(ro.jersey) + ' ' : ''}${esc(tm ? tm.name : '')}`;
  });
  const title = season ? season.name : 'Career';
  const dates = games.length ? [...games].sort((a, b) => a.game_date.localeCompare(b.game_date)) : [];
  const span = dates.length ? `${fmtDate(dates[0].game_date, true)} to ${fmtDate(dates[dates.length - 1].game_date, true)}` : '';
  const rec = sm.record; const hasRec = rec.w + rec.l + rec.t > 0;
  const shot = (p, m, a) => `<b>${p == null ? '–' : p + '%'}</b><small>${m} of ${a}</small>`;
  const T = sm.totals;
  const gline = g => { const l = line(g); return `${l.pts} pts, ${l.reb} reb, ${l.ast} ast${l.stl ? `, ${l.stl} stl` : ''}${l.blk ? `, ${l.blk} blk` : ''}`; };

  main.innerHTML = `
  <div class="row noprint" style="margin-bottom:14px">
    <label>Season<select id="smSeason">${seasons.map(x => `<option value="${x.id}"${season && season.id === x.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}<option value="all"${season ? '' : ' selected'}>Career (every season)</option></select></label>
    <button type="button" id="smPrint">Print or save as PDF</button>
    <a href="#stats"><button type="button" class="ghost">Back to stats</button></a>
  </div>
  ${games.length ? `
  <article class="recap card">
    <div class="rhead" style="border-color:${esc(kid.color)}">
      <div><h1>${esc(kid.name)}</h1><p class="sub">${esc(title)}${teams.length ? ' · ' + teams.join(' · ') : ''}</p></div>
      <div class="rmeta"><b>${sm.gp}</b> game${sm.gp === 1 ? '' : 's'}${hasRec ? `<br>${rec.w}-${rec.l}${rec.t ? '-' + rec.t : ''} record` : ''}</div>
    </div>
    <div class="kpis">
      <div class="kpi hi"><span>Points</span><b>${sm.avg.pts}</b><small>a game · ${T.pts} total</small></div>
      <div class="kpi"><span>Rebounds</span><b>${sm.avg.reb}</b><small>a game · ${T.reb} total</small></div>
      <div class="kpi"><span>Assists</span><b>${sm.avg.ast}</b><small>a game · ${T.ast} total</small></div>
      <div class="kpi"><span>Steals</span><b>${sm.avg.stl}</b><small>a game · ${T.stl} total</small></div>
      <div class="kpi"><span>Blocks</span><b>${sm.avg.blk}</b><small>a game · ${T.blk} total</small></div>
    </div>
    <div class="kpis shots">
      <div class="kpi"><span>Field goals</span>${shot(sm.pct.fg, T.fgm, T.fga)}</div>
      <div class="kpi"><span>3-pointers</span>${shot(sm.pct.fg3, T.fg3m, T.fg3a)}</div>
      <div class="kpi"><span>Free throws</span>${shot(sm.pct.ft, T.ftm, T.fta)}</div>
      <div class="kpi"><span>Minutes</span><b>${sm.avg.minutes}</b><small>a game · ${sm.gs} start${sm.gs === 1 ? '' : 's'}</small></div>
    </div>
    <div class="grid two">
      <section><h2>Best games</h2><ul class="list">${sm.topGames.map(g => { const r = result(g); return `<li><div><b>${esc(gline(g))}</b><div class="m">${esc(fmtDate(g.game_date, true))} ${esc(vsText(g))}${r ? ` · ${r} ${g.team_score}-${g.opp_score}` : ''}</div></div></li>`; }).join('')}</ul></section>
      <section><h2>${season ? 'Season highs' : 'Career highs'}</h2><ul class="list">${BEST_STATS.filter(([k]) => sm.seasonHighs[k]).map(([k]) => { const h = sm.seasonHighs[k]; return `<li><div><b>${STATNAME[k]}: ${h.value}</b><div class="m">${esc(fmtDate(h.game.game_date, true))} ${esc(vsText(h.game))}</div></div></li>`; }).join('')}</ul></section>
    </div>
    ${tourList(games)}
    ${sm.set.length ? `<section><h2>${season ? 'Personal bests this season' : 'Personal bests'}</h2><ul class="list">${sm.set.map(m => `<li><div><b>${m.kind === 'high' ? '★ ' : ''}${esc(m.label)}</b><div class="m">${esc(fmtDate(m.game.game_date, true))} ${esc(vsText(m.game))}</div></div></li>`).join('')}</ul></section>` : ''}
    <p class="sub rfoot">${esc(span)} · Hoops</p>
  </article>
  <p class="sub noprint">To send it to family, take a screenshot, or choose Print and then Save as PDF.</p>`
  : `<div class="empty"><h2>No games ${season ? 'this season' : 'yet'}</h2><p>Pick another season above.</p></div>`}`;

  $('#smSeason').onchange = e => { location.hash = `#summary-${kid.id}-${e.target.value}`; };
  $('#smPrint').onclick = () => window.print();
}

function tourList(games) {
  const rows = byTournament(games);
  if (!rows.length) return '';
  return `<section><h2>Tournaments</h2><ul class="list">${rows.map(r => { const x = byId('tournaments', r.tournament_id); const rec = recText(r.record);
    return `<li><div><b>${esc(x ? x.name : 'Tournament')}${rec ? ` · ${rec}` : ''}</b><div class="m">${esc(fmtRange(x))} · ${r.gp} game${r.gp === 1 ? '' : 's'} · ${r.avg.pts} pts, ${r.avg.reb} reb, ${r.avg.ast} ast a game</div></div></li>`; }).join('')}</ul></section>`;
}

// ---------- add / edit game ----------
const SHOTS = [['fg2', '2-pointers'], ['fg3', '3-pointers'], ['ft', 'Free throws']];
const COUNTS = [['reb', 'Rebounds'], ['ast', 'Assists'], ['stl', 'Steals'], ['blk', 'Blocks'], ['tov', 'Turnovers'], ['pf', 'Fouls'], ['minutes', 'Minutes played']];

function defaultSeason(kidId) {
  const t = today();
  const now = D.seasons.filter(s => s.start_date <= t && (!s.end_date || s.end_date >= t));
  const mine = now.find(s => D.rosters.some(r => r.kid_id === kidId && r.season_id === s.id));
  return (mine || now[0] || D.seasons[0] || {}).id;
}

let nextGame = null;
function renderGameForm() {
  const main = $('#main');
  const editId = +(location.hash.split('-')[1] || 0);
  const editing = editId ? byId('games', editId) : null;
  if (editId && !editing) {
    main.innerHTML = `<div class="empty"><h2>That game isn't here anymore</h2><p>It may have been deleted. Find the one you want on the <a href="#games">Games</a> page.</p></div>`;
    return;
  }
  if (!D.kids.length || !D.teams.length || !D.seasons.length) {
    main.innerHTML = `<div class="empty"><h2>Set things up first</h2><p>A game needs a kid, a team and a season. Add them on the <a href="#manage">Manage</a> page.</p></div>`;
    return;
  }
  const draft = !editing && local.get('draft', null);
  // A game saved on this device before rebounds were combined: add the two numbers up.
  if (draft && draft.reb == null && (draft.oreb != null || draft.dreb != null)) draft.reb = (+draft.oreb || 0) + (+draft.dreb || 0);
  // "Add a game" from a tournament's page starts the game in that tournament, unless unsaved work is waiting.
  const preset = !editing && !draft && nextGame;
  nextGame = null;
  const g = editing || draft || preset || { kid_id: U.kid || D.kids[0].id, game_date: today(), location: 'home', game_type: 'Regular' };
  if (!editing && !g.season_id) g.season_id = defaultSeason(g.kid_id);

  main.innerHTML = `
  <h1>${editing ? 'Edit game' : 'Add a game'}</h1>
  <p class="sub">${editing
    ? `${esc(byId('kids', editing.kid_id)?.name || '')} · ${esc(fmtDate(editing.game_date, true))} ${esc(gameTitle(editing))}. Change any detail or number, then save.${editing.updated_at ? ` Last saved ${esc(fmtDate(editing.updated_at.slice(0, 10), true))}.` : ''}${editing.sample ? ' This is a sample game, so it still goes when you remove the sample data.' : ''}`
    : 'Type the numbers from the scorebook, or tap + and −. Unsaved work is kept on this device until you save.'}</p>
  <form id="gameForm" autocomplete="off">
    <section class="card">
      <div class="formhead">
        <label>Kid<select name="kid_id">${D.kids.map(k => `<option value="${k.id}"${k.id === +g.kid_id ? ' selected' : ''}>${esc(k.name)}</option>`).join('')}</select></label>
        <label>Season<select name="season_id">${D.seasons.map(s => `<option value="${s.id}"${s.id === +g.season_id ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
        <label>Team<select name="team_id"></select></label>
        <label>Date<input name="game_date" type="date" required value="${esc(g.game_date || today())}"></label>
        <label>Opponent<input name="opponent" maxlength="80" value="${esc(g.opponent || '')}" placeholder="Who they played"></label>
        <label>Where<select name="location">${['home', 'away', 'neutral'].map(v => `<option value="${v}"${g.location === v ? ' selected' : ''}>${v[0].toUpperCase() + v.slice(1)}</option>`).join('')}</select></label>
        <label>Game type<select name="game_type">${['Regular', 'Tournament', 'Playoff', 'Scrimmage'].map(v => `<option${g.game_type === v ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
        <label>Tournament<select name="tournament_id"></select></label>
        <label data-newtour hidden>New tournament name<input name="tn_name" maxlength="80" placeholder="Like Spring Shootout" value="${esc(g.tn_name || '')}"></label>
        <label data-newtour hidden>Tournament first day<input name="tn_start" type="date" value="${esc(g.tn_start || '')}"></label>
        <label data-newtour hidden>Tournament last day<input name="tn_end" type="date" value="${esc(g.tn_end || '')}"></label>
        <label>Team score<input name="team_score" type="number" inputmode="numeric" min="0" max="300" value="${g.team_score ?? ''}"></label>
        <label>Opponent score<input name="opp_score" type="number" inputmode="numeric" min="0" max="300" value="${g.opp_score ?? ''}"></label>
        <label class="check"><input name="started" type="checkbox"${g.started ? ' checked' : ''}> Started the game</label>
      </div>
      <p class="sub" id="teamHint" style="margin:8px 0 0"></p>
    </section>
    <h2>Shooting</h2>
    <div class="statgrid">${SHOTS.map(([k, n]) => `
      <div class="stat"><div class="t">${n}<em id="${k}pct"></em></div>
        <div class="shot">
          <div class="lab"><span>Made</span>${stepper(k + 'm', g[k + 'm'], n + ' made')}</div>
          <div class="lab"><span>Tried</span>${stepper(k + 'a', g[k + 'a'], n + ' tried')}</div>
        </div></div>`).join('')}</div>
    <h2 style="margin-top:18px">Everything else</h2>
    <div class="statgrid">${COUNTS.map(([k, n]) => `<div class="stat"><div class="t">${n}</div>${stepper(k, g[k], n)}</div>`).join('')}</div>
    <section class="card" style="margin-top:16px"><label>Notes<textarea name="notes" maxlength="500" placeholder="Anything to remember about this game">${esc(g.notes || '')}</textarea></label></section>
    <div class="sticky">
      <div><span class="big" id="ptsOut">0</span> points <span class="sub" id="lineOut"></span></div>
      <div class="row">
        ${editing ? '<button type="button" class="ghost" id="delBtn">Delete</button>' : '<button type="button" class="ghost" id="clearBtn">Clear</button>'}
        <button type="button" class="ghost" id="cancelBtn">Cancel</button>
        <button id="saveBtn">${editing ? 'Save changes' : 'Save game'}</button>
      </div>
    </div>
    <p class="err" id="formErr"></p>
  </form>`;

  const form = $('#gameForm');
  const val = n => form.elements[n].value;
  const fillTeams = keep => {
    const kid = +val('kid_id'), season = +val('season_id');
    const rostered = D.rosters.filter(r => r.kid_id === kid && r.season_id === season).map(r => r.team_id);
    const list = rostered.length ? D.teams.filter(t => rostered.includes(t.id) || t.id === +keep) : D.teams;
    const sel = form.elements.team_id;
    sel.innerHTML = list.map(t => `<option value="${t.id}">${esc(t.name)}${t.level ? ' · ' + esc(t.level) : ''}</option>`).join('');
    if (keep && list.some(t => t.id === +keep)) sel.value = keep;
    $('#teamHint').textContent = rostered.length ? '' : 'This kid has no team for that season yet, so every team is listed. You can link kids to teams on the Manage page.';
  };
  fillTeams(g.team_id);

  // Tournaments for the picked team and season, plus a way to start a new one right here.
  const showNewTour = () => {
    const on = val('tournament_id') === 'new';
    form.querySelectorAll('[data-newtour]').forEach(el => { el.hidden = !on; });
    form.elements.tn_name.required = on;
    if (on && !form.elements.tn_start.value) form.elements.tn_start.value = val('game_date');
  };
  const fillTours = keep => {
    const team = +val('team_id'), season = +val('season_id');
    const list = D.tournaments.filter(x => x.team_id === team && x.season_id === season);
    const sel = form.elements.tournament_id;
    sel.innerHTML = `<option value="">None</option>${list.map(x => `<option value="${x.id}">${esc(x.name)} · ${esc(fmtRange(x))}</option>`).join('')}<option value="new">New tournament…</option>`;
    sel.value = keep === 'new' ? 'new' : list.some(x => x.id === +keep) ? String(keep) : '';
    showNewTour();
  };
  fillTours(g.tournament_id);

  const num = n => +form.elements[n].value || 0;
  const update = () => {
    const pts = 2 * num('fg2m') + 3 * num('fg3m') + num('ftm');
    $('#ptsOut').textContent = pts;
    $('#lineOut').textContent = `· ${num('reb')} reb · ${num('ast')} ast · ${num('stl')} stl`;
    for (const [k] of SHOTS) { const a = num(k + 'a'); $(`#${k}pct`).textContent = a ? `${pct(num(k + 'm'), a)}%` : ''; }
    if (!editing) local.set('draft', collect());
  };
  const collect = () => {
    const o = {};
    for (const el of form.elements) if (el.name) o[el.name] = el.type === 'checkbox' ? el.checked : el.value;
    return o;
  };

  form.addEventListener('click', e => {
    const b = e.target.closest('[data-step]'); if (!b) return;
    const [name, d] = b.dataset.step.split(':');
    const input = form.elements[name];
    let v = Math.max(0, (+input.value || 0) + +d);
    input.value = v;
    // a make is also an attempt; keep made <= tried
    if (/m$/.test(name) && name !== 'minutes' && +d > 0) { const a = form.elements[name.slice(0, -1) + 'a']; if (+a.value < v) a.value = v; }
    if (/a$/.test(name) && +d < 0) { const m = form.elements[name.slice(0, -1) + 'm']; if (+m.value > v) m.value = v; }
    update();
  });
  form.addEventListener('input', update);
  form.elements.kid_id.onchange = () => { form.elements.season_id.value = defaultSeason(+val('kid_id')) || val('season_id'); fillTeams(); fillTours(val('tournament_id')); update(); };
  form.elements.season_id.onchange = () => { fillTeams(val('team_id')); fillTours(val('tournament_id')); update(); };
  form.elements.team_id.onchange = () => { fillTours(val('tournament_id')); update(); };
  form.elements.tournament_id.onchange = () => {
    showNewTour();
    if (val('tournament_id') && form.elements.game_type.value === 'Regular') form.elements.game_type.value = 'Tournament';
    update();
  };
  const back = editing ? backTo : '#stats';
  $('#cancelBtn').onclick = () => { location.hash = back; };
  if ($('#delBtn')) $('#delBtn').onclick = () => deleteGame(editing.id, back);
  if ($('#clearBtn')) $('#clearBtn').onclick = async () => { if (await confirmBox('Clear this form and start over?', 'Clear')) { local.del('draft'); renderGameForm(); } };
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const body = collect();
    for (const [k, n] of SHOTS) if (+body[k + 'm'] > +body[k + 'a']) { $('#formErr').textContent = `${n}: made can't be more than tried.`; return; }
    if (body.tournament_id === 'new' && !String(body.tn_name || '').trim()) { $('#formErr').textContent = 'Give the new tournament a name, or pick None.'; return; }
    $('#saveBtn').disabled = true;
    try {
      if (body.tournament_id === 'new') {
        // Make the tournament first. If the game then fails to save, the form keeps the new tournament picked so it isn't made twice.
        const tr = await api('/api/tournaments', { method: 'POST', body: { name: body.tn_name, team_id: body.team_id, season_id: body.season_id, start_date: body.tn_start || body.game_date, end_date: body.tn_end } });
        D.tournaments.unshift(tr); fillTours(tr.id); body.tournament_id = tr.id;
        if (!editing) local.set('draft', collect());
      }
      delete body.tn_name; delete body.tn_start; delete body.tn_end;
      if (editing) await api(`/api/games/${editing.id}`, { method: 'PUT', body });
      else await api('/api/games', { method: 'POST', body });
      if (!editing) local.del('draft');
      await load();
      U.kid = +body.kid_id;
      // After a fix, keep the stats filters unless they would now hide the game.
      if (!editing || (U.season !== 'all' && +U.season !== +body.season_id)) U.season = 'all';
      if (!editing || (U.team !== 'all' && +U.team !== +body.team_id)) U.team = 'all';
      saveUI();
      toast(editing ? 'Game updated' : 'Game saved');
      location.hash = back;
    } catch (err) { $('#formErr').textContent = err.message; $('#saveBtn').disabled = false; }
  });
  update();
}

function stepper(name, v, label) {
  return `<div class="step"><button type="button" data-step="${name}:-1" aria-label="${esc(label)} minus one">−</button><input name="${name}" type="number" inputmode="numeric" min="0" max="200" value="${+v || 0}" aria-label="${esc(label)}"><button type="button" data-step="${name}:1" aria-label="${esc(label)} plus one">+</button></div>`;
}

// ---------- manage ----------
const ENT = {
  kids: { title: 'Kids', one: 'kid', fields: [['name', 'Name', 'text', true], ['birth_year', 'Birth year', 'number'], ['color', 'Color', 'color']],
    label: k => esc(k.name), meta: k => (k.birth_year ? `Born ${k.birth_year}` : '') },
  teams: { title: 'Teams', one: 'team', fields: [['name', 'Team name', 'text', true], ['kind', 'Type', ['School', 'Travel / AAU', 'Rec league', 'Camp', 'Other']], ['level', 'Level or age group', 'text']],
    label: t => esc(t.name), meta: t => esc([t.kind, t.level].filter(Boolean).join(' · ')) },
  seasons: { title: 'Seasons', one: 'season', fields: [['name', 'Season name', 'text', true], ['start_date', 'Starts', 'date', true], ['end_date', 'Ends', 'date']],
    label: s => esc(s.name), meta: s => `${fmtDate(s.start_date, true)}${s.end_date ? ' to ' + fmtDate(s.end_date, true) : ''}` },
  rosters: { title: 'Who plays where', one: 'team spot', fields: [['kid_id', 'Kid', 'ref:kids', true], ['team_id', 'Team', 'ref:teams', true], ['season_id', 'Season', 'ref:seasons', true], ['jersey', 'Jersey #', 'text']],
    label: r => `${esc(byId('kids', r.kid_id)?.name)} on ${esc(byId('teams', r.team_id)?.name)}`, meta: r => `${esc(byId('seasons', r.season_id)?.name)}${r.jersey ? ' · #' + esc(r.jersey) : ''}` },
  tournaments: { title: 'Tournaments', one: 'tournament',
    fields: [['name', 'Tournament name', 'text', true], ['team_id', 'Team', 'ref:teams', true], ['season_id', 'Season', 'ref:seasons', true], ['start_date', 'First day', 'date', true], ['end_date', 'Last day', 'date'], ['location', 'Where', 'text']],
    label: x => `<a href="#tournament-${x.id}">${esc(x.name)}</a>`,
    meta: x => { const n = D.games.filter(g => g.tournament_id === x.id).length; return esc([byId('teams', x.team_id)?.name, byId('seasons', x.season_id)?.name, fmtRange(x), x.location, `${n} game${n === 1 ? '' : 's'}`].filter(Boolean).join(' · ')); } },
};

function field([name, label, type, req], v) {
  const r = req ? ' required' : '';
  if (Array.isArray(type)) return `<label>${label}<select name="${name}">${type.map(o => `<option${o === v ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`;
  if (type.startsWith('ref:')) { const list = type.slice(4); return `<label>${label}<select name="${name}"${r}>${D[list].map(x => `<option value="${x.id}"${x.id === +v ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>`; }
  const extra = type === 'number' ? ' inputmode="numeric" min="1990" max="2100"' : '';
  const dv = v ?? (type === 'color' ? '#e8590c' : '');
  return `<label>${label}<input name="${name}" type="${type}"${extra}${r} value="${esc(dv)}"></label>`;
}

function renderManage() {
  const hasSample = ['kids', 'teams', 'seasons', 'games'].some(k => D[k].some(x => x.sample));
  const html = Object.entries(ENT).map(([key, e]) => {
    const disabled = (key === 'rosters' && !D.kids.length) || ((key === 'rosters' || key === 'tournaments') && (!D.teams.length || !D.seasons.length));
    return `<section class="card" id="sec-${key}">
      <h2>${e.title}</h2>
      ${key === 'tournaments' ? '<p class="sub">A tournament groups games for one team in one season, on whatever dates it runs. Pick it on the game form, or open a tournament to add games you already entered.</p>' : ''}
      ${key === 'rosters' ? '<p class="sub">Link a kid to a team for a season. A kid can be on more than one team in the same season, like school and travel. The game form uses this to list the right teams.</p>' : ''}
      <ul class="list">${D[key].map(x => `<li><div><b>${e.label(x)}</b>${x.sample ? '<span class="tag">sample</span>' : ''}<div class="m">${e.meta(x)}</div></div>
        <div class="row"><button type="button" class="small ghost" data-edit="${key}:${x.id}">Edit</button><button type="button" class="small ghost" data-del="${key}:${x.id}">Delete</button></div></li>`).join('') || `<li class="m">None yet</li>`}</ul>
      ${disabled ? `<p class="sub">Add ${key === 'rosters' ? 'a kid, ' : ''}a team and a season first.</p>` : `<form data-form="${key}" class="row" style="margin-top:12px">${e.fields.map(f => field(f)).join('')}<button>Add ${e.one}</button></form>`}
    </section>`;
  }).join('');

  $('#main').innerHTML = `
  <h1>Manage</h1>
  ${hasSample ? `<div class="banner"><p>You're looking at sample kids, teams and games so you can try things out. Remove them before you enter real games.</p>${can('admin') ? '<button type="button" id="rmSample">Remove sample data</button>' : ''}</div>` : ''}
  <div class="grid two"><div>${html}</div>
  <div><section class="card"><h2>Your data</h2>
    <p class="sub">Download every game as a spreadsheet file (CSV) for Excel or Google Sheets.</p>
    <a href="/api/export.csv"><button type="button" class="ghost">Download games (CSV)</button></a>
    ${can('admin') ? `<p class="sub" style="margin-top:14px">A full backup of the database. Keep a copy somewhere safe, or rely on TrueNAS snapshots of the data folder.</p>
    <a href="/api/backup"><button type="button" class="ghost">Download full backup</button></a>
    ${hasSample ? '' : '<p class="sub" style="margin-top:14px"><button type="button" class="small ghost" id="addSample">Load sample data again</button></p>'}` : ''}
  </section></div></div>`;

  const main = $('#main');
  main.querySelectorAll('[data-form]').forEach(f => f.addEventListener('submit', async e => {
    e.preventDefault();
    const key = f.dataset.form; const body = Object.fromEntries(new FormData(f));
    const editId = f.dataset.editId;
    try {
      await api(`/api/${key}${editId ? '/' + editId : ''}`, { method: editId ? 'PUT' : 'POST', body });
      await load(); toast(editId ? 'Saved' : 'Added'); renderManage();
      const sec = $('#sec-' + key); if (sec) sec.scrollIntoView({ block: 'nearest' });
    } catch (err) { toast(err.message); }
  }));
  main.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => {
    const [key, id] = b.dataset.edit.split(':'); const x = byId(key, id); const f = main.querySelector(`[data-form="${key}"]`); if (!f) return;
    f.innerHTML = ENT[key].fields.map(fl => field(fl, x[fl[0]])).join('') + `<button>Save</button><button type="button" class="ghost" data-cancel>Cancel</button>`;
    f.dataset.editId = id; f.querySelector('[data-cancel]').onclick = renderManage; f.querySelector('input,select').focus();
  });
  main.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    const [key, id] = b.dataset.del.split(':');
    if (key === 'tournaments') {
      if (!await confirmTourDelete(+id)) return;
    } else {
      const col = { kids: 'kid_id', teams: 'team_id', seasons: 'season_id' }[key];
      const n = col ? D.games.filter(g => g[col] === +id).length : 0;
      if (n) { toast(`That ${ENT[key].one} has ${n} game${n === 1 ? '' : 's'}. Delete or move those games first.`); return; }
      const nt = key === 'teams' || key === 'seasons' ? D.tournaments.filter(x => x[col] === +id).length : 0;
      if (nt) { toast(`That ${ENT[key].one} has ${nt} tournament${nt === 1 ? '' : 's'}. Delete or move those first.`); return; }
      if (!await confirmBox(`Delete this ${ENT[key].one}?`)) return;
    }
    try { await api(`/api/${key}/${id}`, { method: 'DELETE' }); await load(); toast('Deleted'); renderManage(); } catch (err) { toast(err.message); }
  });
  if ($('#rmSample')) $('#rmSample').onclick = async () => {
    if (!await confirmBox('Remove all sample kids, teams, seasons and games? Anything you added yourself stays.', 'Remove')) return;
    try { await api('/api/sample', { method: 'DELETE' }); await load(); toast('Sample data removed'); renderManage(); } catch (err) { toast(err.message); }
  };
  if ($('#addSample')) $('#addSample').onclick = async () => {
    try { await api('/api/sample', { method: 'POST' }); await load(); toast('Sample data loaded'); renderManage(); } catch (err) { toast(err.message); }
  };
}

// ---------- one tournament ----------
function confirmTourDelete(id) {
  const n = D.games.filter(g => g.tournament_id === id).length;
  return confirmBox(`Delete this tournament?${n ? ` Its ${n} game${n === 1 ? '' : 's'} stay, with all their stats, just not grouped under a tournament.` : ''}`);
}

function renderTournament() {
  const main = $('#main');
  const tr = byId('tournaments', location.hash.split('-')[1]);
  if (!tr) { main.innerHTML = `<div class="empty"><h2>That tournament isn't here</h2><p>It may have been deleted. Go back to the <a href="#stats">stats</a>.</p></div>`; return; }
  const tm = byId('teams', tr.team_id), sn = byId('seasons', tr.season_id);
  const games = D.games.filter(g => g.tournament_id === tr.id);
  const kidIds = [...new Set(games.map(g => g.kid_id))];
  // The team's record counts each game once, even when two kids played in it.
  const once = new Map();
  for (const g of games) { const k = [g.game_date, g.opponent, g.team_score, g.opp_score].join('|'); if (!once.has(k)) once.set(k, g); }
  const rec = recText(groupSummary([...once.values()]).record);
  const ed = can('editor');
  const inDates = g => g.game_date >= tr.start_date && g.game_date <= (tr.end_date || tr.start_date);
  const loose = ed ? D.games.filter(g => !g.tournament_id && g.team_id === tr.team_id && g.season_id === tr.season_id)
    .sort((a, b) => (inDates(b) - inDates(a)) || a.game_date.localeCompare(b.game_date) || a.id - b.id) : [];
  const shot = (p, m, a) => `<b>${p == null ? '–' : p + '%'}</b><small>${m} of ${a}</small>`;

  const kidSection = kidId => {
    const kid = byId('kids', kidId); const gs = games.filter(g => g.kid_id === kidId); const s = groupSummary(gs); const T = s.totals;
    return `<section class="card">
      <h2><span class="dot" style="background:${esc(kid ? kid.color : '')}"></span> ${esc(kid ? kid.name : '')}</h2>
      <p class="sub">${s.gp} game${s.gp === 1 ? '' : 's'}${recText(s.record) ? ` · ${recText(s.record)}` : ''} · per-game averages, ${s.avg.minutes} minutes a game</p>
      <div class="kpis">
        <div class="kpi hi"><span>Points</span><b>${s.avg.pts}</b><small>${T.pts} total</small></div>
        <div class="kpi"><span>Rebounds</span><b>${s.avg.reb}</b><small>${T.reb} total</small></div>
        <div class="kpi"><span>Assists</span><b>${s.avg.ast}</b><small>${T.ast} total</small></div>
        <div class="kpi"><span>Steals</span><b>${s.avg.stl}</b><small>${T.stl} total</small></div>
        <div class="kpi"><span>Blocks</span><b>${s.avg.blk}</b><small>${T.blk} total</small></div>
        <div class="kpi"><span>FG%</span>${shot(s.pct.fg, T.fgm, T.fga)}</div>
        <div class="kpi"><span>3PT%</span>${shot(s.pct.fg3, T.fg3m, T.fg3a)}</div>
        <div class="kpi"><span>FT%</span>${shot(s.pct.ft, T.ftm, T.fta)}</div>
      </div>
      <div class="scroll">${gameLog(gs, personalBests(kidGames(kidId)).byGame)}</div>
    </section>`;
  };

  main.innerHTML = `
  <h1>${esc(tr.name)}${tr.sample ? ' <span class="tag">sample</span>' : ''}</h1>
  <p class="sub">${esc([tm ? tm.name : '', sn ? sn.name : '', fmtRange(tr), tr.location].filter(Boolean).join(' · '))}</p>
  <p class="sub">${games.length ? `${once.size} game${once.size === 1 ? '' : 's'}${rec ? ` · ${rec} record` : ''}` : 'No games in this tournament yet.'}</p>
  <div class="row" style="margin-bottom:14px">
    <a href="#stats"><button type="button" class="ghost">Back to stats</button></a>
    ${ed ? '<button type="button" id="tNewGame">Add a game to this tournament</button>' : ''}
  </div>
  ${kidIds.map(kidSection).join('')}
  ${ed && loose.length ? `<section class="card">
    <h2>Add games you already entered</h2>
    <p class="sub">${esc(tm ? tm.name : '')} games from ${esc(sn ? sn.name : '')} that aren't in a tournament. Games during the tournament's dates are ticked.</p>
    <form id="tAdd"><ul class="list">${loose.map(g => `<li><label class="check"><input type="checkbox" name="g" value="${g.id}"${inDates(g) ? ' checked' : ''}> ${esc(fmtDate(g.game_date, true))} · ${esc(gameTitle(g))} · ${esc(byId('kids', g.kid_id)?.name || '')}${g.game_type !== 'Regular' ? ` · ${esc(g.game_type)}` : ''}</label></li>`).join('')}</ul>
    <button style="margin-top:10px">Add ticked games</button></form>
  </section>` : ''}
  ${ed ? `<section class="card">
    <h2>Tournament details</h2>
    <form id="tEdit" class="row">${ENT.tournaments.fields.map(f => field(f, tr[f[0]])).join('')}<button>Save</button><button type="button" class="ghost" id="tDel">Delete tournament</button></form>
    <p class="sub" style="margin-top:8px">To take a game out of the tournament, open it with Edit and set Tournament to None.</p>
  </section>` : ''}`;

  main.querySelectorAll('[data-del-game]').forEach(b => b.onclick = () => deleteGame(+b.dataset.delGame));
  if (!ed) return;
  $('#tNewGame').onclick = () => {
    const t = today();
    nextGame = { kid_id: kidIds[0] || U.kid || D.kids[0]?.id, season_id: tr.season_id, team_id: tr.team_id, tournament_id: tr.id, game_type: 'Tournament', location: 'neutral',
      game_date: t >= tr.start_date && t <= (tr.end_date || tr.start_date) ? t : tr.start_date };
    location.hash = '#game';
  };
  if ($('#tAdd')) $('#tAdd').addEventListener('submit', async e => {
    e.preventDefault();
    const ids = [...new FormData(e.target).getAll('g')].map(Number);
    if (!ids.length) { toast('Tick the games to add first'); return; }
    let done = 0;
    try { for (const id of ids) { await api(`/api/games/${id}`, { method: 'PUT', body: { tournament_id: tr.id } }); done++; } }
    catch (err) { toast(err.message); }
    await load();
    if (done) toast(`Added ${done} game${done === 1 ? '' : 's'}`);
    renderTournament();
  });
  $('#tEdit').addEventListener('submit', async e => {
    e.preventDefault();
    try { await api(`/api/tournaments/${tr.id}`, { method: 'PUT', body: Object.fromEntries(new FormData(e.target)) }); await load(); toast('Saved'); renderTournament(); }
    catch (err) { toast(err.message); }
  });
  $('#tDel').onclick = async () => {
    if (!await confirmTourDelete(tr.id)) return;
    try { await api(`/api/tournaments/${tr.id}`, { method: 'DELETE' }); await load(); toast('Tournament deleted'); location.hash = '#stats'; }
    catch (err) { toast(err.message); }
  };
}

// ---------- account and users ----------
async function renderAccount() {
  const main = $('#main');
  main.innerHTML = `
  <h1>${can('admin') ? 'Users and account' : 'Account'}</h1>
  <div class="grid two">
    <div id="usersBox">${can('admin') ? '<section class="card"><p class="loading">Loading users…</p></section>' : ''}</div>
    <div>
      <section class="card"><h2>Signed in as ${esc(me.display_name || me.username)}</h2><p class="sub">Role: ${esc(me.role)}</p>
        <button type="button" class="ghost" id="logout">Sign out</button></section>
      <section class="card"><h2>Change your password</h2>
        <form id="pwForm" class="grid">
          <label>Current password<input name="current" type="password" autocomplete="current-password" required></label>
          <label>New password (10+ characters)<input name="next" type="password" autocomplete="new-password" minlength="10" required></label>
          <button>Change password</button><p class="err" id="pwErr"></p>
        </form></section>
    </div>
  </div>`;
  $('#logout').onclick = async () => {
    try { await api('/api/logout', { method: 'POST' }); } catch { /* ignore */ }
    if (PUBLIC) { me = GUEST; await load(); location.hash = '#stats'; render(); } else { me = null; renderLogin(); }
  };
  $('#pwForm').addEventListener('submit', async e => {
    e.preventDefault(); const f = new FormData(e.target);
    try { await api('/api/password', { method: 'POST', body: { current: f.get('current'), next: f.get('next') } }); e.target.reset(); $('#pwErr').textContent = ''; toast('Password changed'); }
    catch (err) { $('#pwErr').textContent = err.message; }
  });
  if (can('admin')) renderUsers();
}

const ROLES = [['editor', 'Editor: enters and edits stats'], ['viewer', 'Viewer: sees stats only'], ['admin', 'Admin: everything, plus users and backups']];
async function renderUsers() {
  let users;
  try { users = await api('/api/users'); } catch (e) { $('#usersBox').innerHTML = `<section class="card"><p class="err">${esc(e.message)}</p></section>`; return; }
  $('#usersBox').innerHTML = `<section class="card"><h2>Users</h2>
    <ul class="list">${users.map(u => `<li><div><b>${esc(u.display_name || u.username)}</b><div class="m">${esc(u.username)} · ${esc(u.role)}</div></div>
      <div class="row"><button type="button" class="small ghost" data-uedit="${u.id}">Edit</button>${u.id === me.id ? '' : `<button type="button" class="small ghost" data-udel="${u.id}">Delete</button>`}</div></li>`).join('')}</ul>
    <h3 style="margin-top:16px" id="uFormTitle">Add a user</h3>
    <form id="uForm" class="grid">
      <label>Username<input name="username" autocapitalize="none" required pattern="[A-Za-z0-9._\\-]{2,40}"></label>
      <label>Display name<input name="display_name" maxlength="60"></label>
      <label>Role<select name="role">${ROLES.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>
      <label><span id="pwLabel">Password (10+ characters)</span><input name="password" type="password" autocomplete="new-password" minlength="10" required></label>
      <div class="row"><button id="uSave">Add user</button><button type="button" class="ghost" id="uCancel" hidden>Cancel</button></div>
      <p class="err" id="uErr"></p>
    </form></section>`;
  const form = $('#uForm');
  let editing = null;
  document.querySelectorAll('[data-uedit]').forEach(b => b.onclick = () => {
    const u = users.find(x => x.id === +b.dataset.uedit); editing = u;
    form.elements.username.value = u.username; form.elements.username.disabled = true;
    form.elements.display_name.value = u.display_name; form.elements.role.value = u.role;
    form.elements.password.required = false; form.elements.password.value = '';
    $('#pwLabel').textContent = 'New password (leave blank to keep)'; $('#uSave').textContent = 'Save user'; $('#uCancel').hidden = false;
    $('#uFormTitle').textContent = `Edit ${u.username}`; form.elements.display_name.focus();
  });
  $('#uCancel').onclick = renderUsers;
  document.querySelectorAll('[data-udel]').forEach(b => b.onclick = async () => {
    const u = users.find(x => x.id === +b.dataset.udel);
    if (!await confirmBox(`Delete the user ${u.username}? They won't be able to sign in.`)) return;
    try { await api(`/api/users/${u.id}`, { method: 'DELETE' }); toast('User deleted'); renderUsers(); } catch (e) { toast(e.message); }
  });
  form.addEventListener('submit', async e => {
    e.preventDefault(); const body = Object.fromEntries(new FormData(form));
    try {
      if (editing) { await api(`/api/users/${editing.id}`, { method: 'PUT', body }); toast('User saved'); }
      else { await api('/api/users', { method: 'POST', body }); toast('User added'); }
      if (editing && editing.id === me.id) me = await api('/api/me');
      renderNav(); renderUsers();
    } catch (err) { $('#uErr').textContent = err.message; }
  });
}

// ---------- start ----------
(async () => {
  try {
    const cfg = await (await fetch('/api/config')).json();
    PUBLIC = !!cfg.public_view;
    if (cfg.version) $('#foot').textContent = `Hoops ${cfg.version}`;
  } catch { PUBLIC = false; }
  try {
    const r = await fetch('/api/me', { credentials: 'same-origin' });
    if (r.ok) me = await r.json();
    else if (r.status === 401 && PUBLIC) me = GUEST;
    else if (r.status === 401) return renderLogin();
    else throw new Error(`The server answered ${r.status}`);
    await load(); render();
  } catch (e) { $('#main').innerHTML = `<p class="err">${esc(e.message)}</p>`; }
})();
}
