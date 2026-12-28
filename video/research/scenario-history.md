# How the scenario got here (V6–V13)

The reasons behind the earlier versions of `js/scenario.js`, kept for people. The model does not read this.

The owner's scenario for a documentary popular-science narration (natgeostry V7, approved by the
owner): the dramaturgy for 10–20-minute YouTube episodes that take an oversimplified belief apart.
V6 adds what the research on learning, curiosity and sharing points to (README, "Сценарий"):
hard anchors (real cases with who, where, when and what was measured) instead of generic
metaphors, a character with a stake, the viewer's own guess before the blow, the "can you explain
how it works?" test, a replacement more concrete than the myth, a moment of scale shift or counter-intuitive connection, confidence in
proportion to the evidence, banned clichés, and variety between episodes.
V7 makes every episode an investigation (README, "Сценарий"): a dramatic question in the first
fifteen seconds, false leads that real people held, clues before the reveal (the insight the viewer
almost reaches is remembered best), the viewer committing to a guess, vastness that breaks a
representation, the beauty of the mechanism, the viewer's everyday world twice, a staged reveal,
and a double arc (a second, deeper turn).
V7.1: scenes keep only documented details (no invented thoughts or gestures of real people), the
character comes back in the middle, few new names, and pauses for thought — a paragraph of only
"…" after the viewer's guess and after the reveal (silence in the voice, scripts/video/make-video.mjs).
V7.2 (the owner): impact, not balance — one peak instead of a catalogue of numbers, the most extreme
true fact said exactly, contrast of promise and measurement, uncertainty said as a blow and not as a
hedge; written for an ordinary listener, few terms and names.
V7.3 (the owner, after the Christmas script): a cold open on a documented moment where something
happens is allowed (a static description is not); open loops planted early and paid late; a world
audience (the film is dubbed into many languages: no one country's calendar, money or customs unless
the topic is that country); the viewer's world only where it is natural (no "open your phone"
gimmicks); history and culture told by documents and finds; no lists of names; an abstraction only
through an image; a forced element is worse than a missing one.
V8 (the owner, after hearing several scripts on different topics: the text stayed close to its
subject and still came out in fragments — short pieces the expert joins in his head and the
curious listener falls between). The architecture is now a line and a wave: one thesis that climbs
in steps (the axis), and three or four large excursions into far fields (history, nature,
technology, another science) that leave it on a question, become a story of their own and come
back saying aloud what they prove; every transition is "but" or "therefore", never "and then"
(Parker and Stone), every step a layperson cannot make alone is said (the curse of knowledge),
and the return to the axis is required, not cut as repetition. The checklist of devices
(vastness, beauty, everyday, clues…) became tools an excursion may carry, not pieces to collect.
V8.1 (the owner: "not my opinion — established principles"): checked against the research. Causal
links decide what is remembered (Trabasso and van den Broek); interesting but irrelevant detail
hurts recall (the seductive-details effect, Rey 2012) — so an excursion is a link of the causal
chain, not a far field for its own sake, and its question is said on entering; explicit
connections help the listener without background knowledge most (McNamara, Kintsch: the reverse
cohesion effect) — the bridges stay; the misconception first (Muller) — the trap of the obvious stays.
V8.2 (the owner, after the microplastics test): the opening stood on a meme (the credit card) that
many viewers never heard — misconception-first works only for those who hold it (the critique of
Muller's study) — so the blow stands on an experience nearly everyone has, a myth comes after and
is told for someone who hears it first; and the field is wide: every step of the axis also touches
the everyday, and three or four excursions, each in a different field and a different human
interest, so different viewers find their place — each still a link of the causal chain.
V8.3 (the owner): the ordinary seen as strange is the main engine — the more an object or habit is
built into daily life and taken for granted (a cup, a bed, tap water), the stronger the shake when
it is seen anew (defamiliarization, Shklovsky; and what concerns the viewer himself is remembered
best — the self-reference effect, Rogers and others, 1977). A touch of the everyday is a sentence or
two, so a short film holds many, at least one a step, from different corners of life.
V9 (the owner: "is it coherent as a template?"): the layers added one by one had become three
structures for the same middle (the steps of the axis, the investigation beats, the double arc),
the everyday said "many touches" in one place and "twice" in another, the prologue forbade
opening on an object while the engine asked to start from one, pauses said "two places" and
"four to six", the finale stacked four calls to action, and the excursions with people met a
two-names limit. Now one spine: four steps, each step IS a stage of the investigation and of the
arc, each with its everyday touch and usually one excursion; the ordinary object opens only in
action; a working analogy (an everyday thing that works the same way) is welcome, a decorative
metaphor is not; reinforcement is the same mechanism seen again in a new place (variation, not
repetition); a length budget per part. The ideal: a complex story told the way the best
storyteller would tell it to a curious child and a scientist at once.
V9.1 (after the V9 test): the prologue gave the answer away (the whole ABT, "therefore" included,
in the first half-minute) — now the X and the BUT as a mystery, the THEREFORE on step three; the
excursions shrank to more studies of the same topic — another study of the topic is an anchor, an
excursion is outside the topic; "but/therefore" became a verbal tic — it is the logic, not the word.
V9.2 (after the V9.1 test, which followed the architecture): a practical consequence is one sentence
in the finale, not a paragraph of tips (all three tests ended with one); a true fact on no step and
in no excursion breaks the line and stays out (a paragraph on the kidneys after the tattoo).
V9.3 (after an outside review, only what fits the architecture): a study is told by what it is (who,
how many, how long, what was measured) — names, years and numbers only from the given material; the
second twist comes from a real limit in the data, never invented; steps and excursions by length (a
short film: three steps, one or two excursions); the A/B ending without dashes. Films are about ten
minutes, fifteen at most (8,000–12,000 characters).
V9.4 (after the V9.3 test): the prologue answered the step-one guess in advance ("almost all leave by
tomorrow", then the guess "how many get in?") — the BUT is a strange fact or a question, never what
the guess will ask; a still life ("On the table stand…") opened step one — the object is in action
everywhere, not only in the first sentence.
V9.5: no calques from the English sources ("сърдечни пациенти" for cardiac patients; in Bulgarian
"сърдечен" is also "warm, heartfelt") — established Bulgarian terms; the sharpening pass fixes them too.
V9.6: the first sentence is the viewer's own movement and its invisible consequence (V9.1's "You twist
a plastic cap and thousands of fragments fall into the water"), not "the morning glass carries…" — the
V9.3 opening copied the template's own example; examples are form, not content.
From the owner's audio-story spec: the one-line ABT, the ladder of abstraction, no silent change
of a key word's meaning, the pre-writing check, more banned clichés.
The writer (js/writer.js) follows it word for word. Section 9 points to the voice rules the writer
adds (SPOKEN_RULES).

V10 — principles with a priority instead of a hundred equal rules. V8–V9.6 grew by patches after
tests on one topic until everything was equally binding and the template fit one kind of film. Now:
seven principles in order (truth, one line, reach, the familiar as the door, clarity, curiosity,
force) — when two clash the higher wins; one arc (familiar → crack → deeper understanding → the
familiar seen anew) with three forms (myth and mechanism; a deepening question; an investigation)
so psychology, philosophy and history fit as well as health; the numbers are guides, not laws;
the language and voice rules (numbers in words, homographs, clichés, calques, metaphors) live in
SPOKEN_RULES and the editing passes, not in the creative prompt. About a third of the length.
V11 — revelations (the owner, after the detox film: "we build around one idea we found interesting,
and the most interesting ones drop out"). The film had one line and too little on it: a detox film
said juice and nothing of the foot baths, the liver flushes, the supplements that injure the liver,
the clinics that wash blood for thousands. Now a principle of its own, right after the line: a topic is
a field of beliefs; the biggest are gathered, each broken by its own kind of proof, about one
revelation a minute, and from every direction taken the strongest true thing it holds, not the average
fact. And no belief is denied that nobody holds ("sludge in the blood").
V12 — one engine under all of it (the owner: "are my views part of a larger theory we can use with the
other elements?"). They are: a story holds by how it MOVES WHAT THE VIEWER BELIEVES. Suspense is belief
about to move, surprise is how far it moved (Ely, Frankel, Kamenica, Suspense and Surprise, JPE 2015);
measured on viewers of real games, such surprise goes with enjoyment, attention and memory, and marks where
one event ends and the next begins (Antony et al., Neuron 2021). The interesting denies what the audience
takes for granted (Davis, That's Interesting!, 1971); an error held with confidence, once corrected, is
remembered best (hypercorrection, Butterfield and Metcalfe 2001) — so the belief is built before it moves
and the viewer commits first; the new without an explanation is confusion, not interest (Silvia); a myth is
moved by stating it, refuting it and giving what takes its place (refutation texts, Schroeder and Kucera
2022); the same events told in another order give suspense, curiosity or surprise (Brewer and Lichtenstein
1982) — so no picture, title or chapter may tell first. What the theory adds to the owner's words: a turn
always the same way ("you were wrong again") is foreseen and stops surprising, so the kinds vary, and some
strange things turn out TRUE; and interest does not need truth (Davis), so truth stays principle one.
The unit is the TURN (belief → question → proof → meaning, which opens the next): the plan is a chain of
turns, the editing passes guard them, and the film's map of them (scripts/video/turns.mjs) tells the
director, the Eye, the critic, the chapters and the thumbnail what is not yet known at each moment.
The earlier rules are its parts: the line is the chain, reach is where a proof is found, the familiar is
where beliefs are held surest, clarity is what makes surprise into understanding.
V13 — the form of the whole film: the science mystery (the owner: "someone has surely done this before us").
They have, and they agree. Cialdini looked for what the best science writing for the public shares and found a
mystery story in six steps: pose it, deepen it, test the other explanations and rule them out, give a clue,
resolve, draw the implications (J. Social and Clinical Psychology 24, 2005; as retold by S. Callahan). NOVA's
David Sington: science films are whodunits, the clues are scattered so an alert viewer can solve it first; an
answer from nowhere is a rabbit from a hat, and spoon-fed "amazing" facts are boring. MythBusters' creator Peter
Rees: "we put them to the test", and the fewer stories an hour, told in detail, the higher the ratings. Horizon:
a detective story whose twist near the middle changes the question. Across 306 science videos (Huang and Grant,
2020) the most viewed more often had a dramatic question, a central story, moments of change (three or more:
31 of 153 against 9 of 153) and above all strong emotion — a correlation, not a proof.
V12 had the unit (a turn) but laid some twelve equal turns in a row. Now one mystery holds the film, three
to five big turns are its suspects, and the small surprises are clues inside them. Sources: video/research/models.md
