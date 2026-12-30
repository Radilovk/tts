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
- **No paid script tests to try out prompts** (the owner, 28.12.2026: the tests had cost more than the films). A change to the
  writer is worked out for free first: read the last run's text, plan, log and token counts; write the sample script yourself by
  the brief and check its facts in the free sources. A paid run is for a film the owner has approved to make.
- **A script you write is written in English** (the owner, 28.12.2026); that is the original the film speaks. Its Bulgarian is made by
  the Google model from the English — said anew, not translated word for word ("a head stuffed with cotton" is an English idiom and
  a wrong picture in Bulgarian): `scripts/video/polish.mjs`, a paid run of a few cents, or by the owner.
- **Every script first finds today's belief** (the owner, 29.12.2026): what most people do, believe and pay for now, what marketing, services
  and business promise them (looked up, not from memory), and refutes that, in its strongest form, where it is simplified or harmful;
  never a straw man, a fashion of years ago or a settled principle. The viewer is not given an action most people do not do.
- **The principles made with the detox film hold for every film, on any subject** (the owner, 30.12.2026): `video/CONCEPT.md`, the section
  „Принципите от филма за детокса“. Read it before writing a script or changing the edit. A new principle goes into the system and that
  table, worded without the film's subject. A film that opens with a teaser gets the channel's intro by itself (`scripts/video/intro.mjs`).
- No workflow may start a paid run on push or on a timer (the night studio is the owner's own, paid by
  each book's key).
