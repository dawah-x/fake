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
  return airbaseFlatten(x, z, h);
}

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

/* ---------------- airbase plateau (single source of truth for physics too) ---------------- */
export const AIRBASE = { x: 2750, z: 1750, elev: 360, len: 1500, wid: 74 };

function airbaseFlatten(x, z, h) {
  const dx = Math.abs(x - AIRBASE.x) - (AIRBASE.len / 2 + 40);
  const dz = Math.abs(z - AIRBASE.z) - (AIRBASE.wid / 2 + 40);
  const outside = Math.max(dx, dz);
  if (outside >= 300) return h;
  const t = outside <= 0 ? 1 : 1 - outside / 300;
  const s = t * t * (3 - 2 * t);
  return h + (AIRBASE.elev - h) * s;
}
function nearAirbase(x, z, margin) {
  const dx = Math.abs(x - AIRBASE.x) - AIRBASE.len / 2;
  const dz = Math.abs(z - AIRBASE.z) - AIRBASE.wid / 2;
  return Math.max(dx, dz) < margin;
}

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
  // airbase: tarmac under runway, mown grass around the field
  const adx = Math.abs(x - AIRBASE.x), adz = Math.abs(z - AIRBASE.z);
  if (adx < AIRBASE.len / 2 + 200 && adz < AIRBASE.wid / 2 + 200) {
    if (adx < AIRBASE.len / 2 + 6 && adz < AIRBASE.wid / 2 + 4) {
      r = 0.175; g = 0.185; b = 0.195;
    } else {
      const t = clamp(1 - Math.max(adx - AIRBASE.len / 2, adz - AIRBASE.wid / 2) / 200, 0, 1);
      r = lerp(r, 0.27, t * 0.75); g = lerp(g, 0.43, t * 0.75); b = lerp(b, 0.17, t * 0.75);
    }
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

/* ---------------- runway markings texture ---------------- */
function runwayTexture() {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 96;
  const g = c.getContext('2d');
  g.fillStyle = '#31343a';
  g.fillRect(0, 0, 1024, 96);
  // asphalt speckle
  for (let i = 0; i < 1400; i++) {
    const v = 34 + Math.random() * 40;
    g.fillStyle = `rgba(${v},${v + 2},${v + 6},0.55)`;
    g.fillRect(Math.random() * 1024, Math.random() * 96, 2 + Math.random() * 3, 1 + Math.random() * 2);
  }
  // edge lines
  g.fillStyle = 'rgba(235,238,240,0.92)';
  g.fillRect(0, 7, 1024, 4);
  g.fillRect(0, 85, 1024, 4);
  // centerline dashes
  for (let x = 40; x < 1024; x += 74) g.fillRect(x, 45, 44, 5);
  // threshold piano keys (both ends)
  for (const x0 of [18, 1024 - 18 - 60]) {
    for (let k = 0; k < 6; k++) g.fillRect(x0 + k * 10, 16, 5, 64);
  }
  // runway designators, readable on approach from either end
  g.fillStyle = 'rgba(235,238,240,0.95)';
  g.font = 'bold 44px Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.save(); g.translate(150, 48); g.rotate(-Math.PI / 2); g.fillText('09', 0, 0); g.restore();
  g.save(); g.translate(1024 - 150, 48); g.rotate(Math.PI / 2); g.fillText('27', 0, 0); g.restore();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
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
        this.chunks.push({ i, j, mesh, built: false });
      }
    }
    this.half = half;

    /* airbase: runway, apron, hangars, tower */
    this.buildAirbase();

    /* high-altitude airliner + contrail */
    this.buildAirliner();

    /* vegetation (instanced, rebuilt as the world recenters) */
    this.buildVegetation();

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

    /* cirrus deck — thin high wisps above everything */
    this.cirrus = [];
    const Rc = 18000;
    for (let i = 0; i < 30; i++) {
      const m = new THREE.SpriteMaterial({
        map: tex, transparent: true, depthWrite: false, fog: true,
        opacity: 0.09 + Math.random() * 0.08,
        color: new THREE.Color().setHSL(0.58, 0.06, 0.97),
      });
      const s = new THREE.Sprite(m);
      const bx = (Math.random() * 2 - 1) * Rc, bz = (Math.random() * 2 - 1) * Rc;
      const by = 6800 + Math.random() * 2600;
      s.scale.set(3200 + Math.random() * 2800, 750 + Math.random() * 550, 1);
      s.position.set(bx, by, bz);
      s.userData = { bx, by, bz };
      scene.add(s);
      this.cirrus.push(s);
    }
    this.Rc = Rc;
  }

  height(x, z) { return terrainHeight(x, z); }

  /**
   * Prevailing wind (m/s, vector the air moves TOWARD): freshens with
   * altitude and varies gently over the terrain. Deterministic — tests
   * and the windsock / HUD agree on it.
   */
  windAt(x, y, z) {
    const alt = Math.max(y || 0, 0);
    const shear = 0.55 + Math.min(alt, 6000) / 6000 * 0.95; // boundary-layer profile
    const gust = Math.sin(x * 0.00042 + z * 0.00031) * 1.6 + Math.sin(z * 0.0007 + 1.7) * 0.9;
    const spd = Math.max(1.2, 4.2 + gust) * shear;
    // blows toward ~075° (east-northeast) — i.e. from the WSW
    return { x: spd * 0.96, y: 0, z: spd * -0.28 };
  }

  /* ---------- airbase structures ---------- */
  buildAirbase() {
    const A = AIRBASE;
    const scene = this.scene;
    const g = new THREE.Group();

    const rwy = new THREE.Mesh(
      new THREE.PlaneGeometry(A.len, A.wid),
      new THREE.MeshStandardMaterial({ map: runwayTexture(), roughness: 0.95, metalness: 0 })
    );
    rwy.rotation.x = -Math.PI / 2;
    rwy.position.set(A.x, A.elev + 0.25, A.z);
    rwy.receiveShadow = true;
    g.add(rwy);

    const apronMat = new THREE.MeshStandardMaterial({ color: 0x3c3f45, roughness: 0.95 });
    const apron = new THREE.Mesh(new THREE.PlaneGeometry(300, 190), apronMat);
    apron.rotation.x = -Math.PI / 2;
    apron.position.set(A.x - A.len / 2 + 250, A.elev + 0.2, A.z + 150);
    apron.receiveShadow = true;
    g.add(apron);

    // hangars
    const hangarMat = new THREE.MeshStandardMaterial({ color: 0x878d96, roughness: 0.7, metalness: 0.35 });
    const doorMat = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.9 });
    for (let i = 0; i < 3; i++) {
      const hx = A.x - A.len / 2 + 160 + i * 100;
      const hz = A.z + 175;
      const box = new THREE.Mesh(new THREE.BoxGeometry(78, 17, 48), hangarMat);
      box.position.set(hx, A.elev + 8.5, hz);
      box.castShadow = true; box.receiveShadow = true;
      g.add(box);
      const door = new THREE.Mesh(new THREE.PlaneGeometry(58, 12), doorMat);
      door.position.set(hx, A.elev + 6.5, hz - 24.2);
      door.rotation.y = Math.PI;
      g.add(door);
    }

    // control tower
    const towerMat = new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 0.65, metalness: 0.3 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x16283a, roughness: 0.12, metalness: 0.7 });
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(15, 34, 15), towerMat);
    shaft.position.set(A.x - A.len / 2 + 90, A.elev + 17, A.z - 130);
    shaft.castShadow = true;
    g.add(shaft);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(24, 9, 24), glassMat);
    cab.position.set(A.x - A.len / 2 + 90, A.elev + 38, A.z - 130);
    cab.castShadow = true;
    g.add(cab);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(27, 1.6, 27), towerMat);
    roof.position.set(A.x - A.len / 2 + 90, A.elev + 43.3, A.z - 130);
    g.add(roof);

    // runway edge lights (small emissive dots)
    const lightGeo = new THREE.SphereGeometry(0.7, 6, 5);
    const lightMat = new THREE.MeshBasicMaterial({ color: 0xffe9a0, fog: false });
    const lights = new THREE.InstancedMesh(lightGeo, lightMat, 40);
    const d = new THREE.Object3D();
    let li = 0;
    for (let k = 0; k < 20; k++) {
      const lx = A.x - A.len / 2 + 20 + k * ((A.len - 40) / 19);
      for (const side of [-1, 1]) {
        d.position.set(lx, A.elev + 0.7, A.z + side * (A.wid / 2 + 3));
        d.updateMatrix();
        lights.setMatrixAt(li++, d.matrix);
      }
    }
    lights.count = li;
    g.add(lights);

    /* windsock — animated from windAt() in update() */
    const sock = new THREE.Group();
    const poleMat = new THREE.MeshStandardMaterial({ color: 0xc8ccd2, metalness: 0.6, roughness: 0.4 });
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 7, 6), poleMat);
    pole.position.y = 3.5;
    pole.castShadow = true;
    sock.add(pole);
    const sockPivot = new THREE.Group();
    sockPivot.position.y = 6.8;
    const sockGeo = new THREE.ConeGeometry(0.75, 4.2, 8);
    sockGeo.rotateX(Math.PI / 2);   // apex → +Z (downwind)
    sockGeo.translate(0, 0, 2.1);   // wide end sits on the pole
    const sockMesh = new THREE.Mesh(sockGeo,
      new THREE.MeshStandardMaterial({ color: 0xff7a1a, roughness: 0.85, side: THREE.DoubleSide }));
    sockPivot.add(sockMesh);
    sock.add(sockPivot);
    sock.position.set(A.x - A.len / 2 + 70, A.elev, A.z - 95);
    g.add(sock);
    this.windsock = sock;
    this.windsockPivot = sockPivot;

    /* apron ground crew: fuel truck, tug, cargo — scale cues for the field */
    const mkVeh = (w, h, d, col, x, z, ry = 0) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d),
        new THREE.MeshStandardMaterial({ color: col, roughness: 0.6, metalness: 0.3 }));
      m.position.set(x, A.elev + h / 2 + 0.3, z);
      m.rotation.y = ry;
      m.castShadow = true;
      g.add(m);
      return m;
    };
    // fuel tanker (white tank on a red chassis)
    const tanker = mkVeh(10.5, 2.6, 2.8, 0xe8eaec, A.x - A.len / 2 + 300, A.z + 165, 0.35);
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 8, 10),
      new THREE.MeshStandardMaterial({ color: 0xd8dade, roughness: 0.45, metalness: 0.5 }));
    tank.rotation.z = Math.PI / 2;
    tank.position.set(0, 1.6, 0);
    tanker.add(tank);
    mkVeh(3.2, 2.2, 2.6, 0xd23b2a, A.x - A.len / 2 + 288, A.z + 161, 0.35); // cab
    mkVeh(4.4, 1.7, 2.4, 0xe8b21a, A.x - A.len / 2 + 340, A.z + 185, -0.6); // tug
    mkVeh(3.2, 2.6, 2.6, 0x7a8290, A.x - A.len / 2 + 356, A.z + 175, 0.15); // cargo
    mkVeh(3.2, 2.6, 2.6, 0x9a5a3a, A.x - A.len / 2 + 360, A.z + 148, -0.2); // cargo

    scene.add(g);
  }

  /* high-altitude airliner dragging a contrail across the sky */
  buildAirliner() {
    const g = new THREE.Group();
    const skin = new THREE.MeshStandardMaterial({ color: 0xe6e9ee, roughness: 0.5, metalness: 0.35 });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(1.7, 26, 4, 8), skin);
    body.rotation.z = Math.PI / 2; // capsule along X (direction of travel)
    g.add(body);
    const wing = new THREE.Mesh(new THREE.BoxGeometry(7, 0.6, 36), skin);
    wing.position.set(1, -0.6, 0);
    g.add(wing);
    const htail = new THREE.Mesh(new THREE.BoxGeometry(4.5, 0.5, 13), skin);
    htail.position.set(-13.5, 0.8, 0);
    g.add(htail);
    const fin = new THREE.Mesh(new THREE.BoxGeometry(5, 6.5, 0.5), skin);
    fin.position.set(-13.5, 3.8, 0);
    g.add(fin);
    // persistent contrail (two trails merging)
    const ctMat = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.38, fog: false, depthWrite: false,
    });
    for (const dz of [-1.4, 1.4]) {
      const ct = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 4.5, 950, 6, 1, true), ctMat);
      ct.rotation.z = Math.PI / 2;         // length along X
      ct.position.set(-490, 0.6, dz);
      g.add(ct);
    }
    g.position.set(-9500, 7600, -3200);
    this.airliner = g;
    this.scene.add(g);
  }

  /* ---------- instanced trees & rocks (deterministic per cell) ---------- */
  buildVegetation() {
    const scene = this.scene;
    const MAXC = this.GRID * this.GRID * 256; // one candidate per 128m cell

    const trunkGeo = new THREE.CylinderGeometry(0.32, 0.55, 5.5, 5);
    trunkGeo.translate(0, 2.75, 0);
    const canopyGeo = new THREE.ConeGeometry(3.0, 9, 6);
    canopyGeo.translate(0, 9.5, 0);
    const rockGeo = new THREE.DodecahedronGeometry(1.7, 0);

    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5b4632, roughness: 1 });
    const canopyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true });
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x6d6961, roughness: 0.95, flatShading: true });

    const mk = (geo, mat) => {
      const im = new THREE.InstancedMesh(geo, mat, MAXC);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.castShadow = true;
      im.frustumCulled = false;
      im.count = 0;
      scene.add(im);
      return im;
    };
    this.veg = { trunk: mk(trunkGeo, trunkMat), canopy: mk(canopyGeo, canopyMat), rock: mk(rockGeo, rockMat) };
    this.vegMax = MAXC;
    this._vegDummy = new THREE.Object3D();
    this._vegColor = new THREE.Color();
  }

  rebuildVegetation(sx, sz) {
    const { trunk, canopy, rock } = this.veg;
    const dummy = this._vegDummy, col = this._vegColor;
    const cell = 128;
    const perChunk = this.CHUNK / cell; // 16
    const baseCx = Math.floor(sx / cell), baseCz = Math.floor(sz / cell);
    let ti = 0, ri = 0;
    for (let ci = 0; ci < this.GRID; ci++) {
      for (let cj = 0; cj < this.GRID; cj++) {
        const icx0 = baseCx + (ci - this.half) * perChunk;
        const icz0 = baseCz + (cj - this.half) * perChunk;
        for (let gx = 0; gx < perChunk; gx++) {
          for (let gz = 0; gz < perChunk; gz++) {
            const icx = icx0 + gx, icz = icz0 + gz;
            // trees
            const r1 = hash(icx * 3 + 7, icz * 5 + 11);
            if (r1 < 0.17 && ti < this.vegMax) {
              const jx = hash(icx + 31, icz + 17), jz = hash(icx + 13, icz + 47);
              const x = (icx + 0.15 + jx * 0.7) * cell;
              const z = (icz + 0.15 + jz * 0.7) * cell;
              const h = terrainHeight(x, z);
              if (h > 16 && h < 520 && !nearAirbase(x, z, 300)) {
                const hx = terrainHeight(x + 10, z), hz = terrainHeight(x, z + 10);
                const dx = (hx - h) / 10, dz = (hz - h) / 10;
                const ny = 1 / Math.sqrt(1 + dx * dx + dz * dz);
                if (ny > 0.85) {
                  const s = 0.65 + hash(icx + 91, icz + 23) * 0.85;
                  dummy.position.set(x, h - 0.4, z);
                  dummy.rotation.set(0, jx * 6.283, 0);
                  dummy.scale.set(s, s * (0.8 + jz * 0.5), s);
                  dummy.updateMatrix();
                  trunk.setMatrixAt(ti, dummy.matrix);
                  canopy.setMatrixAt(ti, dummy.matrix);
                  col.setHSL(0.30 + jz * 0.08, 0.42 + jx * 0.2, 0.20 + jz * 0.14);
                  canopy.setColorAt(ti, col);
                  ti++;
                }
              }
            }
            // rocks (favor higher, rockier ground)
            const r2 = hash(icx * 7 + 3, icz * 11 + 29);
            if (r2 < 0.055 && ri < this.vegMax) {
              const jx = hash(icx + 57, icz + 91), jz = hash(icx + 5, icz + 71);
              const x = (icx + 0.1 + jx * 0.8) * cell;
              const z = (icz + 0.1 + jz * 0.8) * cell;
              const h = terrainHeight(x, z);
              if (h > 8 && !nearAirbase(x, z, 300)) {
                const s = 0.5 + hash(icx + 17, icz + 61) * 2.2;
                dummy.position.set(x, h - s * 0.35, z);
                dummy.rotation.set(jz * 3, jx * 6.283, jx * 2);
                dummy.scale.set(s, s * (0.55 + jz * 0.5), s);
                dummy.updateMatrix();
                rock.setMatrixAt(ri++, dummy.matrix);
              }
            }
          }
        }
      }
    }
    trunk.count = ti; canopy.count = ti; rock.count = ri;
    trunk.instanceMatrix.needsUpdate = true;
    canopy.instanceMatrix.needsUpdate = true;
    rock.instanceMatrix.needsUpdate = true;
    if (canopy.instanceColor) canopy.instanceColor.needsUpdate = true;
    trunk.computeBoundingSphere(); canopy.computeBoundingSphere(); rock.computeBoundingSphere();
  }

  rebuildChunk(ch, ox, oz) {
    const geo = ch.mesh.geometry;
    const pos = geo.attributes.position;
    const SEGp = this.SEG + 1;
    // NOTE: PlaneGeometry spans [-CHUNK/2, +CHUNK/2] locally — sample heights at
    // the vertex's REAL world position so physics, visuals, trees and the
    // airbase all agree (previously off by half a chunk = 1024 m!).
    const off = this.SEG / 2;
    for (let lz = 0; lz < SEGp; lz++) {
      for (let lx = 0; lx < SEGp; lx++) {
        const idx = lz * SEGp + lx;
        const wx = ox + (lx - off) * this.CELL, wz = oz + (lz - off) * this.CELL;
        pos.setY(idx, terrainHeight(wx, wz));
      }
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    const nrm = geo.attributes.normal;
    if (!geo.attributes.color) {
      geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3));
    }
    const colors = geo.attributes.color.array;
    const out = [0, 0, 0];
    for (let k = 0; k < pos.count; k++) {
      const wx = ox + ((k % SEGp) - off) * this.CELL, wz = oz + (Math.floor(k / SEGp) - off) * this.CELL;
      terrainColor(pos.getY(k), nrm.getY(k), wx, wz, out);
      colors[k * 3] = out[0]; colors[k * 3 + 1] = out[1]; colors[k * 3 + 2] = out[2];
    }
    geo.attributes.color.needsUpdate = true;
    geo.computeBoundingSphere();
    ch.built = true;
  }

  /* fast path: grid slid by exactly one chunk — relabel neighbour geometry
     (zero recompute) and only rebuild the single newly-exposed edge */
  _shiftX(step, sx) {
    const G = this.GRID, C = this.CHUNK, half = this.half;
    if (step > 0) {
      for (let j = 0; j < G; j++) {
        const freed = this.chunks[j].mesh.geometry; // old west column → recycled
        for (let i = 0; i < G - 1; i++) {
          const dst = this.chunks[i * G + j], src = this.chunks[(i + 1) * G + j];
          dst.mesh.geometry = src.mesh.geometry;
          dst.mesh.position.x = sx + (i - half) * C;
        }
        const edge = this.chunks[(G - 1) * G + j];
        edge.mesh.geometry = freed;
        edge.mesh.position.x = sx + (G - 1 - half) * C;
        this.rebuildChunk(edge, edge.mesh.position.x, edge.mesh.position.z);
      }
    } else {
      for (let j = 0; j < G; j++) {
        const freed = this.chunks[(G - 1) * G + j].mesh.geometry; // old east column
        for (let i = G - 1; i >= 1; i--) {
          const dst = this.chunks[i * G + j], src = this.chunks[(i - 1) * G + j];
          dst.mesh.geometry = src.mesh.geometry;
          dst.mesh.position.x = sx + (i - half) * C;
        }
        const edge = this.chunks[j];
        edge.mesh.geometry = freed;
        edge.mesh.position.x = sx + (0 - half) * C;
        this.rebuildChunk(edge, edge.mesh.position.x, edge.mesh.position.z);
      }
    }
  }

  _shiftZ(step, sz) {
    const G = this.GRID, C = this.CHUNK, half = this.half;
    if (step > 0) {
      for (let i = 0; i < G; i++) {
        const freed = this.chunks[i * G].mesh.geometry; // old north row
        for (let j = 0; j < G - 1; j++) {
          const dst = this.chunks[i * G + j], src = this.chunks[i * G + (j + 1)];
          dst.mesh.geometry = src.mesh.geometry;
          dst.mesh.position.z = sz + (j - half) * C;
        }
        const edge = this.chunks[i * G + (G - 1)];
        edge.mesh.geometry = freed;
        edge.mesh.position.z = sz + (G - 1 - half) * C;
        this.rebuildChunk(edge, edge.mesh.position.x, edge.mesh.position.z);
      }
    } else {
      for (let i = 0; i < G; i++) {
        const freed = this.chunks[i * G + (G - 1)].mesh.geometry; // old south row
        for (let j = G - 1; j >= 1; j--) {
          const dst = this.chunks[i * G + j], src = this.chunks[i * G + (j - 1)];
          dst.mesh.geometry = src.mesh.geometry;
          dst.mesh.position.z = sz + (j - half) * C;
        }
        const edge = this.chunks[i * G];
        edge.mesh.geometry = freed;
        edge.mesh.position.z = sz + (0 - half) * C;
        this.rebuildChunk(edge, edge.mesh.position.x, edge.mesh.position.z);
      }
    }
  }

  recenter(fx, fz) {
    const sx = Math.round(fx / this.CHUNK) * this.CHUNK;
    const sz = Math.round(fz / this.CHUNK) * this.CHUNK;
    if (sx === this.snapX && sz === this.snapZ) return;
    const prevX = this.snapX, prevZ = this.snapZ;
    const hasPrev = isFinite(prevX) && isFinite(prevZ);
    const dx = hasPrev ? (sx - prevX) / this.CHUNK : 99;
    const dz = hasPrev ? (sz - prevZ) / this.CHUNK : 99;
    const fast = hasPrev && Math.abs(dx) <= 1 && Math.abs(dz) <= 1 && (dx !== 0 || dz !== 0);
    this.snapX = sx; this.snapZ = sz;

    if (fast) {
      // slid one chunk: relabel geometry, rebuild only the exposed edge
      if (dx === 1 || dx === -1) this._shiftX(dx, sx);
      if (dz === 1 || dz === -1) this._shiftZ(dz, sz);
    } else {
      for (const ch of this.chunks) {
        const ox = sx + (ch.i - this.half) * this.CHUNK;
        const oz = sz + (ch.j - this.half) * this.CHUNK;
        if (!ch.built || ch.mesh.position.x !== ox || ch.mesh.position.z !== oz) {
          ch.mesh.position.set(ox, 0, oz);
          this.rebuildChunk(ch, ox, oz);
        }
      }
    }
    this.rebuildVegetation(sx, sz);
  }

  update(dt, focus) {
    this.time += dt;
    this.recenter(focus.x, focus.z);

    /* windsock: points downwind, droops when the air is calm */
    if (this.windsock) {
      const A = AIRBASE;
      const w = this.windAt(this.windsock.position.x, A.elev + 7, this.windsock.position.z);
      const spd = Math.hypot(w.x, w.z);
      this.windsock.rotation.y = Math.atan2(w.x, w.z);
      const droop = Math.max(0, Math.min(0.85, 1.15 - spd * 0.11));
      this.windsockPivot.rotation.x += (droop - this.windsockPivot.rotation.x) * Math.min(1, dt * 3);
    }

    /* airliner cruising at altitude */
    if (this.airliner) {
      this.airliner.position.x += 115 * dt;
      if (this.airliner.position.x > 11000) this.airliner.position.x = -11000;
    }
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
    const Rc = this.Rc;
    for (const c of this.cirrus) {
      const u = c.userData;
      let x = u.bx - focus.x, z = u.bz - focus.z;
      if (x > Rc) u.bx -= 2 * Rc; else if (x < -Rc) u.bx += 2 * Rc;
      if (z > Rc) u.bz -= 2 * Rc; else if (z < -Rc) u.bz += 2 * Rc;
      c.position.x = u.bx; c.position.z = u.bz;
    }
  }
}
