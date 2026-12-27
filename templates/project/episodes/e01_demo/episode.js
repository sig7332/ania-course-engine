// Episode 1 of the template project: one spoken line, «Esta es una prueba del motor.», on a small test bench.
// It is the smallest whole film the engine builds, and the place to start a new one from.
//
//   node <engine>/tools/shot.cjs e01_demo "1.5,s02a+1,8" --lang=es --project=<this project>     look at frames
//   node <engine>/tools/gate.cjs e01_demo --lang=es --project=<this project>                    the automatic checks
//
// What is where: the words in scripts/v01_demo.md; the page's text in text.js (a plan, data only); the voice's clock in
// es/time.json (tools/tiempo.py); here the world (a bench and three props in library materials) and the two shots.
import { boot } from '@engine/page/engine.js';
import { film } from '@engine/page/plan.js';
import { shot, camera, cue, lamp } from '@engine/page/devices.js';
import { THREE, World, emitter, marked, write, mesh, box, cyl, group, face, gSphere } from '@engine/world/world.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { PLAN } from './text.js';

const TOP = 0.93;                      // the height of the bench's top, in metres
const LOOK = [-0.1, 1.0, 0];           // where the cameras look: just over the bench

async function world(ctx) {
  const W = new World(ctx);

  // the room: a floor and a back wall, both dark
  const room = group();
  box(12, 0.2, 8, 'wall', [0, -0.1, 0], null, room, 0);
  box(12, 4, 0.2, 'wall', [0, 2, -1.6], null, room, 0);
  W.prop('room', room, true);

  // the bench: a black top on blued steel legs, with a label engraved on its front edge (words from the script)
  const bench = group();
  box(2.2, 0.06, 0.8, 'black', [0, TOP - 0.03, 0], null, bench, 0.004);
  for (const x of [-1, 1]) {
    for (const z of [-0.32, 0.32]) {
      box(0.05, TOP - 0.06, 0.05, 'blued', [x, (TOP - 0.06) / 2, z], null, bench, 0.003);
    }
  }
  const label = marked('benchlabel', 1024, 128, 'blued', 'engrave', (c, w, h, fg) => {
    c.fillStyle = fg;
    write(c, ctx.tx(2, 3), { x: 0, y: 24, w, size: 80, align: 'center', track: 10 });
  });
  face(0.4, 0.05, label, [0, TOP - 0.03, 0.4012], bench, false).name = 'label';
  W.prop('bench', bench, true);

  // three props: a motor whose shaft turns, a brass weight, a lamp that lights on a word
  const motor = group(null, [-0.5, TOP, 0]);
  box(0.36, 0.03, 0.24, 'blued', [0, 0.015, 0], null, motor, 0.003);
  cyl(0.085, 0.24, 'brushed', [0, 0.115, 0], [0, 0, Math.PI / 2], motor);
  W.shaft = group(motor, [0.17, 0.115, 0]);
  cyl(0.03, 0.1, 'brass', [0, 0, 0], [0, 0, Math.PI / 2], W.shaft);
  box(0.012, 0.05, 0.012, 'black', [0.03, 0.04, 0], null, W.shaft, 0);
  W.prop('motor', motor, true);

  const weight = group(null, [0.1, TOP, 0.12]);
  cyl(0.06, 0.09, 'brass', [0, 0.045, 0], null, weight);
  cyl(0.02, 0.03, 'brass', [0, 0.105, 0], null, weight);
  W.prop('weight', weight, true);

  const lampProp = group(null, [0.62, TOP, -0.05]);
  cyl(0.05, 0.02, 'black', [0, 0.01, 0], null, lampProp);
  cyl(0.012, 0.12, 'black', [0, 0.08, 0], null, lampProp);
  mesh(gSphere(0.035), emitter(9), [0, 0.165, 0], null, lampProp).castShadow = false;
  W.prop('lamp', lampProp, true);
  lamp(W, 'lamp', { at: cue('s02a', 'prueba') });

  // light: one hard key from the upper left, one soft tone from above, and a dim room for the metals to reflect
  W.scene.environment = new THREE.PMREMGenerator(ctx.renderer).fromScene(new RoomEnvironment()).texture;
  W.scene.environmentIntensity = 0.12;
  const key = new THREE.SpotLight(0xffffff, 4.2 * 14, 0, 0.32, 0.5, 2);
  key.position.set(-1.8, 3.2, 2.2);
  key.target.position.set(0, TOP, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.0002;
  key.shadow.normalBias = 0.012;
  W.scene.add(key, key.target);
  W.light('key', key, { radius: 0.03 });
  const tone = new THREE.RectAreaLight(0xffffff, 0.35, 6, 4);
  tone.position.set(0, 3.6, 1.2);
  tone.lookAt(0, 0, 1.2);
  W.scene.add(tone);
  W.light('tone', tone, {});

  W.seal();
  return W;
}

// 1. The title: the bench, wide and still.
shot('open', 'start', ({ W }) => {
  const wide = camera({ lens: 35, keys: [{ t: 0, p: [0.5, 1.5, 3.6], l: LOOK }] });
  return {
    camera: wide.cam,
    fadeIn: 1.2,
    update(t, u, dur, v) {
      W.camState = wide.move(v, dur);
    },
  };
});

// 2. The spoken line: the camera moves in and the shaft turns; then the world holds still for a second and runs on.
//    (The lamp lights on «prueba» by itself: it was declared with its cue in world().)
shot('bench', 's02a', ({ W }) => {
  const close = camera({ lens: 50, keys: [{ t: 0, p: [0.5, 1.5, 3.6], l: LOOK }, { t: 2.4, p: [-0.15, 1.32, 2.5], l: [-0.2, 1.0, 0] }] });
  return {
    camera: close.cam,
    hold: { from: 3.4, seconds: 1.0 },
    update(t, u, dur, v) {
      W.camState = close.move(v, dur);
      W.shaft.rotation.x = v * 1.6;
    },
  };
});

// The sound: EP.sfx(api) lists cues as [seconds, instrument, { gain, pan, f, dur }] on the world's clock (tools/sonido.cjs, tools/sonido.py).
// api.shot(id) is a shot's start. One soft tick as the camera starts to move in.
const sfx = api => [[api.shot('bench') + 0.2, 'tick', { gain: 0.6 }]];

const episode = film({ id: 'e01_demo', read: true, accent: true, world, plan: PLAN });
episode.sfx = sfx;      // the film's key for sound cues
boot(episode);
