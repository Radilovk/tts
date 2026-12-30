# The channel's intro (ident), 5 s

A dive into the channel's own spiral, a hit, the emblem and the name; three falling notes are its sound. Not yet put into films by the pipeline.

Rebuild (free, about 2 minutes): in `src/` — `node run.js frames all 0 1`, `python3 snd.py`, then
`ffmpeg -framerate 25 -i frames/%04d.jpg -i ident.wav -af volume=-4.5dB -c:v libx264 -preset slow -crf 15 -pix_fmt yuv420p -c:a aac -b:a 256k ../godeeper-intro.mp4`

Everything in it is ours or free of rights: the drawing and the sound are made here; the emblem is the channel's.
Pictures (public domain, Wikimedia Commons): 01 The Blue Marble (NASA) · 02 NGC 4414 (NASA/ESA) · 03 SEM blood cells (NCI) · 04 HeLa-III (NIH) ·
05 Hurricane Isabel from ISS (NASA) · 06 Mona Lisa · 07 Girl with a Pearl Earring · 08 Aldrin, Apollo 11 (NASA) · 09 The Great Wave (Hokusai).
Font: Outfit (SIL Open Font License).
