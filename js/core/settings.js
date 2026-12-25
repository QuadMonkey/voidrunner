import { emit } from './events.js';

const KEY = 'voidrunner.settings.v1';
export const DEFAULTS = {
  quality: 'auto',        // auto | low | medium | high | ultra
  difficulty: 'runner',   // drifter | runner | voidborn
  master: 0.8, music: 0.7, sfx: 0.9,
  scheme: 'aim',          // aim: WASD moves + mouse aims | fly: ship chases the mouse
  sensitivity: 1, invertY: false,
  shake: 1, flashes: true, showFps: false,
  keys: {
    up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD',
    fire: 'Mouse0', lock: 'Mouse2', breaker: 'Space', boost: 'ShiftLeft', brake: 'KeyC',
    rollL: 'KeyQ', rollR: 'KeyE', pause: 'Escape',
  },
};

function load() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* blocked or corrupt storage: use defaults */ }
  return { ...structuredClone(DEFAULTS), ...saved, keys: { ...DEFAULTS.keys, ...saved.keys } };
}
export const settings = load();

export function setSetting(name, value) {
  settings[name] = value;
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* storage blocked: session only */ }
  emit('settings', { name, value });
}
