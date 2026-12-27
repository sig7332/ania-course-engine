// RETIRED (26 Dec 2026). This was proof 1: each film's page, bundled the series' way and through the engine, is the
// same program (all 29 episodes the same on 21 Dec 2026).
//
// It can no longer say that, by design: since the themes the engine's page reads its look from a theme (page/theme.js)
// and the series' own page has its look typed in, so the two bundles differ for every film. What replaced it compares
// what matters, the frames:
//   node proof/theme.cjs --only=1                    frames of series films through the engine equal the frames before the themes
//   node proof/plates.cjs --reuse --skip-series      every frame hash of two episodes equals the series'
//
//   node proof/pages.cjs      prints one line of JSON and exits 2 (refused), so nobody takes its silence for a pass
'use strict';
process.stderr.write('proof/pages.cjs is retired: run node proof/theme.cjs --only=1 and node proof/plates.cjs --reuse --skip-series\n');
process.stdout.write(JSON.stringify({ refused: 'proof/pages.cjs is retired since the themes: the engine\'s page and the series\' page are no longer the same text by design',
  use: ['node proof/theme.cjs --only=1', 'node proof/plates.cjs --reuse --skip-series'] }) + '\n');
process.exitCode = 2;
