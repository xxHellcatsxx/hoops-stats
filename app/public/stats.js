'use strict';
// Stat math shared by the web page and the tests: box score lines, totals,
// personal bests and season summaries. Loaded in the browser as window.HoopsStats.
(function (root, make) {
  const api = make();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HoopsStats = api;
})(typeof self !== 'undefined' ? self : this, () => {
  const KEYS = ['minutes', 'fg2m', 'fg2a', 'fg3m', 'fg3a', 'ftm', 'fta', 'reb', 'ast', 'stl', 'blk', 'tov', 'pf'];

  // FG (field goals) = 2-pointers + 3-pointers. Points = 2 x 2PM + 3 x 3PM + FTM.
  const line = g => {
    const o = {};
    for (const k of KEYS) o[k] = +g[k] || 0;
    o.fgm = o.fg2m + o.fg3m; o.fga = o.fg2a + o.fg3a; o.pts = 2 * o.fg2m + 3 * o.fg3m + o.ftm;
    return o;
  };
  const total = games => {
    const t = { gp: games.length, gs: 0 };
    for (const g of games) { const l = line(g); for (const k in l) t[k] = (t[k] || 0) + l[k]; t.gs += g.started ? 1 : 0; }
    return t;
  };
  const result = g => {
    if (g.team_score == null || g.opp_score == null) return '';
    return g.team_score > g.opp_score ? 'W' : g.team_score < g.opp_score ? 'L' : 'T';
  };
  const byDate = (a, b) => a.game_date.localeCompare(b.game_date) || a.id - b.id;

  // Stats that get a "career high" flag, with their names.
  const BEST_STATS = [['pts', 'points'], ['reb', 'rebounds'], ['ast', 'assists'], ['stl', 'steals'], ['blk', 'blocks'], ['fg3m', '3-pointers']];
  const BIG = ['pts', 'reb', 'ast', 'stl', 'blk'];
  // Firsts, counted from the first game entered in Hoops.
  const MILESTONES = [
    ['first_pts', 'First points', l => l.pts > 0],
    ['first_3', 'First 3-pointer', l => l.fg3m > 0],
    ['first_10', 'First 10-point game', l => l.pts >= 10],
    ['first_20', 'First 20-point game', l => l.pts >= 20],
    ['first_dd', 'First double-double', l => BIG.filter(k => l[k] >= 10).length >= 2],
  ];

  // One kid's games in any order -> what each game set, plus the current career highs.
  // A career high is flagged only when it beats a real best from an earlier game, so a kid's first game sets none.
  function personalBests(games) {
    const byGame = new Map();
    const highs = {};
    const firsts = [];
    const seen = new Set();
    const sorted = [...games].sort(byDate);
    sorted.forEach(g => {
      const l = line(g); const marks = [];
      for (const [k, name] of BEST_STATS) {
        const best = highs[k];
        if (!best) { highs[k] = { value: l[k], game: g }; continue; }
        if (l[k] > best.value) {
          // Going from none to some is a first, not a career high, so only beat a real earlier best.
          if (best.value > 0) marks.push({ kind: 'high', stat: k, value: l[k], label: `Career high: ${l[k]} ${l[k] === 1 && name.endsWith('s') ? name.slice(0, -1) : name}` });
          highs[k] = { value: l[k], game: g };
        }
      }
      for (const [key, label, test] of MILESTONES) {
        if (seen.has(key) || !test(l)) continue;
        seen.add(key); marks.push({ kind: 'first', key, label }); firsts.push({ key, label, game: g });
      }
      if (marks.length) byGame.set(g.id, marks);
    });
    for (const k of Object.keys(highs)) if (!highs[k].value) delete highs[k];
    return { byGame, highs, firsts };
  }

  // A kid's season (or any set of games): record, totals, averages, best games, what they set.
  // careerGames is every game the kid has, so bests are judged against their whole history.
  function seasonSummary(games, careerGames = games) {
    const t = total(games);
    const rec = { w: 0, l: 0, t: 0 };
    for (const g of games) { const r = result(g); if (r === 'W') rec.w++; else if (r === 'L') rec.l++; else if (r === 'T') rec.t++; }
    const per = k => (t.gp ? Math.round(10 * t[k] / t.gp) / 10 : 0);
    const pct = (m, a) => (a ? Math.round(1000 * m / a) / 10 : null);
    const ids = new Set(games.map(g => g.id));
    const pb = personalBests(careerGames);
    const set = [];
    for (const g of [...games].sort(byDate)) for (const m of pb.byGame.get(g.id) || []) set.push({ ...m, game: g });
    const seasonHighs = {};
    for (const [k] of BEST_STATS) {
      let best = null;
      for (const g of [...games].sort(byDate)) { const v = line(g)[k]; if (v > 0 && (!best || v > best.value)) best = { value: v, game: g }; }
      if (best) seasonHighs[k] = best;
    }
    const top = [...games].sort((a, b) => line(b).pts - line(a).pts || byDate(a, b)).slice(0, 3);
    return {
      gp: t.gp, gs: t.gs, record: rec, totals: t,
      avg: { pts: per('pts'), reb: per('reb'), ast: per('ast'), stl: per('stl'), blk: per('blk'), minutes: per('minutes') },
      pct: { fg: pct(t.fgm, t.fga), fg3: pct(t.fg3m, t.fg3a), ft: pct(t.ftm, t.fta) },
      seasonHighs, topGames: top, set, careerHighsInSeason: Object.fromEntries(Object.entries(pb.highs).filter(([, h]) => ids.has(h.game.id))),
    };
  }

  // A tournament's games (or any group): record, totals and per-game averages.
  function groupSummary(games) {
    const t = total(games);
    const rec = { w: 0, l: 0, t: 0 };
    for (const g of games) { const r = result(g); if (r === 'W') rec.w++; else if (r === 'L') rec.l++; else if (r === 'T') rec.t++; }
    const per = k => (t.gp ? Math.round(10 * t[k] / t.gp) / 10 : 0);
    const pct = (m, a) => (a ? Math.round(1000 * m / a) / 10 : null);
    const dates = games.map(g => g.game_date).sort();
    return {
      gp: t.gp, gs: t.gs, record: rec, totals: t, first: dates[0] || null, last: dates[dates.length - 1] || null,
      avg: { pts: per('pts'), reb: per('reb'), ast: per('ast'), stl: per('stl'), blk: per('blk'), tov: per('tov'), minutes: per('minutes') },
      pct: { fg: pct(t.fgm, t.fga), fg3: pct(t.fg3m, t.fg3a), ft: pct(t.ftm, t.fta) },
    };
  }

  // Games grouped by tournament: one summary per tournament, newest first. Games in no tournament are left out.
  function byTournament(games) {
    const groups = new Map();
    for (const g of games) {
      if (!g.tournament_id) continue;
      if (!groups.has(g.tournament_id)) groups.set(g.tournament_id, []);
      groups.get(g.tournament_id).push(g);
    }
    return [...groups.entries()]
      .map(([id, gs]) => ({ tournament_id: id, games: [...gs].sort(byDate), ...groupSummary(gs) }))
      .sort((a, b) => b.first.localeCompare(a.first) || b.tournament_id - a.tournament_id);
  }

  // A tournament game is one grouped under a tournament, or one marked Tournament that isn't grouped yet.
  const isTournamentGame = g => !!g.tournament_id || g.game_type === 'Tournament';

  return { line, total, result, BEST_STATS, MILESTONES, personalBests, seasonSummary, groupSummary, byTournament, isTournamentGame };
});
