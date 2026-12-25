// HUD and screens. DOM only; the game owns the canvas. Contract: docs/TECH.md.
// markers[].angle: screen radians, atan2(dy, dx) with +y down (0 = right). damage(angle): 0 = from above, clockwise.
import { STORY } from './story.js';
import { settings, setSetting, DEFAULTS } from '../core/settings.js';
import { emit } from '../core/events.js';
import { getScores } from '../core/scores.js';

const POOL = 48;
const DIFFICULTY = {
  drifter: ['Drifter', 'Gentler fire and more room for mistakes. Learn the Seam here.'],
  runner: ['Runner', 'The intended run. You will lose hulls.'],
  voidborn: ['Voidborn', 'Harder fire, little forgiveness. For pilots who have already won.'],
};
const ACTIONS = {
  up: 'Climb', down: 'Dive', left: 'Bank left', right: 'Bank right', fire: 'Fire pulse', lock: 'Paint seekers (hold)',
  breaker: 'Voidbreak', boost: 'Boost', brake: 'Brake', rollL: 'Roll left', rollR: 'Roll right', pause: 'Pause',
};
const KEY_NAMES = {
  Mouse0: 'Left mouse', Mouse1: 'Middle mouse', Mouse2: 'Right mouse', Mouse3: 'Mouse back', Mouse4: 'Mouse forward',
  Space: 'Space', ShiftLeft: 'Left Shift', ShiftRight: 'Right Shift', ControlLeft: 'Left Ctrl', ControlRight: 'Right Ctrl',
  AltLeft: 'Left Alt', AltRight: 'Right Alt', Escape: 'Esc', ArrowUp: 'Up arrow', ArrowDown: 'Down arrow',
  ArrowLeft: 'Left arrow', ArrowRight: 'Right arrow',
};
export const keyName = (code) => KEY_NAMES[code] || code.replace(/^(Key|Digit)/, '').replace(/^Numpad/, 'Num ');
const num = (n) => Math.round(n || 0).toLocaleString('en-US');
const clock = (s) => `${Math.floor((s || 0) / 60)}:${String(Math.floor((s || 0) % 60)).padStart(2, '0')}`;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const sfx = (sound) => emit('ui', { sound });
const corner = (i, h) => `translate(${i % 2 ? `calc(${h}px - 100%)` : `${-h}px`},${i > 1 ? `calc(${h}px - 100%)` : `${-h}px`})`;

// Drawn letterforms on a 100-unit cap height: [advance width, path].
const GLYPHS = {
  V: [78, 'M0 0H20L45 74L69 0H78L47 100H36Z'],
  O: [82, 'M41-3C68 14 82 30 82 50S68 86 41 103C14 86 0 70 0 50S14 14 41-3ZM41 12C25 23 18 36 18 50S25 77 41 88C57 77 64 64 64 50S57 23 41 12Z'],
  I: [17, 'M0 0H17V100H0Z'],
  D: [72, 'M0 0H24C54 9 72 28 72 50S54 91 24 100H0ZM17 9V91H23C43 83 54 68 54 50S43 17 23 9Z'],
  R: [68, 'M0 0H30C52 3 63 14 63 28C63 42 53 52 40 55L68 100H49L23 57H17V100H0ZM17 8V49H27C39 45 45 38 45 28S39 11 27 8Z'],
  U: [72, 'M0 0H17V60C17 72 25 80 38 87C52 80 64 72 64 60V0H72V60C72 77 58 89 38 103C15 89 0 77 0 60Z'],
  N: [72, 'M0 0H17L64 76V0H72V100H58L8 20V100H0Z'],
  E: [54, 'M0 0H54V9H17V44H45V52H17V91H54V100H0Z'],
};
let marks = 0;
function wordmark(cls) {
  let x = 0;
  const paths = [...'VOIDRUNNER'].map((c) => {
    const [w, d] = GLYPHS[c];
    const p = `<path transform="translate(${x} 0)" d="${d}"/>`;
    x += w + 17;
    return p;
  }).join('');
  x -= 17;
  const id = `seam${marks++}`;
  // The Seam: a slot through the word that closes from left to right.
  return `<svg class="${cls}" viewBox="-2 -5 ${x + 4} 110" role="img" aria-label="VOIDRUNNER">
    <mask id="${id}" maskUnits="userSpaceOnUse" x="-20" y="-20" width="${x + 40}" height="140"><rect x="-20" y="-20" width="${x + 40}" height="140" fill="#fff"/><path d="M-20 45L${x + 20} 52V54L-20 63Z" fill="#000"/></mask>
    <g mask="url(#${id})" fill-rule="evenodd">${paths}</g><path class="seam" d="M-2 54.2L214 50L252 53.7L214 57.6Z"/></svg>`;
}

const btn = (act, label, extra = '') => `<button type="button" data-act="${act}" ${extra}>${label}</button>`;
const slider = (name, label, min, max, step) => `<label class="row"><span>${label}</span>
  <input type="range" data-set="${name}" min="${min}" max="${max}" step="${step}"><output></output></label>`;
const toggle = (name, label) => `<label class="row"><span>${label}</span><input type="checkbox" data-set="${name}"></label>`;
const radios = (name, label, opts) => `<fieldset class="row"><legend>${label}</legend><div class="choices">${
  opts.map(([v, t]) => `<label><input type="radio" name="${name}" data-set="${name}" value="${v}"><span>${t}</span></label>`).join('')}</div></fieldset>`;
const screen = (id, title, body, cls = '') => `<div class="screen ${cls}" data-screen="${id}" role="dialog" aria-label="${title}" hidden>${body}</div>`;
const panel = (title, body) => `<div class="panel"><h2>${title}</h2>${body}</div>`;

const storyPage = ([title, ...text], i) => `<article class="page" ${i ? 'hidden' : ''}><img src="${new URL(`../../assets/story/${i + 1}.jpg`, import.meta.url).href}" alt="" ${i ? 'loading="lazy"' : ''}><div><h2>${title}</h2>${text.map((t) => `<p>${t}</p>`).join('')}</div></article>`;
const SCREENS = [
  screen('story', 'The story', `<div data-f="pages" aria-live="polite">${STORY.map(storyPage).join('')}</div>
    <div class="storynav">${btn('storyNext', 'Next')}${btn('storyPrev', 'Back')}${btn('storyEnd', 'Skip')}<span data-f="storyAt"></span></div>`, 'story'),
  screen('loading', 'Loading', `<div class="loadbox">${wordmark('wordmark')}
    <div class="loadbar" role="progressbar" aria-label="Loading" aria-valuemin="0" aria-valuemax="100"><i></i></div>
    <p class="loadline"><span data-f="loadLabel">Waking the engines</span><b data-f="loadPct">0%</b></p></div>`, 'solid'),
  screen('menu', 'Main menu', `${wordmark('wordmark')}
    <p class="tagline">Save the survivors of the Meridian before two worlds close on them.</p>
    <nav class="menu">${btn('play', 'Fly')}${btn('difficulty', 'Difficulty <em data-f="diff"></em>')}${btn('howto', 'How to fly')}${btn('settings', 'Settings')}${btn('scores', 'High scores')}${btn('story', 'Story')}</nav>
    <p class="hint">Arrows choose, Enter selects. Mouse and gamepad work too.</p>`, 'menuscreen'),
  screen('difficulty', 'Difficulty', panel('Difficulty', `<div class="stack">${
    Object.entries(DIFFICULTY).map(([k, [n, d]]) => `<button type="button" class="option" data-act="setDiff" data-v="${k}"><b>${n}</b><span>${d}</span></button>`).join('')
  }</div>${btn('back', 'Back', 'class="back"')}`)),
  screen('howto', 'How to fly', panel('How to fly', `<div class="howto">
    <ul>
      <li><b class="gold">Save the Ember Pods.</b> There is a survivor in each. Reapers lift them to the ceiling: kill the Reaper, then catch the pod.</li>
      <li><b>Skim</b> the floor, ceiling and obstacles to fill Flux. Spend a full bar on <b>Voidbreak</b>: time slows and bullets die.</li>
      <li><b>Paint</b> targets by holding the seeker trigger, release to launch.</li>
      <li><b>Roll</b> through fire to throw it back.</li>
    </ul><dl data-f="bindList"></dl></div>${btn('back', 'Back', 'class="back"')}`)),
  screen('settings', 'Settings', panel('Settings', `<div class="scroll">
    ${radios('quality', 'Picture quality', [['auto', 'Auto'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']])}
    ${slider('master', 'Master volume', 0, 1, 0.05)}${slider('music', 'Music', 0, 1, 0.05)}${slider('sfx', 'Effects', 0, 1, 0.05)}
    ${radios('scheme', 'Steering', [['aim', 'Keys fly, mouse aims'], ['fly', 'Ship follows mouse']])}
    ${slider('sensitivity', 'Mouse sensitivity', 0.3, 2.5, 0.1)}${toggle('invertY', 'Invert vertical')}
    ${slider('shake', 'Camera shake', 0, 1, 0.1)}${toggle('flashes', 'Screen flashes')}${toggle('showFps', 'Show frame rate')}
  </div><div class="actions">${btn('back', 'Back', 'class="back"')}${btn('controls', 'Change controls')}</div>`)),
  screen('controls', 'Controls', panel('Controls', `<p class="status" data-f="bindStatus" role="status">Select an action, then press its new key or mouse button.</p>
    <div class="scroll binds">${Object.entries(ACTIONS).map(([k, n]) => `<button type="button" class="row" data-act="bind" data-v="${k}"><span>${n}</span><kbd></kbd></button>`).join('')}</div>
    <div class="actions">${btn('back', 'Back', 'class="back"')}${btn('resetKeys', 'Reset to defaults')}</div>`)),
  screen('scores', 'High scores', panel('High scores', `<div data-f="table"></div>${btn('back', 'Back', 'class="back"')}`)),
  screen('pause', 'Paused', `<div class="column"><h2>Paused</h2><nav class="menu">${btn('resume', 'Resume')}${btn('howto', 'How to fly')}${btn('settings', 'Settings')}${btn('restart', 'Restart run')}${btn('quit', 'Abandon run')}</nav></div>`, 'veil'),
  screen('refit', 'Choose a refit', `<div class="refit"><h2>Choose one refit</h2><p data-f="refitSub"></p><div class="cards" data-f="cards"></div><p class="hint">Press 1, 2 or 3</p></div>`, 'veil'),
  screen('gameover', 'Run over', `<div class="column"><h2 class="red">Your ship is lost</h2><p data-f="overStory"></p><p data-f="overRank" class="rank"></p><dl class="stats" data-f="overStats"></dl><nav class="menu">${btn('restart', 'Fly again')}${btn('quit', 'Main menu')}</nav></div>`, 'veil'),
  screen('victory', 'Victory', `<div class="column"><h2>The Heart is dead</h2><p data-f="winStory"></p><p data-f="winRank" class="rank"></p><dl class="stats" data-f="winStats"></dl><nav class="menu">${btn('descend', 'Descend again')}${btn('quit', 'Main menu')}</nav></div>`, 'veil'),
  screen('error', 'Error', panel('The ship will not start', `<p data-f="errorText" class="status"></p><p>Reload to try again. If it fails twice, check that hardware acceleration is on in your browser.</p>${btn('reload', 'Reload')}`), 'solid'),
].join('');

const SHIP = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1l3 11 6 5-7-1-2 3-2-3-7 1 6-5z"/></svg>';
const HUD = `<div class="hud" hidden>
  <div class="vignette"></div>
  <div class="banner" aria-live="polite"><b></b><span></span></div>
  <div class="markers"></div>
  <div class="reticle"><i></i><i></i><i></i><i></i><b></b></div>
  <div class="arcs">${'<div class="arc"><svg viewBox="-100 -100 200 200"><path d="M80-44A91 91 0 0 1 80 44"/></svg></div>'.repeat(4)}</div>

  <div class="cluster tl">
    <div class="sector"><span data-h="sectorName"></span><small data-h="sector"></small></div>
    <div class="progress"><i></i></div>
    <div class="embers"><svg viewBox="0 0 20 28" aria-hidden="true"><path d="M10 1C16 8 18 13 18 18a8 8 0 0 1-16 0C2 13 4 8 10 1z"/></svg>
      <b data-h="saved">0</b><span>saved</span><span class="lost"><b data-h="lost">0</b> lost</span></div>
    <div class="alarm" role="alert"></div>
  </div>
  <div class="boss" hidden><span data-h="bossName"></span><div class="bossbar"><i></i></div></div>
  <div class="cluster tr">
    <div class="score" data-h="score">0</div>
    <div class="chain"><b data-h="chain">&times;1</b><div class="chaint"><i></i></div></div>
  </div>
  <div class="alt" aria-hidden="true"><span>ceiling</span><div class="tape"><i></i></div><span>floor</span></div>
  <div class="cluster bl">
    <div class="lives"></div>
    <div class="hullrow"><b data-h="hull">100</b><span>hull</span></div>
    <div class="hullbar"><i class="lag"></i><i class="fill"></i></div>
  </div>
  <div class="cluster bc">
    <div class="fluxmsg">Flux <span></span></div>
    <div class="fluxbar"><i></i></div>
  </div>
  <div class="cluster br">
    <div class="speed"><b data-h="speed">0</b><span>m/s</span></div>
    <div class="boostbar"><i></i></div>
    <div class="weapon"><span>Pulse</span><i></i><i></i><i></i><i></i></div>
    <div class="seekers"><span>Seekers</span><div></div></div>
  </div>
  <div class="feed" role="log" aria-live="polite"></div>
  <div class="fps" hidden></div>
</div>`;

export class UI {
  constructor(callbacks = {}) {
    this.cb = callbacks;
    this.root = document.getElementById('ui');
    this.root.innerHTML = HUD + SCREENS;
    const $ = (s) => this.root.querySelector(s);
    this.$ = $;
    this.f = {};
    for (const el of this.root.querySelectorAll('[data-f]')) this.f[el.dataset.f] = el;
    this.h = {};
    for (const el of this.root.querySelectorAll('[data-h]')) this.h[el.dataset.h] = el;
    this.el = {
      hud: $('.hud'), progress: $('.progress i'), alarm: $('.alarm'), embers: $('.embers'), boss: $('.boss'), bossFill: $('.bossbar i'),
      chain: $('.chain'), chainT: $('.chaint i'), boost: $('.boostbar i'), alt: $('.alt'), altPin: $('.tape i'), lives: $('.lives'), hull: $('.hullbar .fill'),
      hullLag: $('.hullbar .lag'), bl: $('.cluster.bl'), flux: $('.cluster.bc'), fluxFill: $('.fluxbar i'), fluxKey: $('.fluxmsg span'),
      seekers: $('.seekers div'), weapon: [...this.root.querySelectorAll('.weapon i')], vignette: $('.vignette'), feed: $('.feed'),
      banner: $('.banner'), fps: $('.fps'), reticle: $('.reticle'), ticks: [...this.root.querySelectorAll('.reticle i')],
      arcs: [...this.root.querySelectorAll('.arc')],
    };
    this.cache = {};
    this.screen = null;       // contract screen
    this.view = null;         // visible screen, including UI-owned sub-screens
    this.stack = [];
    this.binding = null;
    this.armAt = 0;
    this.arcIndex = 0;
    this.#initMarkers($('.markers'));
    const measure = () => { this.edge = 6 * parseFloat(getComputedStyle(document.documentElement).fontSize); };
    addEventListener('resize', measure);
    measure();
    this.#initInput();
    this.#syncSettings();
  }

  // ---------- screens ----------
  loading(progress01, label) {
    if (this.screen !== 'loading') this.show('loading');
    const pct = Math.round(clamp(progress01, 0, 1) * 100);
    const bar = this.$('.loadbar');
    bar.firstElementChild.style.transform = `scaleX(${pct / 100})`;
    bar.setAttribute('aria-valuenow', pct);
    this.f.loadPct.textContent = `${pct}%`;
    if (label) this.f.loadLabel.textContent = label;
  }

  show(name, data) {
    const was = this.screen;
    this.screen = name;
    this.stack = [];
    this.#endBind();
    const playing = name === 'hud';
    document.body.classList.toggle('playing', playing);
    this.el.hud.hidden = !(playing || name === 'pause' || name === 'refit');
    this.el.hud.classList.toggle('behind', !playing);
    if (playing && (was === 'menu' || was === 'gameover' || was === 'victory' || was === null || was === 'loading')) this.#resetHud();
    if (name === 'menu' || name === 'gameover' || name === 'victory') this.#clearNotices();
    if (name === 'refit') this.#fillRefit(data);
    const n = data?.embersSaved || 0, people = n === 1 ? 'One person' : `${num(n)} people`;
    if (name === 'gameover') this.f.overStory.textContent = n ? `${people} will live because of you. The rest are still down there, and the Seam is closing.` : 'The survivors are still down there, and the Seam is closing.';
    if (name === 'victory') this.f.winStory.textContent = `The Marrow is dead and the Seam has stopped closing. ${n ? `${people} ${n === 1 ? 'is' : 'are'} on the way to Halden with you.` : 'But you are going on to Halden alone.'}`;
    if (name === 'gameover') this.#fillResult(this.f.overStats, this.f.overRank, data);
    if (name === 'victory') this.#fillResult(this.f.winStats, this.f.winRank, data);
    if (name === 'error') this.f.errorText.textContent = String(data?.message ?? data ?? 'Unknown error');
    // Screens that interrupt play ignore input briefly, so a held or mashed button cannot choose for you.
    this.armAt = name === 'refit' || name === 'gameover' || name === 'victory' ? performance.now() + 600 : 0;
    this.#display(playing ? null : name);
  }

  #display(view, focusEl) {
    this.view = view;
    this.padHeld = null;        // whatever is down as a screen opens must be released first
    for (const s of this.root.querySelectorAll('.screen')) s.hidden = s.dataset.screen !== view;
    if (!view) { document.activeElement?.blur(); return; }
    if (view === 'menu' || view === 'difficulty') this.f.diff.textContent = DIFFICULTY[settings.difficulty]?.[0] ?? '';
    if (view === 'howto') this.#fillHowto();
    if (view === 'story') this.#storyPage(0);
    if (view === 'scores') this.#fillScores();
    if (view === 'settings' || view === 'controls') this.#syncSettings();
    (focusEl || this.#focusables()[view === 'difficulty' ? Object.keys(DIFFICULTY).indexOf(settings.difficulty) : 0])?.focus({ focusVisible: true });
    this.#pollPad();
  }

  #open(view) {
    this.stack.push([this.view, document.activeElement]);
    this.#display(view);
  }

  #storyPage(i) {
    this.page = i;
    [...this.f.pages.children].forEach((p, j) => { p.hidden = j !== i; });
    const nav = this.view === 'story' && this.root.querySelector('.storynav'), last = i === STORY.length - 1;
    if (!nav) return;
    nav.children[0].textContent = !last ? 'Next' : this.storyThen ? 'Fly' : 'Done';
    nav.children[1].hidden = i === 0; nav.children[2].hidden = last;
    this.f.storyAt.textContent = `${i + 1} of ${STORY.length}`;
    nav.children[0].focus({ focusVisible: true });
  }

  /** Leaving the story, by the last page, Skip or Esc. The first time, that starts the run the player asked for. */
  #storyEnd() {
    const then = this.storyThen; this.storyThen = null;
    setSetting('storySeen', 2) /* 2: the rewritten story, so players of the first version see it once */;
    if (then) then(); else this.#back();
  }

  #back() {
    if (this.view === 'story' && this.storyThen) return this.#storyEnd();
    const prev = this.stack.pop();
    if (prev) { sfx('uiBack'); this.#display(prev[0], prev[1]); }
    else if (this.view === 'pause') { sfx('uiBack'); this.cb.onResume?.(); }
  }

  #fillRefit({ choices = [], sector, score } = {}) {
    this.f.refitSub.textContent = `${sector ? `Sector ${sector} cleared. ` : ''}Score ${num(score)}.`;
    this.f.cards.replaceChildren(...choices.map((c, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'card';
      b.dataset.act = 'refit';
      b.dataset.v = c.id;
      for (const [tag, text] of [['kbd', i + 1], ['b', c.name], ['span', c.desc]]) {
        b.appendChild(document.createElement(tag)).textContent = text;
      }
      return b;
    }));
  }

  #fillResult(list, rankEl, d = {}) {
    const rows = [['Score', num(d.score)], ['Best', num(Math.max(d.best || 0, d.score || 0))], ['Survivors saved', num(d.embersSaved)],
      ['Survivors lost', num(d.embersLost)], ['Kills', num(d.kills)], ['Time', clock(d.time)]];
    if (d.depth) rows.push(['Descents', num(d.depth)]);       // depth counts "descend again" loops
    list.innerHTML = rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
    rankEl.textContent = d.rank === 1 ? 'A new best run.' : d.rank ? `Number ${d.rank} on the table.` : '';
  }

  #fillScores() {
    const list = getScores();
    if (!list.length) { this.f.table.innerHTML = '<p class="status">No runs recorded yet. Fly one.</p>'; return; }
    this.f.table.innerHTML = `<table><thead><tr><th scope="col">Rank</th><th scope="col">Score</th><th scope="col">Saved</th><th scope="col">Sector</th><th scope="col">Difficulty</th><th scope="col">Date</th></tr></thead><tbody></tbody></table>`;
    const body = this.f.table.querySelector('tbody');
    list.forEach((e, i) => {
      const tr = body.insertRow();
      const date = new Date(e.date);
      for (const v of [i + 1, num(e.score), num(e.embersSaved), e.sector ?? '', DIFFICULTY[e.difficulty]?.[0] ?? '',
        Number.isNaN(+date) ? '' : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })]) tr.insertCell().textContent = v;
    });
  }

  #fillHowto() {
    const k = settings.keys;
    const n = (a) => keyName(k[a]);
    const rows = [
      [settings.scheme === 'fly' ? 'Steer' : 'Fly', settings.scheme === 'fly' ? 'Mouse' : `${n('up')} ${n('left')} ${n('down')} ${n('right')}, or arrows`],
      ['Aim', 'Mouse'], ['Fire pulse', n('fire')], ['Paint seekers', `${n('lock')}: hold, then release`], ['Voidbreak', n('breaker')],
      ['Boost / brake', `${n('boost')} / ${n('brake')}`], ['Roll', `${n('rollL')} / ${n('rollR')}`], ['Pause', n('pause')],
      ['Gamepad', 'Sticks fly and aim. RT fire, LT seekers, A Voidbreak, LB RB roll, X boost, B brake'],
    ];
    this.f.bindList.replaceChildren(...rows.flatMap(([a, b]) => {
      const dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.textContent = a; dd.textContent = b;
      return [dt, dd];
    }));
  }

  // ---------- settings and bindings ----------
  #syncSettings() {
    for (const el of this.root.querySelectorAll('[data-set]')) {
      const v = settings[el.dataset.set];
      if (el.type === 'checkbox') el.checked = !!v;
      else if (el.type === 'radio') el.checked = el.value === v;
      else { el.value = v; this.#output(el); }
    }
    for (const b of this.root.querySelectorAll('[data-act="bind"]')) b.querySelector('kbd').textContent = keyName(settings.keys[b.dataset.v]);
  }

  #output(el) {
    el.nextElementSibling.textContent = el.dataset.set === 'sensitivity' ? `${(+el.value).toFixed(1)}x` : `${Math.round(el.value * 100)}%`;
    el.style.setProperty('--at', `${((el.value - el.min) / (el.max - el.min)) * 100}%`);
  }

  #startBind(button) {
    this.#endBind();
    this.binding = button;
    button.classList.add('listening');
    button.querySelector('kbd').textContent = 'Press…';
    this.f.bindStatus.textContent = `${ACTIONS[button.dataset.v]}: press a key or mouse button. Esc cancels.`;
  }

  #endBind(message) {
    if (!this.binding) return;
    this.binding.classList.remove('listening');
    this.binding = null;
    this.f.bindStatus.textContent = message || 'Select an action, then press its new key or mouse button.';
    this.#syncSettings();
  }

  #bind(code) {
    const action = this.binding.dataset.v;
    const old = settings.keys[action];
    if (code === 'Escape' && !(action === 'pause')) return this.#endBind();
    const keys = { ...settings.keys, [action]: code };
    const other = Object.keys(ACTIONS).find((a) => a !== action && settings.keys[a] === code);
    let message = `${ACTIONS[action]} is now ${keyName(code)}.`;
    if (other) {
      if (old === 'Escape') return this.#endBind(`${keyName(code)} is used by ${ACTIONS[other]}. Pick another for Pause.`);
      keys[other] = old;                       // swap, so nothing is ever left unbound
      message += ` ${ACTIONS[other]} moved to ${keyName(old)}.`;
    }
    setSetting('keys', keys);
    sfx('uiSelect');
    this.#endBind(message);
  }

  // ---------- input (menus only) ----------
  #focusables() {
    const s = this.root.querySelector(`.screen[data-screen="${this.view}"]`);
    return s ? [...s.querySelectorAll('button, input')].filter((el) => el.type !== 'radio' || el.checked) : [];
  }

  #move(dir) {
    const list = this.#focusables();
    if (!list.length) return;
    const i = list.indexOf(document.activeElement);
    list[i < 0 ? 0 : (i + dir + list.length) % list.length].focus({ focusVisible: true });
  }

  /** Left/right on the focused control (keyboard uses native behaviour for inputs; this is for cards and gamepad). */
  #adjust(dir) {
    const el = document.activeElement;
    if (el?.type === 'range') {
      dir > 0 ? el.stepUp() : el.stepDown();
      el.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (el?.type === 'radio') {
      const group = [...el.closest('fieldset').querySelectorAll('input')];
      const next = group[(group.indexOf(el) + dir + group.length) % group.length];
      next.focus({ focusVisible: true });
      next.click();
    } else this.#move(dir);
  }

  #act(b) {
    if (performance.now() < this.armAt) return;
    const { act, v } = b.dataset;
    if (act !== 'back' && act !== 'bind') sfx('uiSelect');
    switch (act) {
      case 'play': {
        const go = () => this.cb.onStart?.(settings.difficulty);
        if (settings.storySeen === 2) go(); else { this.storyThen = go; this.#open('story'); }
        break;
      }
      case 'storyNext': if (this.page < STORY.length - 1) this.#storyPage(this.page + 1); else this.#storyEnd(); break;
      case 'storyPrev': this.#storyPage(this.page - 1); break;
      case 'storyEnd': this.#storyEnd(); break;
      case 'resume': this.cb.onResume?.(); break;
      case 'restart': this.#clearNotices(); this.#resetHud(); this.cb.onRestart?.(); break;
      case 'quit': this.cb.onQuit?.(); break;
      case 'descend': this.cb.onDescend?.(); break;
      case 'refit': this.armAt = Infinity; this.cb.onRefit?.(v); break;
      case 'back': this.#back(); break;
      case 'setDiff': setSetting('difficulty', v); this.#back(); break;
      case 'bind': sfx('uiSelect'); this.#startBind(b); break;
      case 'resetKeys':
        setSetting('keys', { ...DEFAULTS.keys });
        this.#syncSettings();
        this.f.bindStatus.textContent = 'Controls reset to defaults.';
        break;
      case 'reload': location.reload(); break;
      default: this.#open(act);
    }
  }

  #initInput() {
    let swallowClick = false;
    this.root.addEventListener('click', (e) => {
      if (swallowClick) { swallowClick = false; return; }
      const b = e.target.closest('button[data-act]');
      if (b) this.#act(b);
    });
    this.root.addEventListener('input', (e) => {
      const el = e.target, name = el.dataset.set;
      if (!name) return;
      setSetting(name, el.type === 'checkbox' ? el.checked : el.type === 'range' ? +el.value : el.value);
      if (el.type === 'range') this.#output(el);
      sfx('uiMove');
    });
    this.root.addEventListener('pointermove', (e) => {
      const b = e.target.closest('button');
      if (b && b !== document.activeElement && !this.binding) { b.focus({ preventScroll: true, focusVisible: false }); sfx('uiMove'); }
    });
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());

    // Capture phase, so a key a menu consumes never reaches the game's own listeners.
    addEventListener('keydown', (e) => {
      if (!this.view || this.view === 'loading') return;
      if (e.ctrlKey && !this.binding) return;
      const eat = () => { e.preventDefault(); e.stopImmediatePropagation(); };
      if (this.binding) { eat(); if (!e.repeat) this.#bind(e.code); return; }
      if (e.repeat && (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape')) return eat();
      const horizontal = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { eat(); this.#move(e.key === 'ArrowUp' ? -1 : 1); sfx('uiMove'); }
      else if (horizontal && document.activeElement?.tagName !== 'INPUT') { eat(); this.#move(e.key === 'ArrowLeft' ? -1 : 1); sfx('uiMove'); }
      else if (e.key === 'Escape' || e.code === settings.keys.pause) { eat(); this.#back(); }
      else if (e.key === 'Enter') {
        eat();
        const el = document.activeElement;
        if (el && this.root.contains(el)) el.click();
      } else if (this.view === 'refit' && /^(Digit|Numpad)[123]$/.test(e.code)) {
        eat();
        const card = this.f.cards.children[+e.code.at(-1) - 1];
        if (card) this.#act(card);
      }
    }, true);
    addEventListener('mousedown', (e) => {
      if (!this.binding) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      // The click that follows a left press on a button must not restart listening.
      swallowClick = e.button === 0 && !!e.target.closest?.('button');
      this.#bind(`Mouse${e.button}`);
    }, true);
  }

  // Gamepad menu navigation; runs only while a screen is up.
  #pollPad() {
    if (this.padRaf) return;
    let repeatAt = 0;
    const tick = (now) => {
      if (!this.view) { this.padRaf = 0; return; }
      const pad = [...(navigator.getGamepads?.() || [])].find(Boolean);
      if (pad) {
        const on = (i) => pad.buttons[i]?.pressed;
        const [x = 0, y = 0] = pad.axes;
        const dir = on(12) || y < -0.6 ? 'up' : on(13) || y > 0.6 ? 'down' : on(14) || x < -0.6 ? 'left' : on(15) || x > 0.6 ? 'right'
          : on(0) ? 'a' : on(1) ? 'b' : '';
        const held = this.padHeld;
        if (held === null) this.padHeld = dir;
        else if (dir !== held || (dir && dir !== 'a' && dir !== 'b' && now > repeatAt)) {
          repeatAt = now + (dir !== held ? 380 : 120);
          this.padHeld = dir;
          if (this.binding) { if (dir === 'b') this.#endBind(); }
          else if (dir === 'up' || dir === 'down') { this.#move(dir === 'up' ? -1 : 1); sfx('uiMove'); }
          else if (dir === 'left' || dir === 'right') this.#adjust(dir === 'left' ? -1 : 1);
          else if (dir === 'a') document.activeElement?.click();
          else if (dir === 'b') this.#back();
        }
      }
      this.padRaf = requestAnimationFrame(tick);
    };
    this.padRaf = requestAnimationFrame(tick);
  }

  // ---------- HUD ----------
  #clearNotices() {
    this.el.banner.classList.remove('on');
    this.el.feed.textContent = '';
  }

  #resetHud() {
    this.cache = {};
    for (const a of this.el.arcs) a.getAnimations().forEach((x) => x.cancel());
    this.markers([]);
  }

  /** Runs fn only when the value for this key changes. */
  #set(key, value, fn) {
    if (this.cache[key] !== value) { this.cache[key] = value; fn(value); }
  }

  #text(key, value) { this.#set(key, value, (v) => { this.h[key].textContent = v; }); }

  #scale(key, el, v) {
    this.#set(key, Math.round(clamp(v || 0, 0, 1) * 500) / 500, (s) => { el.style.transform = `scaleX(${s})`; });
  }

  hud(s) {
    const el = this.el;
    const hull = clamp(s.hull / (s.hullMax || 100), 0, 1);
    this.#text('hull', Math.ceil(Math.max(0, s.hull)));
    this.#scale('hullF', el.hull, hull);
    this.#scale('hullL', el.hullLag, hull);
    this.#set('low', hull <= 0.3, (v) => { el.bl.classList.toggle('low', v); el.vignette.classList.toggle('on', v); });
    this.#set('still', !settings.flashes, (v) => el.hud.classList.toggle('noflash', v));
    this.#set('lives', s.lives, (n) => {
      el.lives.innerHTML = SHIP.repeat(clamp(n, 0, 6));
      el.lives.setAttribute('aria-label', `${n} hulls`);
    });
    this.#text('score', num(s.score));
    this.#set('chainN', s.chain, (c) => { this.h.chain.textContent = `×${c}`; el.chain.classList.toggle('on', c > 1); });
    this.#scale('chainT', el.chainT, s.chain > 1 ? s.chainT : 0);
    this.#scale('flux', el.fluxFill, s.flux);
    this.#set('full', s.flux >= 0.999, (v) => el.flux.classList.toggle('full', v));
    this.#set('breakKey', settings.keys.breaker, (k) => { el.fluxKey.textContent = `full. Press ${keyName(k).toUpperCase()}`; });

    this.#set('seekMax', s.seekersMax, (n) => { el.seekers.innerHTML = '<i><b></b></i>'.repeat(clamp(n, 0, 12)); this.cache.seek = undefined; });
    this.#set('seek', Math.floor((s.seekers || 0) * 10) / 10, (n) => {
      [...el.seekers.children].forEach((pip, i) => {
        pip.firstChild.style.transform = `scaleY(${clamp(n - i, 0, 1)})`;
        pip.classList.toggle('ready', n - i >= 1);
      });
    });
    this.#set('weapon', s.weapon, (w) => el.weapon.forEach((p, i) => p.classList.toggle('on', i < w)));
    this.#text('speed', Math.round(s.speed || 0));
    this.#set('boosting', s.speed > 110, (v) => this.h.speed.parentElement.classList.toggle('boost', v));
    this.#scale('boostF', el.boost, s.boost ?? 1);            // boost = fuel left
    this.#set('skim', s.skim > 0, (v) => el.flux.classList.toggle('skimming', v));

    this.#text('saved', s.embersSaved || 0);
    this.#text('lost', s.embersLost || 0);
    // embersActive = Embers off the floor (lifted or falling).
    this.#set('lifting', s.embersActive || 0, (n) => {
      el.embers.classList.toggle('alarmed', n > 0);
      el.alarm.textContent = n > 1 ? `${n} Ember Pods in danger` : n ? 'An Ember Pod is in danger' : '';
    });

    this.#text('sectorName', s.sectorName || '');
    this.#set('sector', s.sector, (n) => { this.h.sector.textContent = n ? `Sector ${n} of 3` : ''; });
    this.#scale('progress', el.progress, s.progress);
    this.#set('boss', s.boss ? s.boss.name : '', (name) => { el.boss.hidden = !name; this.h.bossName.textContent = name; });
    if (s.boss) this.#scale('bossHp', el.bossFill, s.boss.hp);

    this.#set('alt', Math.round(clamp(s.altitude || 0, 0, 1) * 200), (a) => {
      el.altPin.style.transform = `translateY(${-a / 2}cqh)`;
      el.alt.classList.toggle('near', a < 24 || a > 176);
    });
    this.#set('fpsOn', settings.showFps, (v) => { el.fps.hidden = !v; });
    if (settings.showFps) this.#set('fps', Math.round(s.fps || 0), (v) => { el.fps.textContent = `${v} fps`; });
  }

  #initMarkers(layer) {
    this.free = [];
    this.live = new Map();
    this.frame = 0;
    const corners = '<i></i><i></i><i></i><i></i>';
    for (let i = 0; i < POOL; i++) {
      const el = document.createElement('div');
      el.className = 'mk';
      el.hidden = true;
      el.innerHTML = `<div class="bk">${corners}</div><div class="lk">${corners}<b></b></div>
        <svg class="glyph" viewBox="-12 -12 24 24"><path/></svg><svg class="arrow" viewBox="-30 -30 60 60"><path d="M28 0L14-10L18 0L14 10Z"/></svg><u><s></s></u>`;
      layer.appendChild(el);
      this.free.push({
        el, seen: 0, kind: '', br: el.children[0].children, lock: el.children[1], lk: el.children[1].children,
        glyph: el.querySelector('.glyph'), path: el.querySelector('.glyph path'), arrow: el.querySelector('.arrow'), hp: el.querySelector('u'), hpFill: el.querySelector('s'),
        x: NaN, y: NaN, size: NaN, lockV: -1, hpV: -1, off: null, angle: NaN,
      });
    }
  }

  markers(list) {
    const frame = ++this.frame;
    // Release slots for ids that vanished before handing out new ones.
    for (const m of list) { const s = this.live.get(m.id); if (s) s.seen = frame; }
    for (const [id, s] of this.live) {
      if (s.seen !== frame) { s.el.hidden = true; this.live.delete(id); this.free.push(s); }
    }
    const W = innerWidth, H = innerHeight, edge = this.edge;
    for (const m of list) {
      let s = this.live.get(m.id);
      if (!s) {
        s = this.free.pop();
        if (!s) continue;
        s.seen = frame;
        s.el.hidden = false;
        s.x = s.lockV = s.hpV = s.size = s.angle = -999;
        s.off = null;
        s.kind = '';
        this.live.set(m.id, s);
      }
      if (s.kind !== m.kind) {
        s.kind = m.kind;
        s.el.dataset.kind = m.kind;
        // glyph: ember flame, reaper sickle pair, pickup cross
        s.path.setAttribute('d', m.kind === 'ember' ? 'M0-10C5-4 7-1 7 3A7 7 0 0 1-7 3C-7-1-5-4 0-10Z'
          : m.kind === 'reaper' ? 'M0-11L10 8H-10ZM-1.5-4V2H1.5V-4ZM-1.5 4V6.500H1.5V4Z'
            : m.kind === 'pickup' ? 'M0-8L8 0L0 8L-8 0Z' : '');
      }
      const off = !!m.off;
      if (s.off !== off) { s.off = off; s.el.classList.toggle('off', off); s.size = -999; }
      const x = Math.round(off ? clamp(m.x, edge, W - edge) : m.x), y = Math.round(off ? clamp(m.y, edge / 2, H - edge / 2) : m.y);
      if (s.x !== x || s.y !== y) { s.x = x; s.y = y; s.el.style.transform = `translate3d(${x}px,${y}px,0)`; }
      if (off) {
        const a = Math.round((m.angle || 0) * 50) / 50;
        if (s.angle !== a) { s.angle = a; s.arrow.style.transform = `rotate(${a}rad)`; }
      }
      const size = Math.round(clamp(m.size || 40, 22, 420) / 2) * 2;
      if (s.size !== size) {
        s.size = size;
        s.lockV = -999;
        const h = size / 2;
        for (let i = 0; i < 4; i++) s.br[i].style.transform = corner(i, h);
        s.hp.style.transform = `translate(-50%,${h + 6}px)`;
        s.glyph.style.transform = off ? 'translate(-50%,-50%)' : `translate(-50%,calc(${-h - 4}px - 100%))`;
      }
      const lock = Math.round(clamp(m.lock || (m.kind === 'lock' ? 0.001 : 0), 0, 1) * 40) / 40;
      if (s.lockV !== lock) {
        s.lockV = lock;
        s.el.classList.toggle('locking', lock > 0);
        s.el.classList.toggle('locked', lock >= 1);
        if (lock > 0) {
          const h = Math.max(size, 34) / 2 * (1.9 - 0.9 * lock) + 2;
          s.lock.style.transform = `rotate(${45 + (1 - lock) * 135}deg)`;
          for (let i = 0; i < 4; i++) s.lk[i].style.transform = corner(i, h);
        }
      }
      const hp = m.hp == null || off ? -1 : Math.round(clamp(m.hp, 0, 1) * 50) / 50;
      if (s.hpV !== hp) {
        s.hpV = hp;
        s.hp.hidden = hp < 0 || hp >= 1;
        s.hpFill.style.transform = `scaleX(${Math.max(hp, 0)})`;
      }
    }
  }

  reticle(x, y, spread, hot) {
    const el = this.el;
    this.#set('rx', `translate3d(${Math.round(x)}px,${Math.round(y)}px,0)`, (t) => { el.reticle.style.transform = t; });
    this.#set('spread', Math.round(clamp(spread || 0, 0, 120)), (s) => {
      const r = 7 + s;
      el.ticks[0].style.transform = `translate(-50%,calc(${-r}px - 100%))`;
      el.ticks[1].style.transform = `translate(-50%,${r}px)`;
      el.ticks[2].style.transform = `translate(calc(${-r}px - 100%),-50%)`;
      el.ticks[3].style.transform = `translate(${r}px,-50%)`;
    });
    this.#set('hot', !!hot, (v) => el.reticle.classList.toggle('hot', v));
  }

  message(text, sub = '', seconds = 3) {
    const b = this.el.banner;
    b.children[0].textContent = text;
    b.children[1].textContent = sub;
    b.classList.add('on');
    clearTimeout(this.bannerTimer);
    this.bannerTimer = setTimeout(() => b.classList.remove('on'), seconds * 1000);
  }

  /** One line of teaching, under the banner and clear of the ship. */
  hint(text, seconds = 5) {
    if (!this.hintEl) { this.hintEl = document.createElement('p'); this.hintEl.className = 'hint'; this.hintEl.setAttribute('role', 'status'); this.el.banner.after(this.hintEl); }
    this.hintEl.textContent = text; this.hintEl.classList.add('on');
    clearTimeout(this.hintTimer);
    this.hintTimer = setTimeout(() => this.hintEl.classList.remove('on'), seconds * 1000);
  }

  toast(text, kind = 'info') {
    const p = document.createElement('p');
    p.className = kind;
    p.textContent = text;
    this.el.feed.append(p);
    while (this.el.feed.children.length > 4) this.el.feed.firstChild.remove();
    setTimeout(() => p.remove(), 3200);
  }

  damage(angle, amount = 10) {
    const a = this.el.arcs[this.arcIndex++ % this.el.arcs.length];
    const strength = settings.flashes ? clamp(0.55 + amount / 40, 0.55, 1) : 0.55;
    const turn = `rotate(${angle - Math.PI / 2}rad)`;
    a.getAnimations().forEach((x) => x.cancel());
    a.animate([{ opacity: strength, transform: turn }, { opacity: strength, transform: turn, offset: 0.35 }, { opacity: 0, transform: turn }],
      { duration: 900, easing: 'ease-out' });
  }
}
