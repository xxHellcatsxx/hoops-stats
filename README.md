# Hoops

A small self-hosted web app for tracking kids' basketball box scores across seasons and teams. Built to run in Docker on TrueNAS.

- **Several kids**, each with their own stats page.
- **Several teams at once**: a kid can play school and travel in the same season.
- **Seasons** with start and end dates, plus a career view across all of them.
- **Full box score per game**: 2-pointers and 3-pointers made and tried, free throws made and tried, rebounds, assists, steals, blocks, turnovers, fouls, minutes, starts, score and notes. Points and percentages are worked out for you.
- **Stats pages**: per-game averages and totals, filters by season and team, a season-by-season table with a career row, a game log, where the points come from, and a game-by-game trend chart.
- **Personal bests**: each kid's career highs (points, rebounds, assists, steals, blocks, 3-pointers) and firsts (first points, first 3-pointer, first 10- and 20-point games, first double-double), with a ★ in the game log on the game that set each one.
- **Season summary**: a one-page recap per kid and season (or whole career) with averages, shooting, record, best games, season highs and personal bests set that season. Print it, save it as a PDF, or take a screenshot to send to family. Open it from the **Season summary** button on a kid's stats page.
- **Open stats pages**: anyone who can reach the site can look at the stats without signing in (turn this off with `PUBLIC_VIEW=false`).
- **Logins with roles**: admin (everything, plus users and backups), editor (enters and edits games), viewer (sees stats only, useful when `PUBLIC_VIEW` is off). Visitors who aren't signed in can't add, change or download anything.
- **Fix past games**: the **Games** page lists every game entered, newest first, with filters for kid and season and a search box. Tap one to change any detail or stat and save. The game log on a stats page has an **Edit** button on each row too.
- **Works on a phone or a desktop.** Game entry has big + and − buttons and keeps an unsaved game on the device until it's saved.
- **CSV download** of every game, and a one-click full database backup.

Sample kids, teams and games load on first start, marked "sample", so you can click around. Remove them from the Manage page before entering real games.

## Why this stack

Node.js 24 with its built-in web server and SQLite, and plain HTML, CSS and JavaScript in the browser. There are **no npm packages at all**, so there's nothing to `npm install`, nothing to patch for supply-chain alerts, and the image is just `node:24-alpine` plus about 100 KB of app code. All data lives in one SQLite file in a folder you mount, which is easy to snapshot and back up on TrueNAS.

## Install on TrueNAS SCALE

**As a TrueNAS app (recommended):** follow [truenas/README.md](truenas/README.md). TrueNAS pulls the prebuilt image that GitHub publishes from this repo, so you install it from the Apps screen like any other app.

**Or build it yourself** in the TrueNAS shell, if you'd rather not use the published image:

```sh
mkdir -p /mnt/tank/apps/hoops/data && chown 568:568 /mnt/tank/apps/hoops/data
cd /mnt/tank/apps/hoops
git clone https://github.com/xxHellcatsxx/hoops-stats.git app   # needs git 2.42+, this repo uses SHA-256
cd app && cp .env.example .env && nano .env                     # DATA_PATH, ADMIN_USERNAME, ADMIN_PASSWORD
docker compose up -d --build
```

Then open `http://<truenas-ip>:8080`, sign in, and remove the `ADMIN_PASSWORD` line from `.env`.

## First things to set up

1. **Users** page: add your wife as an **editor** so she can enter games. Add anyone who only watches (grandparents, the kids) as a **viewer**.
2. **Manage** page, in this order:
   - **Kids**: name, birth year, a color.
   - **Teams**: for example "Westbrook Middle" (School, 7th grade girls) and "Lady Hawks" (Travel / AAU, 13U).
   - **Seasons**: for example "2026–27 winter", Nov 1 to Mar 15. Travel and school can share a season or have their own.
   - **Who plays where**: link a kid to a team for a season, with a jersey number. Add one line per team, so a kid on two teams this winter gets two lines. The game form uses this to list only that kid's teams.
3. **Add game**: pick the kid, season and team, type in the date and opponent, then the numbers from the scorebook. Save.
4. **Games**: to fix a game already entered, open it here (or tap **Edit** in a kid's game log), change what's wrong and tap **Save changes**. Anything you don't touch stays as it was.
5. **Tournaments**: on the game form, pick the tournament under **Tournament**, or choose **New tournament…** and give it a name and its first and last day. Open a tournament from the kid's stats page to see its games, record and averages, or to add games you already entered.

Adding a new kid, team or season later is the same: add it on Manage, then link it under "Who plays where".

## Reaching it from outside your home

You have two good options. Either way, **don't forward port 8080 on your router**: that would send passwords over plain HTTP.

- **VPN (simplest and safest):** use your UniFi gateway's WireGuard VPN or Teleport, or Tailscale, on each phone. The app stays private to your network and you can leave `COOKIE_SECURE=false`.
- **HTTPS reverse proxy:** put it behind your Traefik (or Nginx Proxy Manager) with a Let's Encrypt certificate, for example `hoops.yourdomain.com` pointing at `<truenas-ip>:8080`. Then set these in `.env` and restart:

  ```sh
  COOKIE_SECURE=true
  TRUST_PROXY=true
  ```

  `COOKIE_SECURE` makes sign-in cookies HTTPS-only. `TRUST_PROXY` lets the app see the visitor's real address, so the login lockout (8 failed tries per address, 15 minutes) works per person and not per proxy. Only turn `TRUST_PROXY` on when the app is reachable only through the proxy.

If the app is reachable from outside your home with `PUBLIC_VIEW` on (through a reverse proxy, say), anyone with the address can see the kids' stats. Set `PUBLIC_VIEW=false` if that isn't what you want. Over a VPN only your own devices can reach it.

Phones can add the site to the home screen and it opens like an app.

## Backups

- Snapshot the `data` dataset on a schedule in TrueNAS (Data Protection > Periodic Snapshot Tasks). That's the whole database.
- Admins can also download a full backup from **Manage > Download full backup**. To restore one, stop the app, replace `hoops.db` in the data folder with the backup file (and delete `hoops.db-wal` and `hoops.db-shm`), then start it again.
- **Manage > Download games (CSV)** gives a spreadsheet of every game.

## Updating

As a TrueNAS app, see [truenas/README.md](truenas/README.md#updating). If you built it yourself: `git pull && docker compose up -d --build`.

The database upgrades itself on start when a new version changes it. Before an upgrade changes it, the app saves a copy next to it, for example `hoops-before-v3.db`.

## Versions

Hoops uses plain [semantic versions](https://semver.org) like `1.1.0`, and **every change gets a new version**, however small:

- **Patch** (`1.1.0` to `1.1.1`): a fix that changes nothing else.
- **Minor** (`1.1.1` to `1.2.0`): something new, like a page or a stat.
- **Major** (`1.2.0` to `2.0.0`): a change that needs you to do something, like new settings.

To make a change: set the new version in `app/VERSION` and in `package.json` (they must match), add a line to [CHANGELOG.md](CHANGELOG.md), then push to `main`. The build publishes the image as `latest`, as the version (`1.1.0`) and as major.minor (`1.1`), and tags the commit `v1.1.0` in git. It stops if the version was already used by another commit, so a change can't go out without a bump.

The version shows at the bottom of every page and at `/api/health`.

## How stats are counted

- FG (field goals) = 2-pointers + 3-pointers. FG% = all field goals made ÷ tried.
- Points = 2 × 2-pointers made + 3 × 3-pointers made + free throws made.
- Rebounds are one number per game. Games entered before December 2026 had offensive and defensive rebounds kept apart; the upgrade added them together into that one number.
- Per-game numbers divide by games played in the filter you've picked.
- A tournament is a named group of games for one team in one season, with whatever dates it runs. Its record and averages come from the games grouped under it. "Tournament games only" also includes games marked Tournament that aren't grouped yet. Deleting a tournament keeps its games.
- A win or loss shows when both scores are filled in.
- A career high counts when a game beats the kid's best from every earlier game, across all seasons and teams. Going from none to some (the first block, say) counts as a first, not a career high. Firsts count from the first game entered in Hoops.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `DATA_PATH` | `./data` | Folder on the host for the database (compose only) |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | none | Create the first admin. Used only when there are no users yet |
| `PUBLIC_VIEW` | `true` | Anyone who can open the site sees the stats pages without signing in. `false` requires a login for everything |
| `SEED_SAMPLE` | `true` | Load sample data on first start |
| `COOKIE_SECURE` | `false` | HTTPS-only sign-in cookies. Turn on behind HTTPS |
| `TRUST_PROXY` | `false` | Read the visitor's address from the proxy |
| `SESSION_DAYS` | `30` | How long a sign-in lasts |
| `PORT` | `8080` | Port inside the container |

Forgot the only admin password? Stop the app, then run
`docker compose run --rm hoops node -e "const s=require('./db');const d=s.open('/data/hoops.db');d.prepare('UPDATE users SET pw_hash=? WHERE username=?').run(s.hashPassword('NEW-LONG-PASSWORD'),'mike')"`
with your own username and new password, and start it again.

## Developing

Needs Node.js 22.13 or later.

```sh
npm run dev     # http://localhost:8080, admin / admin-password-1, data in ./data
npm test        # starts a throwaway server and runs the API checks
```

Code layout: `app/server.js` (web server and API), `app/db.js` (schema, passwords, sample data), `app/public/` (the web pages; `stats.js` holds the stat math, personal bests and season summaries, and the tests check it too).
