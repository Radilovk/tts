# The channel's intro (ident), 9.2 s

The film's last word ends and the picture stops on that very frame (0 s); the word rings out in a hall and nothing happens for
about a second and a half: the viewer needs that time to take the word in. Then the camera draws back, slowly at first, and
the picture turns out to be one chamber of the channel's spiral; the whole is seen nearly still (about 4–5.2 s), then the dive,
the hit at 6.7 s, the emblem and the name; from 8.7 s the first picture of the story opens out of the emblem's heart.
Every film with a teaser gets it by itself: `scripts/video/intro.mjs`.

What is the same in every film was drawn once: `base.mp4` (black where the film's two pictures come) and `matte.mp4` (how much of them each
point shows). `scripts/video/intro.mjs` puts each film's own in — its last frame before the intro, its first after it — in half a minute, with
no browser. `ident.flac` is the music, `hall-*.flac` the hall in which the last word and its blow ring out (`hall.json`: how loud).

To change the drawing (`src/ident.html`; needs Playwright), draw it again: `node bake.js work 0 3`, `… 1 3`, `… 2 3` side by side (a few
minutes), then `node bake.js work join`. The camera is in both `ident.html` and `intro.mjs` (`chamber`): change them together. For a look at
single moments: `node run.js frames 0 2.5 6.7` (`src/last.jpg` and `src/next.jpg` are the detox film's two pictures). The music: `python3 snd.py`
(needs fluidsynth and fluid-soundfont-gm).

Sound: our own cue for a sampled orchestra (FluidR3 GM soundfont); its sign is three notes, A–F♯–D, on the name.
`python3 snd.py cue.wav out.wav` puts a ready piece of music (its hit at 4.5 s of the cue) in the orchestra's place.

Pictures (Wikimedia Commons, public domain): 01 HeLa-III (NIH) · 02 Pillars of Creation (NASA/ESA/CSA/STScI) · 03 SEM blood cells (NCI) ·
04 The Blue Marble (NASA) · 05 Mona Lisa · 06 Hurricane Isabel (NASA) · 07 Girl with a Pearl Earring · 08 Aldrin, Apollo 11 (NASA) ·
09 The Great Wave · 10 The Starry Night · 11 The Creation of Adam · 12 Van Gogh, Head of a Skeleton · 13 the Sun (NASA/SDO) ·
14 NGC 4414 (NASA/ESA) · 15 Röntgen's X-ray of his wife's hand, 1895 · 16 Sobotta's atlas, 1909, the brain.
The emblem is the channel's. Font: Outfit (SIL Open Font License).
