// FALCON STRIKE — world: sky dome, terrain, ocean, clouds, lighting
import * as THREE from 'three';
import { ctx } from './context.js';

/* ---------------- noise ---------------- */
function hash(ix, iy) {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function vnoise(x, y) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash(x0, y0), b = hash(x0 + 1, y0), c = hash(x0, y0 + 1), d = hash(x0 + 1, y0 + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y, oct) {
  let s = 0, amp = 0.5, f = 1, norm = 0;
  for (let i = 0; i < oct; i++) { s += amp * vnoise(x * f, y * f); norm += amp; f *= 2.013; amp *= 0.5; }
  return s / norm;
}
function ridged(x, y, oct) {
  let s = 0, amp = 0.5, f = 1, norm = 0;
  for (let i = 0; i < oct; i++) {
    const n = 1 - Math.abs(vnoise(x * f, y * f) * 2 - 1);
    s += amp * n * n; norm += amp; f *= 2.07; amp *= 0.5;
  }
  return s / norm;
}

/* ---------------- terrain height field ---------------- */
export function terrainHeight(x, z) {
  const base = fbm(x * 0.00042, z * 0.00042, 5);            // continents 0..1
  let h = (base - 0.46) * 850;
  const mm = fbm(x * 0.00035 + 31.7, z * 0.00035 - 17.3, 3); // mountain mask
  if (mm > 0.50) {
    const t = (mm - 0.50) / 0.50;
    const r = ridged(x * 0.0009 + 3, z * 0.0009 - 9, 4);
    h += Math.pow(t, 1.15) * (0.45 + r * 1.1) * 2600;
  }
  h += (fbm(x * 0.0016 + 5, z * 0.0016 + 11, 3) - 0.5) * 45; // detail
  // play-zone bias: keep the combat arena mostly land with hills & lakes
  const dc = Math.sqrt(x * x + z * z);
  if (dc < 9000) h += Math.pow(1 - dc / 9000, 1.5) * 420;
  return h;
}

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

function terrainColor(h, ny, x, z, out) {
  const jitter = fbm(x * 0.004 + 7, z * 0.004 - 3, 2);
  let r, g, b;
  if (h < 4) {                       // beach / underwater sand
    const t = clamp((h + 40) / 44, 0, 1);
    r = lerp(0.30, 0.74, t); g = lerp(0.30, 0.68, t); b = lerp(0.28, 0.50, t);
  } else if (h < 320) {              // lowland: grass → dry
    const t = clamp(h / 320 + (jitter - 0.5) * 0.4, 0, 1);
    r = lerp(0.26, 0.52, t); g = lerp(0.40, 0.45, t); b = lerp(0.16, 0.24, t);
  } else if (h < 750) {              // foothills → rock
    const t = clamp((h - 320) / 430, 0, 1);
    r = lerp(0.50, 0.44, t); g = lerp(0.44, 0.41, t); b = lerp(0.27, 0.37, t);
  } else {                           // high rock → snow
    const t = clamp((h - 750) / 420, 0, 1);
    r = lerp(0.44, 0.94, t); g = lerp(0.41, 0.95, t); b = lerp(0.37, 0.98, t);
  }
  // steep slopes → exposed rock
  const slope = 1 - ny;
  if (slope > 0.18 && h > 10) {
    const t = clamp((slope - 0.18) * 2.6, 0, 1) * 0.85;
    r = lerp(r, 0.40, t); g = lerp(g, 0.37, t); b = lerp(b, 0.34, t);
  }
  // subtle per-vertex tint
  const j2 = 0.92 + jitter * 0.16;
  out[0] = r * j2; out[1] = g * j2; out[2] = b * j2;
}

/* ---------------- sky ---------------- */
const SKY_VERT = `
  varying vec3 vDir;
  void main(){
    vDir = position;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
  }`;
const SKY_FRAG = `
  varying vec3 vDir;
  uniform vec3 uSun, uZenith, uHorizon, uGround, uSunCol;
  void main(){
    vec3 dir = normalize(vDir);
    float y = dir.y;
    vec3 col = mix(uHorizon, uZenith, smoothstep(0.0, 0.5, y));
    if (y < 0.0) col = mix(uHorizon, uGround, min(1.0, -y * 4.0));
    float sd = max(dot(dir, uSun), 0.0);
    col += uSunCol * pow(sd, 1500.0) * 22.0;   // disc
    col += uSunCol * pow(sd, 14.0) * 0.38;     // glow
    col += uSunCol * pow(sd, 3.0) * 0.10;      // haze
    gl_FragColor = vec4(col, 1.0);
  }`;

/* ---------------- ocean ---------------- */
const SEA_VERT = `
  varying vec3 vWorld;
  void main(){
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;
const SEA_FRAG = `
  varying vec3 vWorld;
  uniform float uTime, uFogDensity;
  uniform vec3 uSun, uSunCol, uFogColor, uHorizon;
  void main(){
    vec2 p = vWorld.xz;
    // analytic wave normal (sum of sines)
    float t = uTime;
    float dhx = 0.0, dhz = 0.0;
    // wave 1
    float a1 = 0.55, f1 = 0.045, s1 = 1.1;
    dhx += a1 * f1 * cos(p.x * f1 + t * s1) * 1.4;
    // wave 2 (diagonal)
    float a2 = 0.35, f2 = 0.075, s2 = -0.9;
    float ph2 = (p.x * 0.7 + p.z * 0.7) * f2 + t * s2;
    dhx += a2 * f2 * 0.7 * cos(ph2);
    dhz += a2 * f2 * 0.7 * cos(ph2);
    // wave 3 chop
    float a3 = 0.2, f3 = 0.16, s3 = 2.0;
    float ph3 = (-p.x * 0.3 + p.z) * f3 + t * s3;
    dhx += a3 * f3 * -0.3 * cos(ph3);
    dhz += a3 * f3 * cos(ph3);
    vec3 n = normalize(vec3(-dhx, 1.0, -dhz));
    vec3 vdir = normalize(cameraPosition - vWorld);
    float fres = pow(1.0 - max(dot(vdir, n), 0.0), 3.5);
    vec3 deep = vec3(0.012, 0.05, 0.09);
    vec3 shallow = vec3(0.03, 0.12, 0.16);
    vec3 base = mix(deep, shallow, 0.4 + 0.3 * n.x);
    vec3 refl = mix(uHorizon, vec3(0.35, 0.55, 0.85), 0.5);
    vec3 col = mix(base, refl, clamp(fres * 0.95, 0.0, 1.0));
    float spec = pow(max(dot(reflect(-uSun, n), vdir), 0.0), 90.0);
    col += uSunCol * spec * 2.4;
    // manual exp2 fog to match scene
    float dist = length(cameraPosition - vWorld);
    float f = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
    col = mix(col, uFogColor, clamp(f, 0.0, 1.0));
    gl_FragColor = vec4(col, 1.0);
  }`;

/* ---------------- clouds ---------------- */
function cloudTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.filter = 'blur(16px)';
  g.fillStyle = 'rgba(255,255,255,0.85)';
  const blobs = 10;
  for (let i = 0; i < blobs; i++) {
    const x = 50 + Math.random() * 156, y = 80 + Math.random() * 96;
    const r = 26 + Math.random() * 46;
    g.beginPath(); g.ellipse(x, y, r, r * 0.62, 0, 0, Math.PI * 2); g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* ================= World ================= */
export class World {
  constructor(scene) {
    this.scene = scene;
    this.time = 0;
    this.fogDensity = 1.1e-4;
    this.sunDir = new THREE.Vector3(-0.34, 0.30, -0.62).normalize();
    this.snapX = NaN; this.snapZ = NaN;

    const fogCol = new THREE.Color(0xa8c4dd);
    scene.fog = new THREE.FogExp2(fogCol, this.fogDensity);

    /* sky dome */
    const skyMat = new THREE.ShaderMaterial({
      uniforms: {
        uSun: { value: this.sunDir },
        uZenith: { value: new THREE.Color(0x1e5bb8) },
        uHorizon: { value: new THREE.Color(0xa8c4dd) },
        uGround: { value: new THREE.Color(0x7e93a8) },
        uSunCol: { value: new THREE.Color(0xfff2d0) },
      },
      vertexShader: SKY_VERT, fragmentShader: SKY_FRAG,
      side: THREE.BackSide, depthWrite: false, fog: false,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(22000, 32, 16), skyMat);
    this.sky.renderOrder = -10;
    scene.add(this.sky);

    /* lights */
    this.sun = new THREE.DirectionalLight(0xfff0dd, 2.8);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -800; sc.right = 800; sc.top = 800; sc.bottom = -800;
    sc.near = 400; sc.far = 7000;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 1.6;
    scene.add(this.sun);
    scene.add(this.sun.target);
    scene.add(new THREE.HemisphereLight(0x9fc3e8, 0x5a6b4a, 0.55));

    /* terrain chunks */
    this.CHUNK = 2048; this.SEG = 64; this.GRID = 7;
    this.CELL = this.CHUNK / this.SEG;
    this.chunks = [];
    const half = (this.GRID - 1) / 2;
    for (let i = 0; i < this.GRID; i++) {
      for (let j = 0; j < this.GRID; j++) {
        const geo = new THREE.PlaneGeometry(this.CHUNK, this.CHUNK, this.SEG, this.SEG);
        geo.rotateX(-Math.PI / 2); // local XZ plane, y up
        const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.receiveShadow = true;
        scene.add(mesh);
        const n = (this.SEG + 1) * (this.SEG + 1);
        this.chunks.push({ i, j, mesh, geo, colors: new Float32Array(n * 3) });
      }
    }
    this.half = half;

    /* ocean */
    this.seaMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSun: { value: this.sunDir },
        uSunCol: { value: new THREE.Color(0xfff2d0) },
        uFogColor: { value: fogCol.clone() },
        uHorizon: { value: new THREE.Color(0xa8c4dd) },
        uFogDensity: { value: this.fogDensity },
      },
      vertexShader: SEA_VERT, fragmentShader: SEA_FRAG, fog: false,
    });
    this.sea = new THREE.Mesh(new THREE.PlaneGeometry(70000, 70000, 1, 1), this.seaMat);
    this.sea.rotation.x = -Math.PI / 2;
    scene.add(this.sea);

    /* clouds */
    const tex = cloudTexture();
    this.clouds = [];
    const R = 13000;
    for (let i = 0; i < 110; i++) {
      const m = new THREE.SpriteMaterial({
        map: tex, transparent: true, depthWrite: false, fog: true,
        opacity: 0.22 + Math.random() * 0.3,
        color: new THREE.Color().setHSL(0.58, 0.12, 0.92 + Math.random() * 0.08),
      });
      const s = new THREE.Sprite(m);
      const bx = (Math.random() * 2 - 1) * R, bz = (Math.random() * 2 - 1) * R;
      const by = 750 + Math.random() * 1750;
      const size = 450 + Math.random() * 1100;
      s.scale.set(size, size * (0.42 + Math.random() * 0.2), 1);
      s.position.set(bx, by, bz);
      s.userData = { bx, by, bz };
      scene.add(s);
      this.clouds.push(s);
    }
    this.R = R;
  }

  height(x, z) { return terrainHeight(x, z); }

  rebuildChunk(ch, ox, oz) {
    const { geo, colors } = ch;
    const pos = geo.attributes.position;
    const SEGp = this.SEG + 1;
    for (let lz = 0; lz < SEGp; lz++) {
      for (let lx = 0; lx < SEGp; lx++) {
        const idx = lz * SEGp + lx;
        const wx = ox + lx * this.CELL, wz = oz + lz * this.CELL;
        pos.setY(idx, terrainHeight(wx, wz));
      }
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    const nrm = geo.attributes.normal;
    const out = [0, 0, 0];
    for (let k = 0; k < pos.count; k++) {
      const wx = ox + (k % SEGp) * this.CELL, wz = oz + Math.floor(k / SEGp) * this.CELL;
      terrainColor(pos.getY(k), nrm.getY(k), wx, wz, out);
      colors[k * 3] = out[0]; colors[k * 3 + 1] = out[1]; colors[k * 3 + 2] = out[2];
    }
    if (!geo.attributes.color) {
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    } else {
      geo.attributes.color.needsUpdate = true;
    }
    geo.computeBoundingSphere();
  }

  recenter(fx, fz) {
    const sx = Math.round(fx / this.CHUNK) * this.CHUNK;
    const sz = Math.round(fz / this.CHUNK) * this.CHUNK;
    if (sx === this.snapX && sz === this.snapZ) return;
    this.snapX = sx; this.snapZ = sz;
    for (const ch of this.chunks) {
      const ox = sx + (ch.i - this.half) * this.CHUNK;
      const oz = sz + (ch.j - this.half) * this.CHUNK;
      if (ch.mesh.position.x !== ox || ch.mesh.position.z !== oz) {
        this.rebuildChunk(ch, ox, oz);
        ch.mesh.position.set(ox, 0, oz);
      }
    }
  }

  update(dt, focus) {
    this.time += dt;
    this.recenter(focus.x, focus.z);
    // sky follows camera
    this.sky.position.copy(ctx.camera.position);
    this.sea.position.set(focus.x, 0, focus.z);
    this.seaMat.uniforms.uTime.value = this.time;
    // shadow camera follows focus
    this.sun.position.copy(focus).addScaledVector(this.sunDir, 3500);
    this.sun.target.position.copy(focus);
    this.sun.target.updateMatrixWorld();
    // cloud wrap around focus
    const R = this.R;
    for (const c of this.clouds) {
      const u = c.userData;
      let x = u.bx - focus.x, z = u.bz - focus.z;
      if (x > R) u.bx -= 2 * R; else if (x < -R) u.bx += 2 * R;
      if (z > R) u.bz -= 2 * R; else if (z < -R) u.bz += 2 * R;
      c.position.x = u.bx; c.position.z = u.bz;
    }
  }
}
