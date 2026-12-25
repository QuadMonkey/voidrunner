// Renderer, lights, sky, quality scaling.
import * as THREE from 'three';
import { atmo, createSky } from './atmosphere.js';
import { materials } from './materials.js';
import { settings } from './settings.js';
import { on } from './events.js';
import { Post } from '../fx/post.js';

const LEVELS = { // height: target render height in pixels
  low: { height: 720, samples: 0, shadow: 0, bloom: 0.5, taps: 3, fx: 0 },
  medium: { height: 900, samples: 2, shadow: 1024, bloom: 0.75, taps: 5, fx: 1 },
  high: { height: 1080, samples: 4, shadow: 2048, bloom: 1, taps: 6, fx: 2 },
  ultra: { height: 1800, samples: 4, shadow: 2048, bloom: 1, taps: 10, fx: 3 },
};

export class Engine {
  constructor(canvas) {
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    r.toneMapping = THREE.NoToneMapping; r.info.autoReset = false;
    r.shadowMap.type = THREE.PCFShadowMap;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(66, 1.78, 0.5, 1400);
    this.scene.add(this.camera, createSky());
    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    Object.assign(this.sun.shadow.camera, { left: -75, right: 75, top: 130, bottom: -60, near: 10, far: 420 });
    this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.25;
    this.kick = new THREE.DirectionalLight(0xffffff, 1.1); // light from the far end, under the ceiling
    this.fill = new THREE.DirectionalLight(0xffffff, 1.2); // from behind the player, so enemies are not pure silhouettes
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
    this.scene.add(this.sun, this.sun.target, this.kick, this.kick.target, this.fill, this.fill.target, this.hemi);
    this.post = new Post(r, this.scene, this.camera);
    this.dyn = 1; this.ceiling = 1; this.avg = 16; this.stable = 0; this.fps = 60; this.envs = new Map();
    this.onQuality = null;
    addEventListener('resize', () => this.resize());
    on('settings', ({ name }) => { if (name === 'quality') { this.dyn = this.ceiling = 1; this.applyQuality(); } });
    this.applyQuality();
  }
  get level() { return LEVELS[settings.quality] || LEVELS.high; }
  applyQuality() {
    const q = this.level;
    this.renderer.shadowMap.enabled = q.shadow > 0; this.sun.castShadow = q.shadow > 0;
    if (q.shadow && this.sun.shadow.mapSize.x !== q.shadow) { this.sun.shadow.mapSize.set(q.shadow, q.shadow); this.sun.shadow.map?.dispose(); this.sun.shadow.map = null; }
    this.post.u.uTaps.value = q.taps;
    this.resize(); this.onQuality?.(q.fx);
  }
  resize() {
    const w = innerWidth, h = innerHeight, q = this.level;
    if (!w || !h) return;
    this.post.setSize(w, h, Math.min(devicePixelRatio, q.height / h) * this.dyn, q.samples);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }
  /** Auto quality: drop resolution quickly when frames run long, creep back up when they do not. */
  governor(ms) {
    this.avg += (Math.min(ms, 100) - this.avg) * 0.05; this.fps = 1000 / this.avg;
    if (settings.quality !== 'auto') return;
    this.stable += ms;
    if (this.avg > 19 && this.stable > 900 && this.dyn > 0.55) { this.ceiling = Math.max(0.55, this.dyn - 0.04); this.dyn = Math.max(0.55, this.dyn * Math.max(0.82, Math.sqrt(16.5 / this.avg))); this.stable = 0; this.resize(); }
    else if (this.avg < 17.2 && this.stable > 9000 && this.dyn < 1) { this.ceiling = Math.min(1, this.ceiling + 0.03); this.dyn = Math.min(this.ceiling, this.dyn + 0.08); this.stable = 0; this.resize(); }
  }

  /** Blend towards a sector look (see sectors.js). k = 1 snaps. */
  setLook(L, k = 1) {
    const c = (dst, hex) => dst.lerp(tmpC.set(hex), k), f = (a, b) => a + (b - a) * k;
    c(atmo.uFogColor.value, L.fog); c(atmo.uFogLow.value, L.low); c(atmo.uFogHigh.value, L.high); c(atmo.uGlowColor.value, L.glow);
    atmo.uFogDensity.value = f(atmo.uFogDensity.value, L.density);
    c(this.sun.color, L.sun); this.sun.intensity = f(this.sun.intensity, L.sunI);
    c(this.kick.color, L.glow); c(this.fill.color, L.sun); c(this.hemi.color, L.sky); c(this.hemi.groundColor, L.ground); this.hemi.intensity = f(this.hemi.intensity, L.hemi);
    c(materials.M_Lamp.emissive, L.lamp); materials.M_Lamp.emissiveIntensity = f(materials.M_Lamp.emissiveIntensity, L.lampE);
    materials.M_Glow.emissiveIntensity = f(materials.M_Glow.emissiveIntensity, L.glowE);
    c(materials.M_Bone.color, L.bone); c(materials.M_Iron.color, L.iron);
    const u = this.post.u; u.uExposure.value = f(u.uExposure.value, L.exposure); u.uSat.value = f(u.uSat.value, L.sat); c(u.uGain.value, L.gain); c(u.uLift.value, L.lift);
    if (k === 1) { this.scene.environment = this.envFor(L); this.scene.environmentIntensity = L.env; }
  }
  /** Reflection probe painted from the sector palette: dark sides, bright far end, warm below, pale above. */
  envFor(L) {
    if (this.envs.has(L)) return this.envs.get(L);
    const s = new THREE.Scene(), add = (hex, I, w, h, x, y, z) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(I), side: THREE.DoubleSide }));
      m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m);
    };
    s.background = new THREE.Color(L.fog).multiplyScalar(0.7);
    add(L.glow, 7, 9, 5, 0, 1, -14); add(L.sky, 1.6, 30, 30, 0, 10, 0); add(L.low, 1.2, 30, 30, 0, -8, 0);
    for (let i = -2; i <= 2; i++) { add(L.lamp, 3, 1.2, 0.3, -9, -4, i * 5); add(L.lamp, 3, 1.2, 0.3, 9, -4, i * 5); add(L.sun, 4, 0.5, 5, i * 4, 9, -4); }
    add(L.sun, 1.5, 8, 4, 0, 5, 14);
    const pm = new THREE.PMREMGenerator(this.renderer), rt = pm.fromScene(s, 0.03);
    pm.dispose(); s.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
    this.envs.set(L, rt.texture);
    return rt.texture;
  }

  render(dt, time, focus) {
    // Snap the shadow frustum to whole texels so edges do not crawl.
    const step = 150 / (this.sun.shadow.mapSize.x || 1024) * 2, z = Math.round(focus.z / step) * step, x = Math.round(focus.x * 0.5 / step) * step;
    this.sun.target.position.set(x, 10, z - 40); this.sun.position.set(x + 55, 180, z - 150);
    this.kick.target.position.set(0, 40, z); this.kick.position.set(-30, -10, z - 160);
    this.fill.target.position.set(0, 28, z - 100); this.fill.position.set(-25, 45, z + 60);
    this.renderer.info.reset();
    this.post.render(dt, time);
  }
}
const tmpC = new THREE.Color();
