// One draw call for every projectile in the game: camera-facing capsules between two bent points.
import * as THREE from 'three';
import { atmo, GLSL_BEND, GLSL_FOG } from '../core/atmosphere.js';

export class BoltRenderer {
  constructor(scene, cap = 700) {
    this.cap = cap; this.n = 0;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const attr = (name, size) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * size), size); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, a); return a; };
    this.pos = attr('iPos', 3); this.dir = attr('iDir', 3); this.col = attr('iCol', 4); this.wid = attr('iWid', 1);
    const mat = new THREE.ShaderMaterial({
      uniforms: atmo, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: /* glsl */`
        attribute vec3 iPos, iDir; attribute vec4 iCol; attribute float iWid;
        varying vec2 vP; varying float vL; varying vec4 vC; varying vec3 vV;
        ${GLSL_BEND}
        void main() {
          vec3 a = vrBend((viewMatrix * vec4(iPos - iDir, 1.0)).xyz), b = vrBend((viewMatrix * vec4(iPos + iDir, 1.0)).xyz);
          vec3 mid = (a + b) * 0.5, hd = (b - a) * 0.5, eye = normalize(mid);
          float w = max(iWid, -mid.z * 0.0022);                    // never thinner than about a pixel and a half
          vec3 flatD = hd - eye * dot(hd, eye); float len = length(flatD); // apparent half length: end-on needles become round orbs
          vec3 ext = len > 1e-3 ? flatD / len : vec3(1.0, 0.0, 0.0), side = normalize(cross(ext, eye));
          vec3 v = mid + position.x * (hd + ext * w) + side * position.y * w;
          vP = vec2(position.x * (len + w) / w, position.y); vL = len / w; vC = iCol; vV = v;
          gl_Position = projectionMatrix * vec4(v, 1.0);
        }`,
      fragmentShader: /* glsl */`
        varying vec2 vP; varying float vL; varying vec4 vC; varying vec3 vV;
        ${GLSL_FOG}
        void main() {
          float r = length(vec2(max(abs(vP.x) - vL, 0.0), vP.y));
          if (r > 1.0) discard;
          float core = smoothstep(0.42, 0.18, r), halo = pow(1.0 - r, 2.2);
          vec3 c = mix(vC.rgb * halo * 1.6, vec3(1.0, 0.97, 0.94) * 2.4 * (1.0 - 0.8 * vC.a) + vC.rgb * 1.5, core);
          float a = max(core, halo * vC.a), f = 1.0 - 0.7 * vrFogAmount(vV);
          gl_FragColor = vec4(c * f, a * f);
        }`,
    });
    this.mesh = new THREE.Mesh(g, mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 20;
    scene.add(this.mesh);
  }
  begin() { this.n = 0; }
  /** a = halo opacity: keep it high for enemy fire so it still reads against bright fog. */
  add(p, dx, dy, dz, r, g, b, a, w) {
    const i = this.n; if (i >= this.cap) return; this.n++;
    this.pos.setXYZ(i, p.x, p.y, p.z); this.dir.setXYZ(i, dx, dy, dz); this.col.setXYZW(i, r, g, b, a); this.wid.setX(i, w);
  }
  end() {
    this.mesh.geometry.instanceCount = this.n; this.mesh.visible = this.n > 0;
    for (const a of [this.pos, this.dir, this.col, this.wid]) { a.clearUpdateRanges(); a.addUpdateRange(0, this.n * a.itemSize); a.needsUpdate = true; }
  }
}
