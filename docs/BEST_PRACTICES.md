# Best practices for a course film

What two finished productions (the ANIA course films and an animated stage presentation) and the engine's own first films taught. Almost every line here cost a mistake. The order is the order of the work.

## 1. The script

**Start with one sentence: what can the viewer do afterwards?** Not "know about": do. Test every section against it. What does not serve it goes, however good it is.

**Questions to settle with the person who asks for the film, before writing**

1. Who watches it, and what do they already know?
2. What should they be able to do when it ends?
3. How long, in which languages, and where will it be watched (a phone, a projector)?
4. Which documents do the facts come from?
5. What must not be said (figures, names, costs)?
6. Who approves the words, and who approves the finished film?

**Structure**

- One question per section. The link to the section before is "therefore", "but" or "the next step". If a section could move without anyone noticing, the order is wrong.
- One example, carried through the whole film.
- Explain a thing before using it. List every term and tool with the section that uses it first and the section that explains it.
- Announce a list in the order you will deliver it. Rules told as 3, 4, 1, 2 lose the viewer.
- When teaching a step, say four things: what goes in, what you do, what comes out, and the mistake to avoid.
- The history of the thing gets a sentence, not a section. Problems of the past are not a lesson unless the viewer can avoid them.
- One new idea at a time.

**Sentences**

- At most about 130 words a minute, with air after a dense passage. A ten minute film is about 1,100 to 1,300 words.
- Read it aloud. If you run out of breath, cut the sentence.
- No fact, figure or name that is not in the sources. Keep a sources file that says where each one comes from.
- No em dashes or en dashes.
- Write what the voice finds hard the way it should sound, in `plan.json` (`say`). Punctuation changes the reading too.

**Two readers, then the owner**

1. A reader who does not know the film goes through the narration once, in order (`agents/tasks/review_order.md`).
2. After each rewrite, a NEW reader. One who has read the old version already knows the answer.
3. Then the owner reads the narration, with no pictures, and approves it. Nothing is recorded before that.

**Before recording, all of these are true**

- [ ] The purpose is one sentence, and every section serves it.
- [ ] A cold reader says `pass` on this exact text.
- [ ] Every fact has its source.
- [ ] Nothing is used before it is explained.
- [ ] Lists come in the order they were announced.
- [ ] The length fits the word count.
- [ ] The owner has said yes to the words.

## 2. The voice

- It is recorded once the words are approved, one take per one to three sentences. Takes are kept by their text, so only a changed line is recorded again.
- Speed stays at 1.0. Faster sounds unnatural. If the film is long, cut words.
- The same text gives the same reading every time. To change a reading, change the punctuation or the spelling, not the number of tries.
- Check the words with Whisper, then have a person listen. Whisper does not hear a wrong stress.
- Spanish runs 15 to 30 per cent longer than English. Leave room when a film will have both.

## 3. The page and the pictures

**The world**

- One place and a small cast of objects. Each object means one thing for the whole film.
- One accent colour, and it always means "this, now".
- Show the thing the voice is naming, at the moment it is named. Decoration that means nothing distracts.
- Vary the shots: wide, close, a move, a hold. A film with one kind of shot is dull however good the render.
- A camera move has a reason. Then it stops, so the viewer can read.

**The text on screen**

- Text appears when the voice says it and stays long enough to be read, also after the last word of a section. Two or three seconds is too short for a full line.
- Judge legibility on a frame 400 pixels wide: that is a phone. At 1080p, page text of 44 pixels or more and lists of 48.
- Bold headlines, few words, room around them.
- No large text that the voice does not say. Every list item, name, figure and conclusion the voice says is on screen while it says it.
- Figures count up to their value and never past it.
- A label touches or points at its object, and leaves with it.

**Choosing the look**

- One look per course, chosen on the pilot. The dark bench (`ania`, `taller`) keeps the eye on one object and is the safest for text. Daylight (`daylight`) suits places, scale, history, nature and openings. It gives the text more to compete with.
- Outdoors, keep words on their dark plates, put them over sky or water and not over detail, and judge them at phone size.
- Put the sun to one side of the camera, not behind it: side light shows the shape of stone and metal.
- Give a shot three distances: something near, the subject, and mountains or water far away.
- A flat gold or copper surface mirrors the sky and can look plain or dark. Curved ones shine.
- Trace two frames of each mood before choosing. The preview does not show the real stone, metal or water.

**Look cheaply before drawing dearly**

1. `tools/shot.cjs`: single frames, in seconds.
2. `tools/gate.cjs`: the automatic checks, until they pass.
3. The review sheets: a reviewer who did not build the film.
4. A draft of the whole film with its sound, shown to the owner. The order of the story, the pace and the text are judged here.
5. Tell the owner what will still change in the final (light, shadows, metal and the surface of walls and floors), and show two or three finished frames beside the draft.
6. Only then the full trace.

## 4. Reviewing

- The reviewer is never the builder. Drafts came back for things their builder had looked at and missed.
- Only four things block a film: something missing, wrong, unreadable or broken. Taste and small timing are noted, not blocking. Without this line a film never ends.
- Give the reviewer the text the voice says beside the pictures, on small sheets, and only the shots that changed.
- Write the bar down before the series (`standard.json`). Changing the standard halfway made one series do its first twenty films three times.
- When someone says a fix is done, check each item. "Done" is a report, not a proof.

## 5. Drawing the film

- After a change, count the frames whose hash moved before tracing. A change of text must trace none.
- One film, one quality. Tier A (16 samples) has carried a finished film; `final` uses 64, so it takes longer and costs more. Compare two or three frames of each before paying for the second.
- Three capture workers at most on a card of 11 GB. With six, frames came out white and the program still reported success.
- Check every frame, not a sample: present, readable, not white, not black, no block of broken pixels.
- Keep working frames on a fast disk.
- A trace that stops keeps what it finished.

**Rented GPUs**

- The person paying sets the ceiling and the provider.
- First `--providers=fake`, which costs nothing. Then one small real request with a low ceiling and someone watching. Only then a film.
- Machines are deleted, never paused: a paused one can still be charged.
- When it ends, look at the provider's own page and see that no machine is left. A machine can be charged for a short time before its own safety switch starts.

## 6. Finishing

- Say whether the film has colour (`"colour": true` in `plan.json`). Without it the film is encoded in black and white, and only a line in the encode log says so. A film with the daylight look keeps its colour by itself.
- Listen to the whole mix once: the start and end of each take, and no music louder than the voice.
- Watch the finished file from start to end, once, with sound. No check replaces it.
- The small copy for messaging is not the master. Say which file is which.
- Every delivered file gets its sha256 and is read back.
- Nothing is published without the owner's yes for that file.
- Write down what was decided and why, with the date, in the project. The next person, and the next Claude, start from there.

## 7. Working with Claude

- Give it the goal, the sources and what "done" looks like. Let it ask its questions before it writes.
- Ask for the script first and nothing else. Approve it in words: "yes, record the narration".
- Ask "what has nobody checked?" before accepting a film.
- Start a new session for each film. Long sessions read their own past again and again, and that is most of what they cost.
- Do not leave a session watching a render.

A first message that works:

> I want a film of about 6 minutes in Spanish for new teachers of the course. At the end they should be able to set up their first class on the platform. The sources are in `fuentes/`. Read CLAUDE.md and docs/BEST_PRACTICES.md, ask me what you need, and then write only the narration. Do not record or draw anything until I approve it.
