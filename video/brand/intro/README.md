# The channel's intro (ident), 9.2 s

The film's last word ends and the picture stops on that very frame (0 s); the word rings out in a hall and nothing happens for
about a second and a half: the viewer needs that time to take the word in. Then the camera draws back, slowly at first, and
the picture turns out to be one chamber of the channel's spiral; the whole is seen nearly still (about 4–5.2 s), then the dive,
the hit at 6.7 s, the emblem and the name; from 8.7 s the first picture of the story opens out of the emblem's heart.
Not yet put into films by the pipeline.

It is made for each film: `src/last.jpg` is the teaser's frame on which its last word ends, `src/next.jpg` the first frame of
the story. The ident starts on the frame after `last.jpg`, the film goes on from `next.jpg`; `src/join.py` joins the sound.

Rebuild (free, about 2 minutes; needs fluidsynth and fluid-soundfont-gm): in `src/` —
`node run.js frames all 0 2` and `node run.js frames all 1 2` side by side, `python3 snd.py`, then
`ffmpeg -framerate 25 -i frames/%04d.jpg -i ident.wav -af volume=-5dB -vf scale=in_range=full:out_range=tv,setsar=1 -c:v libx264 -crf 17 -pix_fmt yuv420p -c:a aac -b:a 256k ../godeeper-intro.mp4`

Sound: our own cue for a sampled orchestra (FluidR3 GM soundfont); its sign is three notes, A–F♯–D, on the name.
`python3 snd.py cue.wav out.wav` puts a ready piece of music (its hit at 4.5 s of the cue) in the orchestra's place.

Pictures (Wikimedia Commons, public domain): 01 HeLa-III (NIH) · 02 Pillars of Creation (NASA/ESA/CSA/STScI) · 03 SEM blood cells (NCI) ·
04 The Blue Marble (NASA) · 05 Mona Lisa · 06 Hurricane Isabel (NASA) · 07 Girl with a Pearl Earring · 08 Aldrin, Apollo 11 (NASA) ·
09 The Great Wave · 10 The Starry Night · 11 The Creation of Adam · 12 Van Gogh, Head of a Skeleton · 13 the Sun (NASA/SDO) ·
14 NGC 4414 (NASA/ESA) · 15 Röntgen's X-ray of his wife's hand, 1895 · 16 Sobotta's atlas, 1909, the brain.
The emblem is the channel's. Font: Outfit (SIL Open Font License).
