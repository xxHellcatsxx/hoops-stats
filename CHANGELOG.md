# Changelog

Every change gets a new version (see "Versions" in the README). Newest first.

## 1.2.0 (2026-12-24)

- Tournaments: group games under a named tournament for one team and season, on whatever dates it runs. Pick a tournament, or start a new one, right on the game form.
- Each tournament has its own page with its games, record and per-game averages. Editors can add games they already entered from there, and edit or delete the tournament (its games stay).
- The stats page lists each tournament the kid played, and a Games filter shows all games, tournament games only, or one tournament.
- Tournaments show in the season summary, the game log, the Games page search and the CSV export.
- The database upgrades itself and saves a copy first (`hoops-before-v3.db`). Existing games keep all their stats and start out in no tournament.
- The kid tabs now show only on the stats page, as intended.

## 1.1.0 (2026-12-23)

- The version shows at the bottom of every page and at `/api/health`, and each change is published as its own image tag (`1.1.0`, `1.1`) and git tag (`v1.1.0`).
- Personal bests: career highs and firsts on each kid's stats page, with a ★ in the game log.
- Season summary: a one-page recap per kid and season (or career) to print, save as a PDF or screenshot.
- Games page to find and fix any past game; Edit is the first column in the game log; saving an edit keeps fields you didn't touch.
- TrueNAS instructions explain how to get update notices.

## 1.0.0 (2026-12-16)

- First release: kids, teams, seasons and box scores, stats pages, logins with roles, CSV and backups, TrueNAS app. Rebounds are one number.
