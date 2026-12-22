export const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3002';
export const ADMIN_USER = process.env.ADMIN_USER || 'admin';

// No built-in default: staging is publicly reachable, so its admin password
// must not live in the repo. scripts/staging-test.cmd sets this from
// STAGING_ADMIN_PASSWORD in .env.
const adminPassword = process.env.ADMIN_PASSWORD;
if (!adminPassword) {
  throw new Error(
    'ADMIN_PASSWORD is not set. Run the suite with scripts\\staging-test.cmd, or set ADMIN_PASSWORD to the staging admin password.',
  );
}
export const ADMIN_PASSWORD: string = adminPassword;

export const AUTH_STATE = process.env.PLAYWRIGHT_AUTH_STATE || 'auth.staging.json';
