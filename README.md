# Hoops stats

A small self-hosted web app for tracking kids' basketball box scores across seasons and teams. Built to run in Docker on TrueNAS.

- **Several kids**, each with their own stats page.
- **Several teams at once**: a kid can play school and travel in the same season.
- **Seasons** with start and end dates, plus a career view across all of them.
- **Full box score per game**: 2-pointers and 3-pointers made and tried, free throws made and tried, offensive and defensive rebounds, assists, steals, blocks, turnovers, fouls, minutes, starts, score and notes. Points and percentages are worked out for you.
- **Stats pages**: per-game averages and totals, filters by season and team, a season-by-season table with a career row, a game log, where the points come from, and a game-by-game trend chart.
- **Logins with roles**: admin (everything, plus users and backups), editor (enters and edits games), viewer (sees stats only).
- **Works on a phone or a desktop.** Game entry has big + and − buttons and keeps an unsaved game on the device until it's saved.
- **CSV download** of every game, and a one-click full database backup.

Sample kids, teams and games load on first start, marked "sample", so you can click around. Remove them from the Manage page before entering real games.

## Why this stack

Node.js 24 with its built-in web server and SQLite, and plain HTML, CSS and JavaScript in the browser. There are **no npm packages at all**, so there's nothing to `npm install`, nothing to patch for supply-chain alerts, and the image is just `node:24-alpine` plus about 100 KB of app code. All data lives in one SQLite file in a folder you mount, which is easy to snapshot and back up on TrueNAS.

## Install on TrueNAS SCALE

These steps use the TrueNAS shell (System > Shell, or SSH). TrueNAS SCALE 24.10 or later ships Docker and the `docker compose` command.

1. **Make a dataset** for the app, for example `tank/apps/hoops`, and inside it a `data` folder owned by the apps user:

   ```sh
   mkdir -p /mnt/tank/apps/hoops/data
   chown 568:568 /mnt/tank/apps/hoops/data
   ```

2. **Get the code** into the dataset:

   ```sh
   cd /mnt/tank/apps/hoops
   git clone https://github.com/<you>/hoops-stats.git app
   cd app
   ```

3. **Set it up:**

   ```sh
   cp .env.example .env
   nano .env
   ```

   Set `DATA_PATH=/mnt/tank/apps/hoops/data`, pick your admin username, and set `ADMIN_PASSWORD` to something long (10+ characters).

4. **Start it:**

   ```sh
   docker compose up -d --build
   docker compose logs -f     # look for "Created admin user"
   ```

5. Open `http://<truenas-ip>:8080` and sign in. Then delete the `ADMIN_PASSWORD` line from `.env`. It's only used on the very first start.

If you'd rather manage it from the TrueNAS Apps screen, build the image once in the shell (`docker compose build`), then use **Apps > Discover > Custom App > Install via YAML** and paste `docker-compose.yml` with the `build: .` line removed and the `env_file` replaced by an `environment:` block with the same values.

## First things to set up

1. **Users** page: add your wife as an **editor** so she can enter games. Add anyone who only watches (grandparents, the kids) as a **viewer**.
2. **Manage** page, in this order:
   - **Kids**: name, birth year, a color.
   - **Teams**: for example "Westbrook Middle" (School, 7th grade girls) and "Lady Hawks" (Travel / AAU, 13U).
   - **Seasons**: for example "2026–27 winter", Nov 1 to Mar 15. Travel and school can share a season or have their own.
   - **Who plays where**: link a kid to a team for a season, with a jersey number. Add one line per team, so a kid on two teams this winter gets two lines. The game form uses this to list only that kid's teams.
3. **Add game**: pick the kid, season and team, type in the date and opponent, then the numbers from the scorebook. Save.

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

Phones can add the site to the home screen and it opens like an app.

## Backups

- Snapshot the `data` dataset on a schedule in TrueNAS (Data Protection > Periodic Snapshot Tasks). That's the whole database.
- Admins can also download a full backup from **Manage > Download full backup**. To restore one, stop the app, replace `hoops.db` in the data folder with the backup file (and delete `hoops.db-wal` and `hoops.db-shm`), then start it again.
- **Manage > Download games (CSV)** gives a spreadsheet of every game.

## Updating

```sh
cd /mnt/tank/apps/hoops/app
git pull
docker compose up -d --build
```

The database upgrades itself on start when a new version changes it.

## How stats are counted

- FG (field goals) = 2-pointers + 3-pointers. FG% = all field goals made ÷ tried.
- Points = 2 × 2-pointers made + 3 × 3-pointers made + free throws made.
- Rebounds = offensive + defensive.
- Per-game numbers divide by games played in the filter you've picked.
- A win or loss shows when both scores are filled in.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `DATA_PATH` | `./data` | Folder on the host for the database (compose only) |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | none | Create the first admin. Used only when there are no users yet |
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

Code layout: `app/server.js` (web server and API), `app/db.js` (schema, passwords, sample data), `app/public/` (the web pages).
