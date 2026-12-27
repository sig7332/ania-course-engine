// Check: the script and the clock agree. script.json says what is spoken, take by take; time.json says when every take and
// every word is spoken. A clock made from an older script, or one whose numbers do not add up, puts every picture in the
// wrong place.
//
// What it looks at
//   takes   every take of the script has a line on the clock, with the same words, the clock has no other takes, and no
//           take is there twice
//   lines   each line starts before it ends, has one timed word for every word of its text, its words are in order and lie
//           inside the line, and the lines follow each other in the script's order without running into each other
//   totals  the film ends after its last word; total is a whole number of frames; frames = total x fps
//   breaths every breath (time.json "pauses") comes after a take that exists, at that take's end, lasts a whole number of
//           frames (a breath of no length is allowed), and world_total and world_frames are the film's length without the breaths
//
// Params (standard.json, checks.clock.params)
//   tol          0.05   seconds two times may differ by before it is a fault (a word's edge past its line, two lines touching)
//   same_text    true   a line's text on the clock must be the script's text for that take
//   word_count   true   a line must have as many timed words as its text has words
const { cap, say, readFilm } = require('./_generic.cjs');

const DEFAULTS = { tol: 0.05, same_text: true, word_count: true };

module.exports = {
  id: 'clock',
  about: 'script.json and time.json agree: every take has a timed line, in order, and the totals add up',
  async run(ctx) {
    const p = { ...DEFAULTS, ...ctx.params };
    const script = readFilm(ctx, 'script.json');
    const time = readFilm(ctx, 'time.json');
    if (!script || !time) {
      const which = !script ? 'script.json' : 'time.json';
      return { pass: false, count: 1, detail: which + ' is missing for ' + ctx.ep + ' ' + ctx.lang, findings: [which + ' is missing'] };
    }
    const findings = [];
    const takes = script.lines || [];
    const lines = time.lines || [];
    const byId = new Map(lines.map(l => [l.id, l]));
    const inScript = new Set(takes.map(l => l.id));

    // takes
    for (const take of takes) {
      const line = byId.get(take.id);
      if (!line) {
        findings.push('take ' + take.id + ': in the script, not on the clock');
        continue;
      }
      if (p.same_text && line.text !== take.text) {
        findings.push('take ' + take.id + ': the clock has other words than the script ("' + String(line.text).slice(0, 60) + '" against "' + String(take.text).slice(0, 60) + '")');
      }
    }
    for (const line of lines) {
      if (!inScript.has(line.id)) {
        findings.push('take ' + line.id + ': on the clock, not in the script');
      }
    }
    const twice = ids => [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
    for (const id of twice(takes.map(l => l.id))) {
      findings.push('take ' + id + ': more than once in the script');
    }
    for (const id of twice(lines.map(l => l.id))) {
      findings.push('take ' + id + ': more than once on the clock');
    }

    // lines
    let before = null;
    for (const line of lines) {
      const words = line.words || [];
      if (!(line.start < line.end)) {
        findings.push('take ' + line.id + ': starts at ' + line.start + ' and ends at ' + line.end);
      }
      if (!words.length) {
        findings.push('take ' + line.id + ': no timed words');
      } else if (p.word_count && words.length !== String(line.text || '').split(/\s+/).filter(Boolean).length) {
        findings.push('take ' + line.id + ': ' + words.length + ' timed words for ' + String(line.text || '').split(/\s+/).filter(Boolean).length + ' words of text');
      }
      let last = -Infinity;
      for (const w of words) {
        if (!(w.s <= w.e) || w.s < last - p.tol || w.s < line.start - p.tol || w.e > line.end + p.tol) {
          findings.push('take ' + line.id + ': the word "' + w.w + '" (' + w.s + ' to ' + w.e + ') is out of order or outside its line (' + line.start + ' to ' + line.end + ')');
          break;
        }
        last = w.s;
      }
      if (before && line.start < before.end - p.tol) {
        findings.push('take ' + line.id + ': starts at ' + line.start + ', before take ' + before.id + ' ends (' + before.end + ')');
      }
      before = line;
    }
    const scriptOrder = takes.map(l => l.id).filter(id => byId.has(id));
    const clockOrder = lines.map(l => l.id).filter(id => inScript.has(id));
    const firstOut = scriptOrder.findIndex((id, i) => id !== clockOrder[i]);
    if (firstOut >= 0) {
      findings.push('take ' + clockOrder[firstOut] + ': on the clock where the script has take ' + scriptOrder[firstOut] + ' (the lines are not in the script\'s order)');
    }

    // totals
    const fps = time.fps || 30;
    const frames = time.total * fps;
    if (!(time.total > 0)) {
      findings.push('total: the film has no length (' + time.total + ')');
    }
    // time.json keeps the total to four decimals, so a whole number of frames may be off by that rounding
    if (Math.abs(frames - Math.round(frames)) > fps * 1e-4) {
      findings.push('total: ' + time.total + ' s is not a whole number of frames at ' + fps + ' a second');
    }
    if (time.frames !== Math.round(frames)) {
      findings.push('total: frames says ' + time.frames + ', ' + time.total + ' s at ' + fps + ' a second is ' + Math.round(frames));
    }
    if (lines.length && lines[lines.length - 1].end > time.total + 1e-6) {
      findings.push('take ' + lines[lines.length - 1].id + ': ends at ' + lines[lines.length - 1].end + ', after the film does (' + time.total + ')');
    }
    if (lines.length && time.head !== undefined && lines[0].start < time.head - p.tol) {
      findings.push('take ' + lines[0].id + ': starts at ' + lines[0].start + ', inside the head of ' + time.head + ' s');
    }

    // breaths
    const pauses = time.pauses || [];
    let air = 0;
    let airFrames = 0;
    for (const pause of pauses) {
      const line = byId.get(pause.after);
      if (!line) {
        findings.push('take ' + pause.after + ': a breath after a take that is not on the clock');
        continue;
      }
      if (!(Math.abs(pause.at - line.end) <= 0.002)) {
        findings.push('take ' + pause.after + ': its breath is at ' + pause.at + ', the take ends at ' + line.end);
      }
      const n = pause.dur * fps;
      if (!(pause.dur >= 0) || Math.abs(n - Math.round(n)) > 1e-3) {
        findings.push('take ' + pause.after + ': its breath of ' + pause.dur + ' s is not a whole number of frames');
      }
      air += pause.dur;
      airFrames += Math.round(n);
    }
    if (pauses.length) {
      if (!(Math.abs(time.world_total + air - time.total) <= 0.002)) {
        findings.push('total: world_total ' + time.world_total + ' plus ' + air.toFixed(3) + ' s of breaths is not the total ' + time.total);
      }
      if (time.world_frames === undefined || time.world_frames + airFrames !== time.frames) {
        findings.push('total: world_frames ' + time.world_frames + ' plus ' + airFrames + ' frames of breaths is not frames ' + time.frames);
      }
    }

    const detail = takes.length + ' takes in the script, ' + lines.length + ' lines on the clock, ' + pauses.length + ' breaths, ' + time.total + ' s, ' + time.frames + ' frames: ' + findings.length + ' problems';
    return { pass: findings.length === 0, count: findings.length, detail: say(detail), findings: cap(findings) };
  },
};
