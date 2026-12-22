# Contributing

Thanks for helping improve Pickleball Manager. Bug reports, ideas and pull requests are all welcome.

## Getting set up

Follow **Local development** in the [README](README.md). Before opening a pull request, run:

```bash
npx tsc --noEmit
node --test server/utils/*.test.js server/lib/*.test.js
```

End-to-end tests in `tests/` use Playwright and must point at a throwaway instance. They create clubs, users and players, so never run them against a server with real club data. See `tests/README.md`.

## Project layout

```
src/            Expo / React Native front end (TypeScript)
  screens/      One file per screen
  store/        useAppStore.ts, the single Zustand store
  db/, lib/     API client and fetch wrapper
  utils/        Matchup generation, Elo, validation
server/         Express API (plain JavaScript)
  routes/       One file per resource
  db.js         SQLite schema and migrations
tests/          Playwright end-to-end tests
```

## Rules the codebase follows

- **Security**: every SQL query uses parameterised statements. Validate input on the server before it reaches the database. Never commit secrets, databases or sign-in state.
- **Club scoping**: players, sessions and matches belong to a club. Server queries must filter by `req.clubId`.
- **React Native Web quirks**: don't use `Alert.alert` with more than one button, `window.confirm` or `window.prompt`. They don't work reliably on web. Use an inline confirm (first tap shows Confirm and Cancel buttons) instead.
- Show errors inline (a red banner) rather than hiding them.
- Functional components only.
- Rows of pill buttons need `flexWrap: 'wrap'` so long club names don't overflow.
- Database changes go in `server/db.js` as migrations that are safe to run on an existing database.

`CLAUDE.md` and `AGENTS.md` hold the same guidance for AI coding assistants.

## Pull requests

Keep each pull request focused on one change, describe what it does and how you tested it, and include screenshots for UI changes.
