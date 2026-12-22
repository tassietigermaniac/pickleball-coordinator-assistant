# Security policy

## Reporting a vulnerability

Please don't open a public issue for security problems. Use GitHub's private vulnerability reporting instead: go to the repository's **Security** tab and choose **Report a vulnerability**.

Include what you found, how to reproduce it, and which version or commit you tested. You should get a reply within a week.

## Running your own instance safely

- Set a long random `JWT_SECRET` (for example `openssl rand -base64 48`) and never commit it. If it ever leaks, change it and restart: everyone has to sign in again, and any token made with the old secret stops working.
- Choose a strong `ADMIN_PASSWORD` for first run, then change the admin password in the app.
- Serve the app over HTTPS behind a reverse proxy, and set `TRUST_PROXY` to match your proxy so login rate limits see real client addresses.
- Leave `ADMIN_RESET_ENABLED=false` unless you are deliberately wiping data after a backup.
- Back up the `pickleball-data` volume regularly.

## Known upstream advisories

`npm audit` on the front-end build reports advisories in Expo's transitive build dependencies (such as `@xmldom/xmldom` and PostCSS). They are used only while building the static web app and are not shipped in the server image. They will be picked up when Expo releases fixes.
