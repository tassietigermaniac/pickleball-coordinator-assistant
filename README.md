# Pickleball Manager

A self-hosted web app for small pickleball clubs. Coordinators use it on the day to run sessions: pick who is playing, generate fair games across courts, push rounds to players' phones, record scores, and keep ratings and stats up to date. It runs as a single Docker container with a SQLite database, so a club can host it on a spare PC, a NAS or a small VPS.

## Features

- **Sessions and live rounds**: choose who's playing, generate games for any number of courts, handle late arrivals and early leavers, and publish each round so players can see their court.
- **Game modes**
  - **Skill**: balanced teams by rating.
  - **Variety**: minimises repeat partners and opponents using session history.
  - **King of the Court**: winners move up a court, losers move down.
  - **Intercourt battle**: four players per court play all three 2v2 pairings.
  - Rating-order and development modes for coaching nights.
- **Ratings and stats**: Elo-style ratings (1 to 10), ranked and unranked games, leaderboards with sorting, personal stats and match history.
- **Tournaments**: divisions, seeded or random draws, brackets, CSV/TSV player and event import, and a public bracket page.
- **Clubs and roles**: multiple clubs on one install, with superuser, admin, coordinator and viewer roles.
- **Extras**: OpenSports attendee import, in-app messages and notifications, email via Resend (verification, password reset, access requests), CSV/Excel export, and seven colour themes.

## Quick start (Docker)

You need Docker with the Compose plugin.

```bash
git clone https://github.com/tassietigermaniac/pickleball-coordinator-assistant.git
cd pickleball-coordinator-assistant
cp .env.example .env
# Edit .env and set JWT_SECRET and ADMIN_PASSWORD (see below)
docker compose up -d --build
```

Open http://localhost:3001 and sign in as `admin` with the `ADMIN_PASSWORD` you chose. Change it under More, then create your club, add players and start a session.

Generate a strong `JWT_SECRET` with:

```bash
openssl rand -base64 48
```

Data lives in the `pickleball-data` Docker volume. Back it up by copying `/app/data` out of the container, for example `docker cp pickleball-app:/app/data ./backup`.

To put it on the internet, run it behind a reverse proxy that handles HTTPS (Caddy, Nginx, Traefik, Cloudflare Tunnel and so on), then set `PUBLIC_APP_URL`, `ALLOWED_ORIGIN` and `TRUST_PROXY` in `.env`.

## Configuration

| Variable | Required | Default | What it does |
|---|---|---|---|
| `JWT_SECRET` | Yes | | Signs login tokens. The server refuses to start without it. Keep it secret and never commit it. |
| `ADMIN_PASSWORD` | First run | | Password for the `admin` account created on a fresh database. The server refuses to create the account without it. |
| `DEFAULT_CLUB_NAME` | No | `My Club` | Name of the club created on a fresh database. You can rename it in the app. |
| `PORT` | No | `3001` | Port inside the container. |
| `PUBLIC_APP_URL` | No | `http://localhost:3001` | The address people use. Used in emails and as the default allowed origin. |
| `ALLOWED_ORIGIN` | No | `PUBLIC_APP_URL` | Comma-separated CORS origins. |
| `TRUST_PROXY` | No | `false` | Express proxy trust setting. Set it to the number of proxy hops, or the proxy's address, when behind a reverse proxy. |
| `API_RATE_LIMIT_MAX` | No | `2000` | API requests per address per 15 minutes. |
| `LOGIN_RATE_LIMIT_MAX` | No | `30` | Failed sign-ins per address per 30 minutes. |
| `RESEND_API_KEY`, `RESEND_FROM` | No | | Turn on email through [Resend](https://resend.com). |
| `ACCESS_REQUEST_EMAIL` | No | | Where access requests from the sign-in screen are sent. |
| `MESSAGING_ENABLED`, `NOTIFICATIONS_ENABLED` | No | `false` | Turn on in-app messages and notifications. |
| `ADMIN_RESET_ENABLED` | No | `false` | Dangerous data-reset endpoint for superusers. Leave off. |

See `.env.example` for the full list with comments.

## Local development

The app calls the API on the same origin (`/api`), so the simplest local setup is to build the web app into the server's `public` folder and run the server:

```bash
npm install                     # frontend (Expo, React Native Web)
(cd server && npm install)      # backend (Express, better-sqlite3)

npx expo export --platform web  # builds to dist/
rm -rf server/public && cp -r dist server/public

cd server
JWT_SECRET=dev-secret ADMIN_PASSWORD=dev-password node index.js
# open http://localhost:3001 (data is stored in server/data/)
```

Re-run the export and copy after front-end changes, or just rebuild the container with `docker compose up -d --build`.

Checks:

```bash
npx tsc --noEmit
node --test server/utils/*.test.js server/lib/*.test.js
```

End-to-end Playwright tests live in `tests/` and must run against a separate test instance, never one with real club data. See `tests/README.md`.

## Tech stack

Expo and React Native (web target) with TypeScript and Zustand on the front end; Node.js, Express and better-sqlite3 on the back end; JWT auth; one Docker image that serves both the static app and the API.

## Contributing and security

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). To report a security problem, see [SECURITY.md](SECURITY.md) rather than opening a public issue.

## Credits

Pickleball Manager was created by Matthew ([@tassietigermaniac](https://github.com/tassietigermaniac)) for a local club, built with help from Claude and Codex. It was inspired by pickleheads.com and matchuptennis.app.

## Licence

[MIT](LICENSE). You're free to use, change and share it, including commercially. Please keep the copyright notice, and a mention of the original project in your README is appreciated.
