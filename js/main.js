import { settings, setSetting } from './core/settings.js';
import { on } from './core/events.js';
import { createMaterials } from './core/materials.js';
import { loadModels, spawnModel } from './core/assets.js';
import { Engine } from './core/engine.js';
import { Input } from './core/input.js';
import { VFX } from './fx/vfx.js';
import { GameAudio } from './audio/audio.js';
import { UI } from './ui/ui.js';
import { Game } from './game/game.js';
import { WORLD_MODELS } from './game/world.js';
import { ENEMY_MODELS } from './game/enemies.js';
import { EMBER_MODELS } from './game/embers.js';
import { BOSS_MODELS } from './game/bosses.js';
import { SECTORS } from './game/sectors.js';

const debug = new URLSearchParams(location.search).has('debug');
const audio = new GameAudio();
let game;
const ui = new UI({
  onStart: (d) => { audio.unlock(); game.start(d); },
  onResume: () => game.resume(), onRestart: () => game.restart(), onQuit: () => game.quit(),
  onRefit: (id) => game.refit(id), onDescend: () => game.descend(),
});

async function boot() {
  ui.show('loading'); ui.loading(0, 'Waking the ship');
  const engine = new Engine(document.getElementById('view'));
  await createMaterials(Math.min(8, engine.renderer.capabilities.getMaxAnisotropy()));
  engine.setLook(SECTORS[0].look, 1);
  ui.loading(0.1, 'Mapping the Seam');
  const props = [...ENEMY_MODELS, ...EMBER_MODELS, ...BOSS_MODELS, 'seeker', 'player'];
  await loadModels([...WORLD_MODELS, ...props], (p) => ui.loading(0.1 + p * 0.7, 'Mapping the Seam'));
  const vfx = new VFX(engine.scene);
  engine.onQuality = (fx) => vfx.setQuality(fx); vfx.setQuality(engine.level.fx);
  game = new Game({ engine, input: new Input(engine.renderer.domElement), vfx, audio });
  game.ui = ui; if (debug) window.__vr = game;

  // Compile every shader variant and upload every model now, so nothing hitches mid-fight.
  ui.loading(0.85, 'Warming the engines');
  const warm = props.map((n) => { const m = spawnModel(n); m.position.set(0, 28, -150); m.traverse((o) => { o.frustumCulled = false; }); engine.scene.add(m); return m; });
  await engine.renderer.compileAsync(engine.scene, engine.camera);
  engine.render(0, 0, game.player.pos);
  for (const m of warm) engine.scene.remove(m);
  ui.loading(1, 'Ready');

  const vol = () => audio.setVolumes(settings); vol();
  on('settings', ({ name }) => { if (['master', 'music', 'sfx'].includes(name)) vol(); });
  on('ui', ({ sound }) => audio.play(sound));
  const unlock = () => audio.unlock(); // browsers need a gesture before sound; every later one is a no-op
  addEventListener('pointerdown', unlock); addEventListener('keydown', unlock);

  game.menu();
  let last = performance.now();
  engine.renderer.setAnimationLoop((now) => {
    const ms = Math.max(0, now - last); last = now; // the first rAF timestamp can predate performance.now()
    if (!debug || !game.manual) { engine.governor(ms); game.frame(ms / 1000); }
  });
}
if (debug) window.__set = setSetting;

boot().catch((e) => { console.error(e); ui.show('error', { message: String(e.message || e) }); });
