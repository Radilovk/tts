# Rules for agents in this repository

- **Paid runs only with the owner's explicit permission, each time.** Paid = anything that calls the
  models or paid search with the repository's keys: the "Script" workflow (scripts and footage
  checks), "Make video", a dub, or running `make-video.mjs` / `dub.mjs` with real keys. Before asking,
  say what it would cost (README: the test ladder). Permission for one run is not permission for the next.
- **Free checks need no permission**: syntax and lint, `node --test scripts/video/test/*.test.mjs`,
  the render test, replaying a recorded cassette (`scripts/video/test/rerun.mjs`, no keys), single
  lookups on free public sources (Wikidata, Commons).
- Prefer a replay of the last cassette over a new paid check; ask for a paid check only when the change
  asks the models something new that no recording holds.
- No workflow may start a paid run on push or on a timer (the night studio is the owner's own, paid by
  each book's key).
