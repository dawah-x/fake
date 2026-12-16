// FALCON STRIKE — particle / explosion / flash effects
import * as THREE from 'three';
import { ctx } from './context.js';

const V = new THREE.Vector3();

const VERT = `
  attribute float aSize; attribute float aAlpha; attribute vec3 aColor;
  uniform float uScale;
  varying float vA; varying vec3 vC;
  void main(){
    vA = aAlpha; vC = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uScale / max(1.0, -mv.z);
    gl_Position = projectionMatrix * mv;
  }`;
const FRAG = `
  varying float vA; varying vec3 vC;
  void main(){
    vec2 d = gl_PointCoord - 0.5;
    float r = length(d);
    float a = smoothstep(0.5, 0.07, r) * vA;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vC, a);
  }`;

function makePool(scene, max, additive, gravity, drag) {
  const geo = new THREE.BufferGeometry();
  const posA = new Float32Array(max * 3);
  const colA = new Float32Array(max * 3);
  const sizA = new Float32Array(max);
  const alpA = new Float32Array(max);
  geo.setAttribute('position', new THREE.BufferAttribute(posA, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aColor', new THREE.BufferAttribute(colA, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizA, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpA, 1).setUsage(THREE.DynamicDrawUsage));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 600 } },
    vertexShader: VERT, fragmentShader: FRAG,
    transparent: true, depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = additive ? 6 : 4;
  scene.add(pts);

  const px = new Float32Array(max * 3), vv = new Float32Array(max * 3);
  const life = new Float32Array(max), maxLife = new Float32Array(max);
  const s0 = new Float32Array(max), s1 = new Float32Array(max), a0 = new Float32Array(max);

  const pool = {
    n: 0, geo, mat,
    spawn(x, y, z, vx, vy, vz, lf, size0, size1, alpha0, r, g, b) {
      if (pool.n >= max) return;
      const i = pool.n++;
      px[i * 3] = x; px[i * 3 + 1] = y; px[i * 3 + 2] = z;
      vv[i * 3] = vx; vv[i * 3 + 1] = vy; vv[i * 3 + 2] = vz;
      life[i] = lf; maxLife[i] = lf;
      s0[i] = size0; s1[i] = size1; a0[i] = alpha0;
      colA[i * 3] = r; colA[i * 3 + 1] = g; colA[i * 3 + 2] = b;
    },
    update(dt, uScale) {
      let i = 0;
      while (i < pool.n) {
        life[i] -= dt;
        if (life[i] <= 0) {
          const j = --pool.n;
          if (i !== j) {
            for (let k = 0; k < 3; k++) {
              px[i * 3 + k] = px[j * 3 + k]; vv[i * 3 + k] = vv[j * 3 + k];
              colA[i * 3 + k] = colA[j * 3 + k];
            }
            life[i] = life[j]; maxLife[i] = maxLife[j];
            s0[i] = s0[j]; s1[i] = s1[j]; a0[i] = a0[j];
          }
          continue;
        }
        const dr = 1 - drag * dt;
        vv[i * 3] *= dr; vv[i * 3 + 2] *= dr;
        vv[i * 3 + 1] = vv[i * 3 + 1] * dr + gravity * dt;
        px[i * 3] += vv[i * 3] * dt;
        px[i * 3 + 1] += vv[i * 3 + 1] * dt;
        px[i * 3 + 2] += vv[i * 3 + 2] * dt;
        i++;
      }
      for (i = 0; i < pool.n; i++) {
        const t = life[i] / maxLife[i];
        posA[i * 3] = px[i * 3]; posA[i * 3 + 1] = px[i * 3 + 1]; posA[i * 3 + 2] = px[i * 3 + 2];
        sizA[i] = s1[i] + (s0[i] - s1[i]) * t;
        alpA[i] = a0[i] * (t * t * 0.35 + t * 0.65);
      }
      geo.attributes.position.needsUpdate = true;
      geo.attributes.aColor.needsUpdate = true;
      geo.attributes.aSize.needsUpdate = true;
      geo.attributes.aAlpha.needsUpdate = true;
      geo.setDrawRange(0, pool.n);
      mat.uniforms.uScale.value = uScale;
    },
  };
  return pool;
}

export const fx = {
  fire: null, smoke: null, debris: null,
  rings: [], ringIdx: 0,
  lights: [], lightIdx: 0,

  init(scene) {
    this.fire = makePool(scene, 900, true, 0, 1.6);
    this.smoke = makePool(scene, 700, false, 1.6, 0.7);
    // wreckage chunks: dark, gravity-heavy, barely dragged
    this.debris = makePool(scene, 260, false, -17, 0.12);
    // shockwave rings
    const ringGeo = new THREE.RingGeometry(0.78, 1, 42);
    for (let i = 0; i < 8; i++) {
      const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
        color: 0xffd9a0, transparent: true, opacity: 0, side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      m.visible = false; m.rotation.x = -Math.PI / 2;
      scene.add(m);
      this.rings.push({ mesh: m, life: 0, max: 0.55, scale: 1 });
    }
    // flash lights
    for (let i = 0; i < 4; i++) {
      const L = new THREE.PointLight(0xffb060, 0, 900, 2);
      L.visible = false;
      scene.add(L);
      this.lights.push(L);
    }
  },

  ring(x, y, z, scale) {
    const r = this.rings[this.ringIdx = (this.ringIdx + 1) % this.rings.length];
    r.mesh.position.set(x, y, z);
    r.mesh.visible = true;
    r.life = r.max; r.scale = scale;
    r.mesh.scale.setScalar(3 * scale);
    r.mesh.material.opacity = 0.9;
  },

  flash(x, y, z, scale) {
    const L = this.lights[this.lightIdx = (this.lightIdx + 1) % this.lights.length];
    L.position.set(x, y, z);
    L.visible = true;
    L.intensity = 160000 * scale;
    L.distance = 900 * scale;
  },

  explosion(x, y, z, scale = 1) {
    const R = Math.random;
    // bright core flash
    this.fire.spawn(x, y, z, 0, 0, 0, 0.13, 16 * scale, 70 * scale, 1, 1, 0.96, 0.88);
    // fireball
    const nF = Math.round(30 * Math.min(scale, 2.2));
    for (let i = 0; i < nF; i++) {
      const th = R() * Math.PI * 2, ph = Math.acos(2 * R() - 1);
      const sp = (5 + R() * 20) * scale;
      const dx = Math.sin(ph) * Math.cos(th), dy = Math.cos(ph), dz = Math.sin(ph) * Math.sin(th);
      const cr = R();
      const col = cr < 0.3 ? [1, 0.95, 0.72] : cr < 0.72 ? [1, 0.58, 0.18] : [1, 0.33, 0.07];
      this.fire.spawn(x, y, z, dx * sp, Math.abs(dy) * sp * 0.75 + 2, dz * sp,
        0.35 + R() * 0.6, (4 + R() * 5) * scale, (10 + R() * 15) * scale, 0.95, col[0], col[1], col[2]);
    }
    // sparks
    for (let i = 0; i < 12; i++) {
      const th = R() * Math.PI * 2, ph = Math.acos(2 * R() - 1);
      const sp = (18 + R() * 55) * scale;
      this.fire.spawn(x, y, z, Math.sin(ph) * Math.cos(th) * sp, Math.cos(ph) * sp, Math.sin(ph) * Math.sin(th) * sp,
        0.4 + R() * 0.7, 1.4 * scale, 0.4, 1, 1, 0.86, 0.55);
    }
    // smoke
    const nS = Math.round(18 * Math.min(scale, 2.2));
    for (let i = 0; i < nS; i++) {
      const th = R() * Math.PI * 2;
      const sp = (2 + R() * 7) * scale;
      this.smoke.spawn(x + (R() - 0.5) * 6, y + (R() - 0.5) * 6, z + (R() - 0.5) * 6,
        Math.cos(th) * sp, 2.5 + R() * 6 * scale, Math.sin(th) * sp,
        1.6 + R() * 2.2, (6 + R() * 7) * scale, (28 + R() * 28) * scale, 0.5,
        0.16 + R() * 0.05, 0.15 + R() * 0.05, 0.145 + R() * 0.05);
    }
    // wreckage debris shower
    const nD = Math.round(11 * Math.min(scale, 2));
    for (let i = 0; i < nD; i++) {
      const th = R() * Math.PI * 2, ph = Math.acos(2 * R() - 1);
      const sp = (12 + R() * 42) * scale;
      const g = 0.10 + R() * 0.16;
      this.debris.spawn(x, y, z,
        Math.sin(ph) * Math.cos(th) * sp, Math.abs(Math.cos(ph)) * sp * 0.8 + 4, Math.sin(ph) * Math.sin(th) * sp,
        1.1 + R() * 1.4, (1.5 + R() * 2.2) * scale, 0.7 * scale, 1,
        g, g * 0.92, g * 0.85);
    }
    this.ring(x, y, z, scale);
    this.flash(x, y, z, scale);
    // ground interaction: dust ring (or spray over water)
    if (ctx.world) {
      const gh = Math.max(ctx.world.height(x, z), 0);
      const agl = y - gh;
      if (agl < 60 && y < 120) this.groundDust(x, gh + 1, z, scale, gh < 0.5);
    }
    // camera shake by proximity
    if (ctx.camera) {
      const d = ctx.camera.position.distanceTo(V.set(x, y, z));
      ctx.shake = Math.min(2.4, ctx.shake + Math.max(0, 1 - d / 700) * 1.2 * Math.min(scale, 2));
    }
  },

  // expanding dust ring when an explosion meets ground (or water spray at sea)
  groundDust(x, y, z, scale = 1, water = false) {
    const R = Math.random;
    const n = Math.round(16 * Math.min(scale, 2));
    for (let i = 0; i < n; i++) {
      const th = (i / n) * Math.PI * 2 + R() * 0.4;
      const sp = (13 + R() * 16) * scale;
      if (water) {
        // pale spray plume
        this.smoke.spawn(x, y, z,
          Math.cos(th) * sp * 0.5, 9 + R() * 14 * scale, Math.sin(th) * sp * 0.5,
          1.1 + R() * 1.1, (5 + R() * 6) * scale, (24 + R() * 22) * scale, 0.6,
          0.82, 0.87, 0.9);
      } else {
        // tan dust blown radially outward
        this.smoke.spawn(x + Math.cos(th) * 4, y + 1, z + Math.sin(th) * 4,
          Math.cos(th) * sp, 2.5 + R() * 6 * scale, Math.sin(th) * sp,
          1.5 + R() * 1.6, (7 + R() * 8) * scale, (34 + R() * 34) * scale, 0.52,
          0.50 + R() * 0.08, 0.45 + R() * 0.07, 0.38 + R() * 0.06);
      }
    }
  },

  // small dirt/dust puff (bullet impacts on ground)
  puff(x, y, z) {
    const R = Math.random;
    for (let i = 0; i < 3; i++) {
      this.smoke.spawn(x, y, z, (R() - 0.5) * 6, 2 + R() * 4, (R() - 0.5) * 6,
        0.6 + R() * 0.5, 2, 9, 0.55, 0.5, 0.46, 0.4);
    }
  },

  // sparks on metal hit
  sparks(x, y, z, n = 5) {
    const R = Math.random;
    for (let i = 0; i < n; i++) {
      const th = R() * Math.PI * 2, ph = Math.acos(2 * R() - 1);
      const sp = 8 + R() * 26;
      this.fire.spawn(x, y, z, Math.sin(ph) * Math.cos(th) * sp, Math.cos(ph) * sp, Math.sin(ph) * Math.sin(th) * sp,
        0.25 + R() * 0.4, 1.6, 0.5, 1, 1, 0.9, 0.55);
    }
  },

  update(dt) {
    if (!this.fire) return;
    // uScale: world-size → pixel size for point sprites
    let uScale = 600;
    if (ctx.camera && ctx.renderer) {
      const size = ctx.renderer.getSize(new THREE.Vector2());
      const fovRad = ctx.camera.fov * Math.PI / 180;
      uScale = size.y / (2 * Math.tan(fovRad / 2));
    }
    this.fire.update(dt, uScale);
    this.smoke.update(dt, uScale);
    this.debris.update(dt, uScale);
    // rings
    for (const r of this.rings) {
      if (r.life <= 0) continue;
      r.life -= dt;
      if (r.life <= 0) { r.mesh.visible = false; continue; }
      const s = 1 - r.life / r.max;
      r.mesh.scale.setScalar((3 + s * 60) * r.scale);
      r.mesh.material.opacity = Math.pow(1 - s, 1.6) * 0.85;
      if (ctx.camera) r.mesh.lookAt(ctx.camera.position);
    }
    // flash lights
    for (const L of this.lights) {
      if (!L.visible) continue;
      L.intensity *= Math.exp(-dt * 13);
      if (L.intensity < 500) { L.visible = false; L.intensity = 0; }
    }
  },

  clear() {
    if (!this.fire) return;
    this.fire.n = 0; this.smoke.n = 0; this.debris.n = 0;
    this.fire.geo.setDrawRange(0, 0);
    this.smoke.geo.setDrawRange(0, 0);
    this.debris.geo.setDrawRange(0, 0);
    for (const r of this.rings) { r.life = 0; r.mesh.visible = false; }
    for (const L of this.lights) { L.visible = false; L.intensity = 0; }
  },
};
