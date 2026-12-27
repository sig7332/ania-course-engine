// The text plan of this episode: everything the page writes over the picture, as data (engine: page/plan.js).
// The words are in the script (scripts/v01_demo.md, TEXTO) and nowhere else: an entry names them by [section, index].
export const PLAN = {
  inworld: [[2, 3]],
  entries: [
    { id: 'title', kind: 'title', eyebrow: [1, 0], text: [1, 1], cue: { film: 'start', plus: 0.5 }, until: { take: 's02a' } },
    { id: 'progress', kind: 'progress', cue: { film: 'start', plus: 0.5 }, labels: [{ text: [2, 4], cue: { take: 's02a', start: true } }] },
    { id: 'tested', kind: 'key', text: [2, 0], cue: { take: 's02a', say: 'una' }, until: 'shot' },
    { id: 'count', kind: 'counter', text: [2, 2], cue: { take: 's02a', start: true }, steps: [{ say: 'una', value: 1 }] },
    { id: 'motor', kind: 'pin', text: [2, 1], object: 'motor', cue: { take: 's02a', say: 'motor' }, until: 'shot' },
  ],
};
