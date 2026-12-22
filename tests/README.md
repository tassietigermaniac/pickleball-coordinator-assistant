# Playwright tests

End-to-end tests for Pickleball Manager. They create clubs, users, players and sessions, so **only run them against a throwaway test instance, never one with real club data.**

## Start a test instance

Run a second copy of the app on port 3002 with its own volume, for example:

```bash
docker build -t pickleball-test .
docker run -d --name pickleball-test -p 3002:3001 \
  -v pickleball-test-data:/app/data \
  -e JWT_SECRET=test-secret-$(openssl rand -hex 8) \
  -e ADMIN_PASSWORD=TestAdminPassword1 \
  -e API_RATE_LIMIT_MAX=0 -e LOGIN_RATE_LIMIT_MAX=5000 \
  pickleball-test
```

The full suite needs the loosened rate limits shown above. Don't use those settings on a public instance.

## Run the tests

```bash
cd tests
npm install
npx playwright install
PLAYWRIGHT_BASE_URL=http://localhost:3002 ADMIN_PASSWORD=TestAdminPassword1 npm test
```

Other scripts: `npm run test:headed`, `npm run test:ui`, `npm run report`.

There is no default admin password: `ADMIN_PASSWORD` must match the test instance.

## Notes

- Tests run one at a time because they share server state.
- Tests that create data use unique names (for example `TestPlayer_${Date.now()}`).
- Screenshots of failures are saved to `test-results/`.
