// Lesson check: no caption and no footer label lies across in-world words or labels (RULES.md, rule 3). Ported from the
// series' tools/es_page_checks.cjs (the WORLD_BOXES rule, which the series lists for the reviewer and does not block on;
// faults its cold reviews found: FAULTS_es.md 1 and 6). It is finer than overtext: it also counts a caption's backing, labels
// that carry marks and no words, and the footer band cutting through in-world words.
//
// It is not run on its own: tools/gate.cjs calls run(ctx). To try it by hand:
//   node tools/gate.cjs <ep> --lang=es --only=caption_over_world --project=<project.json>
//
// It needs drawn frames (params.draw 'all' or 'needed'): an in-world label counts only when nothing solid is in front of it.
// It lists and passes unless params.blocks is set.
'use strict';
const { make } = require('./_series/probecheck.cjs');
const { worldOverlaps } = require('./_series/takes.cjs');

module.exports = make({
  id: 'caption_over_world',
  about: 'Captions, their backings and the footer do not lie across in-world words or labels.',
  blocks: false,   // es_checks.cjs:204  report only
  rule({ D }, p) {
    const runs = worldOverlaps(D.samples, p);
    return { findings: runs, detail: `WORLD_BOXES ${runs.length}` + (D.draw === 'none' ? ' (no frame was drawn: in-world labels were not read)' : '') };
  },
});
