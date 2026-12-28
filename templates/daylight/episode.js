// The template's episode, outdoors: the same spoken line, «Esta es una prueba del motor.», on a stone terrace over the water.
// It shows everything world/outdoor.js gives a film: a sky with its sun and air, water, mountains, stone and coloured metals.
//
//   node tools/new.cjs <folder> --name="..." --theme=daylight        then copy this file over <folder>/episodes/e01_demo/episode.js
//
// The words, the voice and the text plan are the template's own (scripts/, es/, text.js): only the world and the cameras change.
import { boot } from '@engine/page/engine.js';
import { film } from '@engine/page/plan.js';
import { shot, camera, cue, lamp } from '@engine/page/devices.js';
import { World, emitter, marked, write, mesh, box, cyl, group, face, gLathe, gSphere } from '@engine/world/world.js';
import { daylight, water, ridge } from '@engine/world/outdoor.js';
import { PLAN } from './text.js';

const DECK = 1.2;                      // the height of the terrace over the water, in metres
const TOP = DECK + 1.15;               // the top of the plinth the motor stands on

async function world(ctx) {
  const W = new World(ctx);
  daylight(W);                         // the mood is the theme's ("sky": { "mood": "sunset" }); daylight(W, { mood: 'morning' }) wins over it
  water(W, { size: [900, 900], at: [0, -250], ripple: 0.45 });
  ridge(W, { at: [-120, -6, -430], length: 760, height: 105, seed: 5 });
  ridge(W, { at: [190, -6, -300], length: 420, depth: 150, height: 48, seed: 11, turn: 0.2 });

  // the terrace: a paved floor in three steps down to the water, and a low wall
  const terrace = group();
  for (let i = -4; i <= 4; i++) {
    for (let j = 0; j < 5; j++) {
      box(1.97, 0.4, 1.97, 'stone', [i * 2, DECK - 0.2, 5 - j * 2], null, terrace, 0.02);
    }
  }
  box(18.4, 0.3, 1.2, 'stone', [0, DECK - 0.45, -4.5], null, terrace, 0.02);
  box(18.8, 0.3, 1.2, 'stone', [0, DECK - 0.85, -5.5], null, terrace, 0.02);
  box(19, 2, 12, 'stone', [0, DECK - 1.45, 0.6], null, terrace, 0.02);
  W.prop('terrace', terrace, true);

  // an open pavilion behind: columns with bronze feet and gold capitals, and an old copper roof
  const house = group();
  for (const x of [-5.6, -3.4, 3.4, 5.6]) {
    box(0.86, 0.22, 0.86, 'bronze', [x, DECK + 0.11, -2.4], null, house, 0.02);
    cyl(0.33, 4.4, 'stone', [x, DECK + 2.42, -2.4], null, house, 48, 0.28);
    cyl(0.3, 0.26, 'gold', [x, DECK + 4.75, -2.4], null, house, 48, 0.44);
  }
  for (const x of [-4.5, 4.5]) {
    box(3.5, 0.5, 1.1, 'stone', [x, DECK + 5.13, -2.4], null, house, 0.02);
    box(3.8, 0.1, 1.4, 'copper', [x, DECK + 5.43, -2.4], null, house, 0.01);
    mesh(gLathe('dome', [[1.45, 0], [1.42, 0.35], [1.25, 0.8], [0.95, 1.15], [0.5, 1.4], [0.12, 1.5], [0.1, 1.75], [0, 1.8]], 72), 'verdigris', [x, DECK + 5.48, -2.4], null, house);
  }
  W.prop('house', house, true);

  // the motor, on a stone plinth: a copper body, bronze feet, a gold shaft with a wheel that turns
  const plinth = group();
  box(2.1, 1.05, 1.3, 'stone', [0, DECK + 0.525, 0], null, plinth, 0.02);
  box(2.3, 0.1, 1.5, 'bronze', [0, DECK + 1.1, 0], null, plinth, 0.012);
  const label = marked('plinthlabel', 1024, 256, 'stone', 'ink', (c, w, h, fg) => {
    c.fillStyle = fg;
    write(c, ctx.tx(2, 3), { x: 0, y: 60, w, size: 150, align: 'center', track: 14 });
  });
  face(1.2, 0.3, label, [0, DECK + 0.6, 0.6512], plinth, false).name = 'label';
  W.prop('plinth', plinth, true);
  const motor = group(null, [-0.15, TOP, 0]);
  box(1.0, 0.07, 0.62, 'bronze', [0, 0.035, 0], null, motor, 0.01);
  cyl(0.3, 0.86, 'copper', [0, 0.4, 0], [0, 0, Math.PI / 2], motor, 72);
  for (let k = 0; k < 9; k++) {
    cyl(0.325, 0.022, 'copper', [-0.32 + k * 0.08, 0.4, 0], [0, 0, Math.PI / 2], motor, 72);
  }
  for (const x of [-0.45, 0.45]) {
    cyl(0.31, 0.07, 'gold', [x, 0.4, 0], [0, 0, Math.PI / 2], motor, 72);
  }
  W.shaft = group(motor, [0.48, 0.4, 0]);
  cyl(0.05, 0.4, 'gold', [0.2, 0, 0], [0, 0, Math.PI / 2], W.shaft);
  cyl(0.2, 0.05, 'verdigris', [0.34, 0, 0], [0, 0, Math.PI / 2], W.shaft, 64);
  for (let k = 0; k < 6; k++) {
    const a = k * Math.PI / 3;
    cyl(0.026, 0.07, 'gold', [0.35, Math.sin(a) * 0.135, Math.cos(a) * 0.135], [0, 0, Math.PI / 2], W.shaft);
  }
  W.prop('motor', motor, true);

  // a lantern that lights on a word
  const lantern = group(null, [-0.92, TOP, 0.25]);
  cyl(0.07, 0.03, 'bronze', [0, 0.015, 0], null, lantern);
  cyl(0.014, 0.2, 'bronze', [0, 0.12, 0], null, lantern);
  mesh(gSphere(0.05), emitter(14), [0, 0.26, 0], null, lantern).castShadow = false;
  W.prop('lamp', lantern, true);
  lamp(W, 'lamp', { at: cue('s02a', 'prueba') });

  W.seal();
  return W;
}

// 1. The title: the terrace, the water and the mountains; the camera drifts.
shot('open', 'start', ({ W }) => {
  const wide = camera({ lens: 28, keys: [{ t: 0, p: [-5.6, 2.9, 9.6], l: [0.3, 3.6, -2] }, { t: 'end', p: [-4.9, 2.8, 8.7], l: [0.3, 3.5, -2] }] });
  return {
    camera: wide.cam,
    fadeIn: 1.2,
    update(t, u, dur, v) {
      W.camState = wide.move(v, dur);
    },
  };
});

// 2. The spoken line: close on the motor against the water; its wheel turns, the lantern lights by itself on «prueba».
shot('bench', 's02a', ({ W }) => {
  const close = camera({ lens: 50, keys: [{ t: 0, p: [3.7, 3.0, 6.1], l: [0.1, TOP + 0.05, 0] }, { t: 'end', p: [2.6, 2.9, 5.4], l: [0, TOP + 0.05, 0] }] });
  return {
    camera: close.cam,
    update(t, u, dur, v) {
      W.camState = close.move(v, dur);
      W.shaft.rotation.x = v * 1.6;
    },
  };
});

const sfx = api => [[api.shot('bench') + 0.2, 'tick', { gain: 0.6 }]];

const episode = film({ id: 'e01_demo', read: true, accent: true, world, plan: PLAN });
episode.sfx = sfx;
boot(episode);
