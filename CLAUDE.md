# Pickleball Manager App

## What this is
A self-hosted web app for small Pickleball clubs to manage sessions, generate matchups, and track player stats. Inspired by pickleheads.com and matchuptennis.app but fully self-hosted via Docker. MIT licensed.

## Stack
- **Frontend**: React Native with Expo (web target via Metro bundler), deployed as static files
- **State**: Zustand with `get()`/`set()` pattern — no Redux
- **Backend**: Node.js/Express with better-sqlite3 (synchronous SQLite)
- **Auth**: JWT (30-day tokens), stored in localStorage as `pb_auth_token`
- **Deployment**: Docker (single container serves both frontend static files and API on port 3001)
- TypeScript throughout the frontend; plain JS on the server

## Architecture
```
/src                  React Native frontend
  /screens            One file per screen (Players, Matchup, RecordResult, Stats, Sessions, More)
  /store              useAppStore.ts — single Zustand store for all state
  /db                 database.ts — API client layer (calls /api/* endpoints)
  /lib                api.ts — fetch wrapper with auth token + club header injection
  /utils              validation.ts, matchups.ts, elo.ts
  /navigation         AppNavigator.tsx — bottom tab navigator
/server               Express backend
  /routes             players.js, matches.js, sessions.js, auth.js, clubs.js, opensports.js
  db.js               SQLite schema + migrations
  index.js            Express app entry point
```

## Roles
- **admin** — full access, can manage clubs and all users, sees all clubs' data
- **coordinator** — manages players/sessions for their assigned club
- **viewer** — read-only, can view but not modify anything

## Club scoping
- Every player, session, and match has a `clubId` FK
- Requests are filtered by `req.clubId` (set from JWT) on the server
- Admin can switch club context via `X-Club-Id` header, managed by `selectedClubId` in store
- `isAllClubs` flag on req when admin selects "all clubs" view

## Security rules (non-negotiable)
- All DB queries must use parameterised statements — no raw string interpolation
- No sensitive data in AsyncStorage — use Expo SecureStore
- Validate and sanitise all user inputs before they touch the DB
- JWT_SECRET must be set at startup or server exits (process.exit)
- Login is rate-limited (express-rate-limit): 30 attempts per 30 minutes
- Never run automated tests, fake-data testing, or fake player/user creation
  against an instance with real club data. Use a separate test instance.

## Critical web platform notes
- **Never use `Alert.alert` with multiple buttons on web** — on React Native Web, multi-button alerts render as a single OK button and the action callbacks never fire. Use inline confirmation UI (state toggle showing confirm/cancel buttons) instead.
- **Never use `window.confirm` or `window.prompt`** — these are blocked or unreliable in some browsers (Firefox). Use inline UI instead.
- `window.alert` is acceptable for simple one-way notifications (debug tools only).
- `Alert.alert` with a single button (errors/info) is OK on web as it maps to `window.alert`.

## Code style
- Functional components only, no class components
- Always show and fix errors — never hide them
- Add error boundaries around all screens
- `useFocusEffect` for per-tab data refresh (fires on focus from another tab)
- `navigation.addListener('tabPress', ...)` for reset when tapping the already-active tab
- Inline error display (red banner) preferred over Alert.alert for form validation on web
- `flexWrap: 'wrap'` required on any row of pill buttons that may contain long club names

## Key patterns

### Inline confirmation (replaces window.confirm / Alert with actions)
```tsx
const [confirmId, setConfirmId] = useState<number | null>(null);
// First tap: setConfirmId(id)
// Second tap on confirm button: doAction(id); setConfirmId(null)
// Cancel: setConfirmId(null)
```

### Tab focus refresh
```tsx
useFocusEffect(useCallback(() => { loadPlayers(); }, []));
```

### Tab press reset (when already on that tab)
```tsx
useEffect(() => {
  const unsub = (navigation as any).addListener('tabPress', () => setView('menu'));
  return unsub;
}, [navigation]);
```

### Store error message format
Errors from the server are plain strings (the `error` field from JSON response).
The api.ts wrapper throws `new Error(payload.error)`, so catch with:
```ts
set({ error: err instanceof Error ? err.message : String(err) });
```

## Database schema (key tables)
```sql
players     (id, name, rating, wins, losses, pointsWon, pointsLost, clubId, createdAt)
            UNIQUE(name, clubId)
matches     (id, team1Score, team2Score, sessionId, courtNumber, isRanked, clubId, playedAt)
match_players (matchId, playerId, team, ratingDelta)
sessions    (id, name, isActive, clubId, createdAt)
clubs       (id, name, createdAt)
users       (id, username, passwordHash, role, clubId, createdAt)
```

## Deployment
- Single Docker container on port 3001 serves the static web build and the API
- `docker compose up -d --build` using `docker-compose.yml` and `.env`
- Data persisted in Docker volume `pickleball-data` (`/app/data` in the container)
- Environment: JWT_SECRET (required), ADMIN_PASSWORD (required on first run), PORT (default 3001), PUBLIC_APP_URL, ALLOWED_ORIGIN, TRUST_PROXY; see `.env.example`

## Game modes
- **Skill** — balanced teams by rating
- **Variety** — minimises repeated opponents using session history
- **King of the Court (KoTC)** — winners move up, losers move down each round
  - `kotcResults` in store tracks recorded court results
  - `kotcNumCourts` / `kotcPlayerCount` track session dimensions
  - If players join/leave mid-session, court count clamps to `floor(available/4)`

## Ratings
- Elo-style adjustment via `src/utils/elo.ts`
- Range clamped to 1–10
- Unranked matches record results but do not affect ratings/stats
- `isRanked` field on matches (1 = ranked, 0 = unranked)

## OpenSports sync
- Server route `/api/opensports/attendees?url=...` fetches `__NEXT_DATA__` from opensports.net SSR pages
- Only opensports.net hostname is allowed (validated server-side)
- Frontend `syncOpenSports` action: normalises names, adds missing players, marks non-attendees unavailable
- Logs sync details to browser console (`[OpenSports Sync]`) for debugging

## Testing
- Server unit tests: `node --test server/utils/*.test.js server/lib/*.test.js`
- Playwright tests in `/tests/` run against a separate test instance (default http://localhost:3002), never one with real club data
- Admin credentials for tests: username `admin`, password from `ADMIN_PASSWORD` env var
- See `/tests/README.md` for setup and usage

## Notable features
- **Intercourt Battle** — groups 4 players per court, generates all 3 × 2v2 pairings; `intercourt` GameType; Random/Skilled grouping strategy; physical-court grouped layout on both Matchup and Record screens; 0-0 skips a matchup without recording
- **Themes** — `src/theme/theme.tsx`; `ThemeProvider` in `App.tsx`; Classic Court / Midnight / Ocean / Sunset / Forest / Slate / Rose; per-user localStorage preference; accessible via More → Appearance (all roles)
- **Per-user planning state** — `user_planning_states` DB table keyed by `(userId, clubId)`; active-player availability and generated courts persist per user; coordinators plan independently
- **Session notes** — `sessions.notes` column (500-char, plain text); `PUT /api/sessions/:id/notes`; notes preview in session list; notes card in session detail
- **Session players editor** (Claude) — `src/components/SessionPlayersEditor.tsx` is the one place to choose who plays in the current session; used by Games guided setup step 1 and Live → Manage players. The Players tab is roster management only (no tick boxes); deleting a player needs an inline confirm inside Edit. New players added from the editor need an explicit "Add new player" confirm and start at a provisional 5.0 rating
