// HDR scene -> bloom -> one combined grade pass (radial blur, shock distortion, tone map, colour grade, vignette, grain).
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

const Grade = {
  uniforms: {
    tDiffuse: { value: null }, uTime: { value: 0 }, uAspect: { value: 1.78 }, uExposure: { value: 1 },
    uBlur: { value: 0 }, uCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uShock: { value: new THREE.Vector4(0.5, 0.5, 0, 0) },   // centre xy, radius, strength
    uSlow: { value: 0 }, uHurt: { value: 0 }, uWhite: { value: 0 },
    uLift: { value: new THREE.Color(0, 0, 0) }, uGain: { value: new THREE.Color(1, 1, 1) }, uSat: { value: 1 },
    uTaps: { value: 6 },
  },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: /* glsl */`
    varying vec2 vUv;
    uniform sampler2D tDiffuse; uniform float uTime, uAspect, uExposure, uBlur, uSlow, uHurt, uWhite, uSat; uniform int uTaps;
    uniform vec2 uCenter; uniform vec4 uShock; uniform vec3 uLift, uGain;
    float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    // AgX (Troy Sobotka), polynomial fit by Benjamin Wrensch.
    vec3 agx(vec3 v) {
      const mat3 A = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104);
      v = A * v; v = clamp((log2(max(v, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0);
      vec3 x2 = v * v, x4 = x2 * x2;
      return 15.5 * x4 * x2 - 40.14 * x4 * v + 31.96 * x4 - 6.868 * x2 * v + 0.4298 * x2 + 0.1191 * v - 0.00232;
    }
    vec3 agxEotf(vec3 v) {
      const mat3 B = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
      return B * v;
    }
    void main() {
      vec2 uv = vUv, d = uv - uShock.xy; d.x *= uAspect;
      float r = length(d), ring = 1.0 - smoothstep(0.0, 0.09, abs(r - uShock.z));
      uv -= normalize(d + 1e-5) * ring * uShock.w;
      vec2 dir = uv - uCenter; float edge = dot(dir, dir);
      float amt = uBlur * smoothstep(0.02, 0.45, edge);
      vec3 c = vec3(0.0);
      if (amt < 0.002) c = texture2D(tDiffuse, uv).rgb;
      else {
        float j = hash(gl_FragCoord.xy + uTime), n = 0.0;
        for (int i = 0; i < 12; i++) { if (i >= uTaps) break; c += texture2D(tDiffuse, uv - dir * amt * (float(i) + j) / float(uTaps)).rgb; n += 1.0; }
        c /= n;
      }
      float ca = 0.0016 + uHurt * 0.006 + ring * uShock.w * 0.2 + uSlow * 0.002;
      c.r = mix(c.r, texture2D(tDiffuse, uv - dir * ca).r, 0.5); c.b = mix(c.b, texture2D(tDiffuse, uv + dir * ca).b, 0.5);
      c *= uExposure;
      c = agx(c);
      c = c * (1.0 + 0.16 * (c - 0.5)) ;                              // gentle contrast
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, uSat * 1.22 * (1.0 - uSlow * 0.65));
      c = c * uGain + uLift * (1.0 - l);
      c = agxEotf(c);
      c = mix(c, c * vec3(0.75, 0.95, 1.1), uSlow * 0.6);
      float vig = smoothstep(0.95, 0.25, length((vUv - 0.5) * vec2(1.05, 0.95)));
      c *= mix(0.62, 1.0, vig);
      c = mix(c, vec3(0.75, 0.06, 0.02), uHurt * (1.0 - vig) * 0.8);
      c = mix(c, vec3(0.93, 0.96, 0.95), uWhite);
      c += (hash(vUv * 917.0 + fract(uTime)) - 0.5) * 0.022;
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);                   // the AgX curve output is already display-encoded
    }`,
};

export class Post {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }));
    this.composer.addPass(new RenderPass(scene, camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.42, 0.62, 1.0);
    this.composer.addPass(this.bloom);
    this.grade = new ShaderPass(Grade);
    this.composer.addPass(this.grade);
    this.u = this.grade.uniforms;
  }
  /** w,h are CSS pixels; scale is render pixels per CSS pixel. */
  setSize(w, h, scale, samples) {
    if (this.composer.renderTarget1.samples !== samples) {
      this.composer.renderTarget1.samples = this.composer.renderTarget2.samples = samples;
      this.composer.renderTarget1.dispose(); this.composer.renderTarget2.dispose();
    }
    this.renderer.setPixelRatio(scale);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(scale);
    this.composer.setSize(w, h);
    this.u.uAspect.value = w / h;
  }
  render(dt, time) { this.u.uTime.value = time % 100; this.composer.render(dt); }
}
