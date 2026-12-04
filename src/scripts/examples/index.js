// Built-in example scripts. Each is imported twice: as a function (runs even where
// the page forbids eval) and as raw text (shown and editable in the script editor).
import duckRain from './duck-rain.js';
import duckRainSrc from './duck-rain.js?raw';
import race from './checkpoint-race.js';
import raceSrc from './checkpoint-race.js?raw';
import showroom from './github-showroom.js';
import showroomSrc from './github-showroom.js?raw';
import gravity from './low-gravity.js';
import gravitySrc from './low-gravity.js?raw';
import night from './night-drive.js';
import nightSrc from './night-drive.js?raw';
import dance from './dance-party.js';
import danceSrc from './dance-party.js?raw';

export const EXAMPLES = [
  { id: 'duck-rain', name: 'Duck rain', fn: duckRain, code: duckRainSrc },
  { id: 'checkpoint-race', name: 'Checkpoint race', fn: race, code: raceSrc },
  { id: 'github-showroom', name: 'GitHub showroom', fn: showroom, code: showroomSrc },
  { id: 'low-gravity', name: 'Low gravity', fn: gravity, code: gravitySrc },
  { id: 'night-drive', name: 'Night drive', fn: night, code: nightSrc },
  { id: 'dance-party', name: 'Dance party', fn: dance, code: danceSrc },
];
