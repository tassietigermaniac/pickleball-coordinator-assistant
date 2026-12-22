# Agent Instructions

See `CLAUDE.md` for architecture, security rules and code patterns. They apply to every coding assistant working on this repository.

## Testing Safety

- Never run Playwright tests, fake-data scripts or bulk player/user creation against an instance with real club data. Use a separate test instance (see `tests/README.md`).
- Never commit `.env`, databases, backups or browser sign-in state (`tests/auth*.json`).

## UI Density

- Avoid pill overload. Do not render an entire large collection as selectable
  pills/chips by default.
- For player/user/session pickers, prefer search-first controls, capped result
  lists, selected-item summaries, and explicit add/remove rows.
- If a list can exceed about 10 visible items, cap or virtualize it and make
  the overflow state clear instead of wrapping hundreds of chips across the
  page.
