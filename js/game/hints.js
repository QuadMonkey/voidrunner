// Teaches each mechanic the first time it matters, then never again (remembered in settings).
import { settings, setSetting } from '../core/settings.js';
import { keyName } from '../ui/ui.js';

const K = (a) => keyName(settings.keys[a]);
const HINTS = [ // [id, condition(g), text()]
  ['fly', (g) => g.runTime > 3.8, () => `Fly with ${K('up')} ${K('left')} ${K('down')} ${K('right')}. Aim with the mouse.`],
  ['fire', (g) => g.targets.some((t) => t.type === 'shard'), () => `Hold ${K('fire')} to fire.`],
  ['lock', (g) => g.runTime > 15 && g.targets.length > 2, () => `Hold ${K('lock')}, sweep over targets, release to launch seekers.`],
  ['reaper', (g) => g.targets.some((t) => t.state === 'lift'), () => 'A Reaper is lifting an Ember Pod. Shoot it down before it reaches the ceiling.'],
  ['catch', (g) => g.embers.list.some((e) => e.state === 'falling'), () => 'The Ember Pod is falling. Fly into it to catch it.'],
  ['ravager', (g) => g.targets.some((t) => t.type === 'ravager'), () => 'A Ravager. It was once a survivor, and it cannot be saved. Destroy it.'],
  ['roll', (g) => g.runTime > 34 && g.weapons.shots.some((s) => s.on), () => `Roll with ${K('rollL')} or ${K('rollR')}. A roll throws bullets back.`],
  ['skim', (g) => g.runTime > 44, () => 'Fly close to the floor, the ceiling or obstacles to charge Flux.'],
  ['break', (g) => g.player.flux >= 1, () => `Flux is full. ${K('breaker')} breaks the Void around you.`],
  ['boost', (g) => g.runTime > 60, () => `${K('boost')} boosts, ${K('brake')} brakes. They share one tank.`],
];

export class Hints {
  constructor() { this.wait = 0; }
  update(dt, g) {
    if (g.boss || (this.wait -= dt) > 0) return;
    const seen = settings.hintsSeen || [], h = HINTS.find(([id, when]) => !seen.includes(id) && when(g));
    if (!h) { this.wait = 0.3; return; }
    setSetting('hintsSeen', [...seen, h[0]]);
    g.ui.hint(h[2](), 5); this.wait = 6;
  }
}
