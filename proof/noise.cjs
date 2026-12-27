// The bound of the graphics driver's own noise, shared by proof/pure.cjs and proof/pure_mutants.cjs.
// With the page's antialiasing on (multisampling above 0) the composer's multisampled half float buffer resolves with a
// pixel of one level of difference between two draws of the same frame on this backend; with project.json
// render.multisampling 0 thirty draws are identical. proof/pure.cjs --strict counts an unsteady draw within this bound apart
// (driver_noise) and fails on any larger one. The comparison is made on PNG pictures: JPEG would spread one level over a block.
'use strict';
const NOISE = { pixels: 4, levels: 2 };
// d: { pixels, max } as proof/pure.cjs compare() gives it. A difference of 0 pixels is not noise: it is no difference.
const isDriverNoise = d => !!d && Number.isFinite(d.pixels) && Number.isFinite(d.max) && d.pixels > 0 && d.pixels <= NOISE.pixels && d.max <= NOISE.levels;
module.exports = { NOISE, isDriverNoise };
