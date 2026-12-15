// FALCON STRIKE — jet model builder + player controller
import * as THREE from 'three';
import { ctx } from './context.js';
import { fx } from './fx.js';

const Z_AXIS = new THREE.Vector3(0, 0, 1);
const UP_AXIS = new THREE.Vector3(0, 1, 0);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler();
const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();

const matCache = new Map();
function cachedMat(key, opts) {
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshStandardMaterial(opts));
  return matCache.get(key);
}

function extrudeFlat(shape, depth) {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  g.rotateX(Math.PI / 2);      // shape +Y → +Z (forward); extrude +Z → -Y
  g.translate(0, depth / 2, 0); // center thickness on y=0
  return g;
}

/* Full planform wing (both sides), shape x = spanwise, y = forward(+Z after rot) */
function makeWingGeo(scale = 1) {
  const s = new THREE.Shape();
  const p = (x, y) => [x * scale, y * scale];
  const pts = [
    p(-6.5, -0.6), p(-0.6, 3.0), p(0.6, 3.0), p(6.5, -0.6),
    p(6.6, -1.6), p(0.6, -2.6), p(-0.6, -2.6), p(-6.6, -1.6),
  ];
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  s.closePath();
  return extrudeFlat(s, 0.16);
}

/* Fin: shape x = forward → maps to +Z after rotateY(-90°), y = up, thin in X */
function makeFinGeo() {
  const s = new THREE.Shape();
  const pts = [[1.0, 0], [0.35, 2.3], [-0.95, 2.3], [-1.5, 0]];
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.1, bevelEnabled: false });
  g.rotateY(-Math.PI / 2); // +X→+Z, extrude +Z→-X
  g.translate(0.05, 0, 0);
  return g;
}

export const SCHEMES = {
  player: { id: 'player', body: 0x99a2ac, trim: 0x59626c, nose: 0x4a525b },
  enemy: { id: 'enemy', body: 0x6e5a4e, trim: 0xa83226, nose: 0xa83226 },
  ace: { id: 'ace', body: 0x3d4048, trim: 0xd4a017, nose: 0xd4a017 },
};

export function buildJet(scheme) {
  const g = new THREE.Group();
  const body = cachedMat('body_' + scheme.id, { color: scheme.body, metalness: 0.55, roughness: 0.48 });
  const trim = cachedMat('trim_' + scheme.id, { color: scheme.trim, metalness: 0.5, roughness: 0.5 });
  const dark = cachedMat('dark', { color: 0x22262b, metalness: 0.85, roughness: 0.38 });
  const glass = cachedMat('glass', { color: 0x0e2438, metalness: 0.9, roughness: 0.06, transparent: true, opacity: 0.72 });

  // fuselage
  const fus = new THREE.Mesh(new THREE.CapsuleGeometry(0.75, 9, 6, 14), body);
  fus.rotation.x = Math.PI / 2;
  fus.scale.set(1, 1, 0.85);
  g.add(fus);

  // nose cone
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.75, 3.2, 14), cachedMat('nose_' + scheme.id, { color: scheme.nose, metalness: 0.6, roughness: 0.4 }));
  nose.rotation.x = Math.PI / 2;
  nose.position.z = 6.75;
  g.add(nose);

  // canopy
  const can = new THREE.Mesh(new THREE.SphereGeometry(0.72, 18, 12), glass);
  can.scale.set(0.95, 0.78, 2.4);
  can.position.set(0, 0.6, 2.7);
  can.castShadow = false;
  g.add(can);

  // wings
  const wing = new THREE.Mesh(makeWingGeo(1), body);
  wing.position.set(0, -0.22, 0.2);
  g.add(wing);

  // horizontal stabilizers
  const stab = new THREE.Mesh(makeWingGeo(0.44), body);
  stab.position.set(0, -0.1, -4.5);
  g.add(stab);

  // twin canted fins
  const finGeo = makeFinGeo();
  for (const side of [-1, 1]) {
    const fin = new THREE.Mesh(finGeo, trim);
    fin.position.set(1.05 * side, 0.72, -3.7);
    fin.rotation.z = -0.16 * side;
    fin.rotation.y = 0.04 * side;
    g.add(fin);
  }

  // engine nozzles
  for (const side of [-1, 1]) {
    const noz = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.48, 1.4, 12), dark);
    noz.rotation.x = Math.PI / 2;
    noz.position.set(0.55 * side, -0.05, -5.0);
    g.add(noz);
    const glow = new THREE.Mesh(new THREE.CircleGeometry(0.36, 16),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.9, 0.25), transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    glow.rotation.y = Math.PI;
    glow.position.set(0.55 * side, -0.05, -5.72);
    glow.name = 'glow';
    g.add(glow);
  }

  // afterburner flames (unique materials per jet so flicker is independent)
  const flames = [];
  for (const side of [-1, 1]) {
    const mk = (r, len, col, op) => {
      const geo = new THREE.ConeGeometry(r, len, 12, 1, true);
      geo.rotateX(-Math.PI / 2); // tip → -Z
      geo.translate(0, 0, -len / 2); // base at z=0
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        color: col, transparent: true, opacity: op, blending: THREE.AdditiveBlending,
        depthWrite: false, side: THREE.DoubleSide, fog: false,
      }));
      m.position.set(0.55 * side, -0.05, -5.7);
      m.name = 'flame';
      g.add(m);
      return m;
    };
    flames.push(mk(0.36, 3.6, 0xff9040, 0.55));
    flames.push(mk(0.18, 2.6, 0x90c8ff, 0.75));
  }

  // wingtip nav lights
  const mkNav = (x, col) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6),
      new THREE.MeshBasicMaterial({ color: col, fog: false }));
    m.position.set(x, -0.18, -1.0);
    g.add(m);
  };
  mkNav(-6.5, 0xff3030); mkNav(6.5, 0x30ff48);

  // underwing missiles + pylons
  for (const side of [-1, 1]) {
    const pyl = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.2, 1.7), dark);
    pyl.position.set(3.5 * side, -0.42, 0.4);
    g.add(pyl);
    const msl = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 1.9, 8), cachedMat('mslbody', { color: 0xd8d8d0, metalness: 0.4, roughness: 0.5 }));
    msl.rotation.x = Math.PI / 2;
    msl.position.set(3.5 * side, -0.62, 0.4);
    g.add(msl);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.35, 8), trim);
    tip.rotation.x = Math.PI / 2;
    tip.position.set(3.5 * side, -0.62, 1.5);
    g.add(tip);
  }

  g.traverse(o => { if (o.isMesh && o.name !== 'glow') o.castShadow = true; });
  g.userData.flames = flames;
  return g;
}

/* ================= Player ================= */
export class Player {
  constructor(scene) {
    this.group = buildJet(SCHEMES.player);
    scene.add(this.group);
    this.pos = this.group.position;
    this.quat = this.group.quaternion;
    this.fwd = new THREE.Vector3(0, 0, 1);
    this.right = new THREE.Vector3();
    this.up = new THREE.Vector3();
    this.flames = this.group.userData.flames;
    this.flameMats = this.flames.map(f => f.material);
    this.reset();
  }

  reset() {
    this.pos.set(0, 1300, 4200);
    // never spawn inside a mountain
    if (ctx.world) this.pos.y = Math.max(1300, ctx.world.height(0, 4200) + 600);
    this.quat.setFromAxisAngle(UP_AXIS, Math.PI); // face north (-Z)
    this.speed = 260;
    this.hull = 100;
    this.maxHull = 100;
    this.ammo = 500;
    this.missiles = 6;
    this.flares = 12;
    this.gLoad = 1;
    this.dead = false;
    this.deathReason = '';
    this.group.visible = true;
    this._basis();
  }

  _basis() {
    this.fwd.set(0, 0, 1).applyQuaternion(this.quat);
    this.right.set(1, 0, 0).applyQuaternion(this.quat);
    this.up.set(0, 1, 0).applyQuaternion(this.quat);
  }

  update(dt, inp, world) {
    if (this.dead) return;
    this._basis();
    const speed = this.speed;
    const alt = this.pos.y;
    const density = Math.exp(-Math.max(alt, 0) / 9500);

    let auth = clamp(speed / 130, 0.15, 1.15) * (0.45 + 0.55 * density);
    const stallSpd = 68 / Math.sqrt(Math.max(density, 0.3));
    const stalled = speed < stallSpd;
    if (stalled) auth *= Math.max(0.12, speed / stallSpd);

    let p = inp.pitch, r = inp.roll, y = inp.yaw;
    if (stalled) p = -0.7 + p * 0.3; // force nose down to recover

    const gLim = 17;
    let pRate = Math.min(1.65 * auth, gLim * 9.81 / Math.max(speed, 70));
    const rRate = Math.min(3.1 * auth, 4.2);
    const yRate = 0.62 * auth;

    tmpE.set(-p * pRate * dt, y * yRate * dt, -r * rRate * dt, 'XYZ');
    tmpQ.setFromEuler(tmpE);
    this.quat.multiply(tmpQ).normalize();
    this._basis();

    // thrust & drag (energy model)
    const ab = inp.ab;
    let target;
    if (inp.brake) target = 120;
    else if (ab) target = 640 * (1 + alt * 0.00004);
    else target = 300 * (1 + alt * 0.00005);
    this.speed += (target - this.speed) * (1 - Math.exp(-dt * (ab ? 0.55 : 0.75)));
    this.speed -= 9.81 * this.fwd.y * dt;           // gravity along nose
    this.speed = clamp(this.speed, 45, 700);

    this.pos.addScaledVector(this.fwd, this.speed * dt);

    // ground / water collision (water surface is a hard floor at y=0)
    const gh = world.height(this.pos.x, this.pos.z);
    const floor = Math.max(gh, 0);
    if (this.pos.y < floor + 5) {
      this.die(gh < -1 ? 'পানিতে দুর্ঘটনা — WATER CRASH' : 'ভূমিতে আঘাত — TERRAIN CRASH');
      return;
    }

    // combat zone boundary (soft push-back)
    const rr = Math.hypot(this.pos.x, this.pos.z);
    ctx.zoneWarn = rr > 4900;
    if (rr > 5200) {
      const push = Math.min((rr - 5200) * 0.09, 45);
      this.pos.x -= (this.pos.x / rr) * push * dt;
      this.pos.z -= (this.pos.z / rr) * push * dt;
      if (rr > 6400) { const k = 6400 / rr; this.pos.x *= k; this.pos.z *= k; }
    }

    // G load (cosmetic) — pitch/yaw turn produces G, pure roll does not
    const turn = Math.abs(p) * pRate + Math.abs(y) * yRate * 0.5;
    this.gLoad += ((turn * speed / 9.81) - this.gLoad) * Math.min(1, dt * 6);

    // flames
    const fl = 0.32 + (ab ? 0.8 : 0.14) + speed / 1600;
    const flick = 0.85 + Math.random() * 0.3;
    for (let i = 0; i < this.flames.length; i++) {
      this.flames[i].scale.z = fl * flick * (i % 2 ? 0.75 : 1);
      this.flameMats[i].opacity = (i % 2 ? 0.7 : 0.5) + (ab ? 0.25 : 0) * flick;
    }
  }

  damage(n) {
    if (this.dead) return;
    this.hull -= n;
    ctx.shake = Math.min(2.4, ctx.shake + 0.45);
    const el = document.getElementById('damage-vignette');
    if (el) { el.style.opacity = '0.9'; clearTimeout(this._vt); this._vt = setTimeout(() => el.style.opacity = '0', 150); }
    if (ctx.audio) ctx.audio.hit();
    if (this.hull <= 0) this.die('সম্পূর্ণ ধ্বংস — SHOT DOWN');
  }

  die(reason) {
    if (this.dead) return;
    this.dead = true;
    this.deathReason = reason;
    this.group.visible = false;
    fx.explosion(this.pos.x, this.pos.y, this.pos.z, 1.9);
    if (ctx.audio) ctx.audio.explosion(0);
    ctx.shake = 2.2;
  }

  /* ---- camera ---- */
  updateCamera(dt, camera, mode, input) {
    if (mode === 'cockpit' && !this.dead) {
      camera.position.copy(this.pos).addScaledVector(this.up, 0.85).addScaledVector(this.fwd, 1.9);
      tmpQ.copy(this.quat);
      // mouse look around cockpit
      const nx = input ? input.lookX : 0, ny = input ? input.lookY : 0;
      tmpE.set(-ny * 0.42, -nx * 0.55, 0, 'XYZ');
      tmpV2.setFromEuler(tmpE);
      tmpQ.multiply(tmpV2);
      camera.quaternion.copy(tmpQ);
      this._setFov(camera, 70 + (input && input.ab ? 4 : 0));
    } else if (!this.dead) {
      // chase camera
      tmpV.set(0, 3.4, -13.5).applyQuaternion(this.quat).add(this.pos);
      const k = 1 - Math.exp(-dt * 7);
      camera.position.lerp(tmpV, k);
      // never clip below terrain or water
      const gh = ctx.world.height(camera.position.x, camera.position.z);
      const camFloor = Math.max(gh, 0) + 4;
      if (camera.position.y < camFloor) camera.position.y = camFloor;
      // blended up-vector for dynamic roll feel
      tmpV2.copy(UP_AXIS).lerp(this.up, 0.55).normalize();
      camera.up.copy(tmpV2);
      tmpV.copy(this.pos).addScaledVector(this.fwd, 26).addScaledVector(UP_AXIS, 2);
      camera.lookAt(tmpV);
      const spd01 = clamp((this.speed - 150) / 480, 0, 1);
      this._setFov(camera, 60 + spd01 * 13 + (input && input.ab ? 5 : 0));
    } else {
      // orbit the wreck site
      const t = ctx.time * 0.35;
      tmpV.set(Math.sin(t) * 34, 14, Math.cos(t) * 34).add(tmpV2.copy(this.pos));
      camera.position.lerp(tmpV, 1 - Math.exp(-dt * 2));
      camera.up.set(0, 1, 0);
      camera.lookAt(this.pos);
      this._setFov(camera, 62);
    }
    // shake
    if (ctx.shake > 0.001) {
      const s = ctx.shake;
      camera.position.x += (Math.random() - 0.5) * s * 0.7;
      camera.position.y += (Math.random() - 0.5) * s * 0.7;
      camera.position.z += (Math.random() - 0.5) * s * 0.7;
      ctx.shake = Math.max(0, ctx.shake - dt * 2.4);
    }
  }

  _setFov(camera, fov) {
    if (Math.abs(camera.fov - fov) > 0.02) {
      camera.fov += (fov - camera.fov) * 0.1;
      camera.updateProjectionMatrix();
    }
  }
}
