import { settings } from './settings.js';

const ARROWS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
const PAD = { fire: 7, lock: 6, breaker: 0, boost: 2, brake: 1, rollL: 4, rollR: 5, pause: 9 };
const dead = (v) => (Math.abs(v) < 0.16 ? 0 : (v - Math.sign(v) * 0.16) / 0.84);
const clamp = (v, a) => Math.max(-a, Math.min(a, v));

/** Turns keyboard, mouse and gamepad into actions. aim is in half-screen-heights from the centre, +y up. */
export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.held = new Set(); this.edges = new Set(); this.padWas = {}; this.padNow = {};
    this.move = { x: 0, y: 0 }; this.aim = { x: 0, y: 0 };
    this.enabled = false; this.onLockLost = null; this.usingPad = false;
    addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      if (e.code === 'Tab' || e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      if (!e.repeat) this.press(e.code);
    });
    addEventListener('keyup', (e) => this.held.delete(e.code));
    addEventListener('blur', () => { this.held.clear(); });
    canvas.addEventListener('mousedown', (e) => { if (this.enabled) { this.lockPointer(); this.press('Mouse' + e.button); } });
    addEventListener('mouseup', (e) => this.held.delete('Mouse' + e.button));
    addEventListener('contextmenu', (e) => { if (this.enabled) e.preventDefault(); });
    addEventListener('mousemove', (e) => {
      if (!this.enabled) return;
      this.usingPad = false;
      const h = innerHeight / 2;
      if (!this.noLock) { // relative even while capture is pending, so the crosshair never jumps to the cursor
        if (Math.hypot(e.movementX, e.movementY) > h) return; // browsers on Windows can report a bogus huge step while captured
        this.aim.x += e.movementX / h * settings.sensitivity;
        this.aim.y -= e.movementY / h * settings.sensitivity * (settings.invertY ? -1 : 1);
      } else {
        this.aim.x = (e.clientX - innerWidth / 2) / h;
        this.aim.y = -(e.clientY - h) / h * (settings.invertY ? -1 : 1);
      }
      this.clampAim();
    });
    document.addEventListener('pointerlockerror', () => { this.noLock = !this.everLocked; }); // capture unavailable here: follow the cursor instead
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement === canvas) { this.everLocked = true; this.noLock = false; if (!this.enabled) document.exitPointerLock(); } // granted after a pause: let go
      if (document.pointerLockElement !== canvas && this.enabled) this.onLockLost?.();
    });
  }
  press(code) { this.held.add(code); this.edges.add(code); }
  clampAim() { this.aim.x = clamp(this.aim.x, innerWidth / innerHeight * 0.86); this.aim.y = clamp(this.aim.y, 0.8); }
  lockPointer() {
    if (document.pointerLockElement !== this.canvas) this.canvas.requestPointerLock?.()?.catch?.(() => { /* handled by pointerlockerror */ });
  }
  setEnabled(on) {
    this.enabled = on; this.held.clear(); this.edges.clear(); this.padWas = this.padNow;
    if (on) this.lockPointer(); else if (document.pointerLockElement) document.exitPointerLock();
  }
  isDown(a) { return this.held.has(settings.keys[a]) || !!this.padNow[a]; }
  pressed(a) { return this.edges.has(settings.keys[a]) || (!!this.padNow[a] && !this.padWas[a]); }
  /** Call once at the start of each frame. */
  poll(dt) {
    this.padWas = this.padNow; this.padNow = {};
    let x = this.isDown('right') - this.isDown('left'), y = this.isDown('up') - this.isDown('down');
    for (const [code, a] of Object.entries(ARROWS)) if (this.held.has(code)) { if (a === 'left') x--; if (a === 'right') x++; if (a === 'up') y++; if (a === 'down') y--; }
    const pad = [...(navigator.getGamepads?.() || [])].find((p) => p?.connected);
    if (pad) {
      for (const [a, i] of Object.entries(PAD)) this.padNow[a] = (pad.buttons[i]?.value || 0) > 0.35;
      const px = dead(pad.axes[0] || 0), py = -dead(pad.axes[1] || 0), ax = dead(pad.axes[2] || 0), ay = -dead(pad.axes[3] || 0);
      x += px; y += py * (settings.invertY ? -1 : 1);
      if (px || py || ax || ay) this.usingPad = true;
      if (this.usingPad) { // spring the reticle to the stick so releasing it recentres the guns
        const k = 1 - Math.exp(-9 * dt);
        this.aim.x += ((ax * 0.95 + px * 0.25) - this.aim.x) * k; this.aim.y += ((ay * 0.7 + py * 0.18) - this.aim.y) * k;
      }
    }
    const l = Math.hypot(x, y);
    if (l > 1) { x /= l; y /= l; }
    this.move.x = x; this.move.y = y;
  }
  /** Call at the end of each frame. */
  flush() { this.edges.clear(); }
}
