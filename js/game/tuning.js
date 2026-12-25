// Every number worth arguing about lives here or in sectors.js.
export const PLAYER = {
  cruise: 95, boost: 150, brake: 60, latX: 64, latY: 50, response: 7.5,
  hull: 100, lives: 3, invuln: 1.2, radius: 2.3, hitRadius: 1.7, boundX: 51,
  rollTime: 0.48, rollCd: 0.85, rollDash: 78, parryRadius: 7.5,
  skimRange: 9, skimRate: 0.2, // Flux per second at zero distance
  boostDrain: 0.36, boostRegen: 0.24, brakeDrain: 0.2,
  crash: 34, scrape: 16,
};
export const WEAPONS = {
  pulse: [
    { every: 0.105, dmg: 9, bolts: [[-1, 0], [1, 0]] },
    { every: 0.092, dmg: 10, bolts: [[-1, 0], [1, 0]] },
    { every: 0.095, dmg: 8, bolts: [[-1, 0], [1, 0], [-1, 0.022], [1, 0.022]] },
    { every: 0.085, dmg: 9.5, bolts: [[-1, 0], [1, 0], [-1, 0.022], [1, 0.022]] },
  ],
  boltSpeed: 640, boltLife: 0.85,
  seekers: 6, seekerRegen: 1.6, seekerDmg: 46, lockTime: 0.11, lockPx: 0.13,
  breakRadius: 230, breakDmg: 140, breakSlow: 2.6,
};
export const DIFFICULTY = { // scales
  drifter: { hurt: 0.55, hp: 0.85, fire: 0.7, count: 0.8, score: 0.7 },
  runner: { hurt: 1, hp: 1, fire: 1, count: 1, score: 1 },
  voidborn: { hurt: 1.45, hp: 1.2, fire: 1.4, count: 1.25, score: 1.6 },
};
export const REFITS = [
  { id: 'hull', name: 'Reinforced hull', desc: 'Maximum hull +25, and a full repair.' },
  { id: 'racks', name: 'Seeker racks', desc: 'Four more seekers, reloaded faster.' },
  { id: 'skim', name: 'Skim vanes', desc: 'Flux charges from further out, and faster.' },
  { id: 'coils', name: 'Hot coils', desc: 'Pulse cannons fire 20% faster.' },
  { id: 'parry', name: 'Mirror plating', desc: 'Rolls reflect bullets for longer and from further away.' },
  { id: 'mercy', name: 'Merciful break', desc: 'Voidbreak also repairs 30 hull.' },
  { id: 'cradle', name: 'Ember cradle', desc: 'Rescued Embers are worth double and repair more.' },
  { id: 'spare', name: 'Spare hull', desc: 'One more life.' },
];
