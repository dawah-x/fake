// FALCON STRIKE — jet model builder + player controller (FlightModel-driven)
import * as THREE from 'three';
import { ctx } from './context.js';
import { fx } from './fx.js';
import { FlightModel } from './flight.js';

const UP_AXIS = new THREE.Vector3(0, 1, 0);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const tmpQ = new THREE.Quaternion();
const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();

const matCache = new Map();
function cachedMat(key, opts) {
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshStandardMaterial(opts));
  return matCache.get(key);
}

/* merge simple geometries (non-indexed concat) */
function mergeSimple(geoms) {
  const parts = geoms.map(g => g.index ? g.toNonIndexed() : g);
  let n = 0;
  for (const g of parts) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  let o = 0;
  for (const g of parts) {
    const c = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2);
    o += c;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}

function extrudeFlat(shape, depth) {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  g.rotateX(Math.PI / 2);
  g.translate(0, depth / 2, 0);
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

/* Fin: shape x = forward → +Z after rotateY(-90°), y = up, thin in X */
function makeFinGeo() {
  const s = new THREE.Shape();
  const pts = [[1.0, 0], [0.35, 2.3], [-0.95, 2.3], [-1.5, 0]];
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.1, bevelEnabled: false });
  g.rotateY(-Math.PI / 2);
  g.translate(0.05, 0, 0);
  return g;
}

/* nozzle petal ring (one merged mesh per nozzle) */
function makePetalGeo() {
  const geoms = [];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const b = new THREE.BoxGeometry(0.13, 0.34, 0.6);
    b.rotateZ(a);
    b.translate(Math.cos(a) * 0.47, Math.sin(a) * 0.47, 0);
    geoms.push(b);
  }
  return mergeSimple(geoms);
}

/* afterburner flame texture with shock diamonds */
function flameTexture() {
  const c = document.createElement('canvas');
  c.width = 32; c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.25, 'rgba(255,190,90,0.85)');
  grad.addColorStop(0.7, 'rgba(255,110,40,0.45)');
  grad.addColorStop(1, 'rgba(180,60,20,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 32, 128);
  // shock diamond bands
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 6; i++) {
    const y = 8 + i * 18;
    const bg = g.createLinearGradient(0, y - 4, 0, y + 4);
    bg.addColorStop(0, 'rgba(255,255,255,0)');
    bg.addColorStop(0.5, 'rgba(255,255,255,0.85)');
    bg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = bg;
    g.fillRect(0, y - 4, 32, 8);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* fuselage squadron code decal */
function decalTexture(code) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 96;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 256, 96);
  g.strokeStyle = 'rgba(230,240,255,0.9)';
  g.lineWidth = 3;
  g.strokeRect(6, 6, 244, 84);
  g.fillStyle = 'rgba(230,240,255,0.95)';
  g.font = 'bold 44px "Segoe UI", Arial, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(code, 128, 52);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

let flameTex = null;
const decalCache = new Map();
function getDecal(code) {
  if (!decalCache.has(code)) decalCache.set(code, decalTexture(code));
  return decalCache.get(code);
}

export const SCHEMES = {
  player: { id: 'player', body: 0x99a2ac, trim: 0x59626c, nose: 0x4a525b, code: 'VN-101' },
  enemy: { id: 'enemy', body: 0x6e5a4e, trim: 0xa83226, nose: 0xa83226, code: 'BG-207' },
  ace: { id: 'ace', body: 0x3d4048, trim: 0xd4a017, nose: 0xd4a017, code: 'SR-001' },
};

export function buildJet(scheme) {
  const g = new THREE.Group();
  const body = cachedMat('body_' + scheme.id, { color: scheme.body, metalness: 0.55, roughness: 0.48 });
  const trim = cachedMat('trim_' + scheme.id, { color: scheme.trim, metalness: 0.5, roughness: 0.5 });
  const dark = cachedMat('dark', { color: 0x22262b, metalness: 0.85, roughness: 0.38 });
  const glass = cachedMat('glass', { color: 0x0e2438, metalness: 0.9, roughness: 0.06, transparent: true, opacity: 0.72 });
  if (!flameTex) flameTex = flameTexture();

  // fuselage
  const fus = new THREE.Mesh(new THREE.CapsuleGeometry(0.75, 9, 6, 14), body);
  fus.rotation.x = Math.PI / 2;
  fus.scale.set(1, 1, 0.85);
  g.add(fus);

  // nose cone
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.75, 3.2, 14),
    cachedMat('nose_' + scheme.id, { color: scheme.nose, metalness: 0.6, roughness: 0.4 }));
  nose.rotation.x = Math.PI / 2;
  nose.position.z = 6.75;
  g.add(nose);

  // canopy
  const can = new THREE.Mesh(new THREE.SphereGeometry(0.72, 18, 12), glass);
  can.scale.set(0.95, 0.78, 2.4);
  can.position.set(0, 0.6, 2.7);
  can.castShadow = false;
  g.add(can);

  // air intake (chin)
  const intake = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.72, 2.6),
    cachedMat('intake_' + scheme.id, { color: scheme.body, metalness: 0.5, roughness: 0.55 }));
  intake.position.set(0, -0.72, 2.1);
  g.add(intake);
  const intakeLip = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.5, 0.25),
    cachedMat('intakehole', { color: 0x0a0c0e, metalness: 0.2, roughness: 0.9 }));
  intakeLip.position.set(0, -0.72, 3.36);
  g.add(intakeLip);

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

  // squadron code decals on tail fuselage (both sides)
  const decalMat = new THREE.MeshBasicMaterial({
    map: getDecal(scheme.code), transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, side: THREE.DoubleSide, fog: false,
  });
  for (const side of [-1, 1]) {
    const d = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 0.64), decalMat);
    d.position.set(0.74 * side, 0.25, -3.1);
    d.rotation.y = side * Math.PI / 2;
    g.add(d);
  }

  // engine nozzles + petal rings (animated: AB opens the petals)
  const petalGeo = makePetalGeo();
  const petalMeshes = [];
  for (const side of [-1, 1]) {
    const noz = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.48, 1.4, 12), dark);
    noz.rotation.x = Math.PI / 2;
    noz.position.set(0.55 * side, -0.05, -5.0);
    g.add(noz);
    const petals = new THREE.Mesh(petalGeo, dark);
    petals.position.set(0.55 * side, -0.05, -5.45);
    g.add(petals);
    petalMeshes.push(petals);
    const glow = new THREE.Mesh(new THREE.CircleGeometry(0.36, 16),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.9, 0.25), transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    glow.rotation.y = Math.PI;
    glow.position.set(0.55 * side, -0.05, -5.72);
    glow.name = 'glow';
    g.add(glow);
  }

  // afterburner flames (shock-diamond texture, unique materials per jet)
  const flames = [];
  for (const side of [-1, 1]) {
    const mk = (r, len, op) => {
      const geo = new THREE.ConeGeometry(r, len, 14, 1, true);
      geo.rotateX(-Math.PI / 2);
      geo.translate(0, 0, -len / 2);
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        map: flameTex, color: 0xffffff, transparent: true, opacity: op,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
      }));
      m.position.set(0.55 * side, -0.05, -5.7);
      m.name = 'flame';
      g.add(m);
      return m;
    };
    flames.push(mk(0.36, 3.8, 0.75));
    flames.push(mk(0.17, 2.7, 0.95));
  }

  // transonic vapor cone (hidden until M≈1)
  const vapor = new THREE.Mesh(
    (() => { const geo = new THREE.ConeGeometry(2.1, 8.5, 24, 1, true); geo.rotateX(Math.PI / 2); return geo; })(),
    new THREE.MeshBasicMaterial({
      color: 0xdff2ff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
      depthWrite: false, side: THREE.DoubleSide, fog: false,
    }));
  vapor.position.z = 1.2;
  vapor.name = 'vapor';
  vapor.visible = false;
  g.add(vapor);

  // wingtip nav lights
  const mkNav = (x, col) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6),
      new THREE.MeshBasicMaterial({ color: col, fog: false }));
    m.position.set(x, -0.18, -1.0);
    g.add(m);
  };
  mkNav(-6.5, 0xff3030); mkNav(6.5, 0x30ff48);

  // wingtip missile rails (empty launchers look purposeful)
  const railGeo = new THREE.BoxGeometry(0.34, 0.14, 2.2);
  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(railGeo, dark);
    rail.position.set(6.45 * side, -0.3, -0.7);
    g.add(rail);
  }

  // underwing missiles + pylons
  for (const side of [-1, 1]) {
    const pyl = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.2, 1.7), dark);
    pyl.position.set(3.5 * side, -0.42, 0.4);
    g.add(pyl);
    const msl = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 1.9, 8),
      cachedMat('mslbody', { color: 0xd8d8d0, metalness: 0.4, roughness: 0.5 }));
    msl.rotation.x = Math.PI / 2;
    msl.position.set(3.5 * side, -0.62, 0.4);
    g.add(msl);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.35, 8), trim);
    tip.rotation.x = Math.PI / 2;
    tip.position.set(3.5 * side, -0.62, 1.5);
    g.add(tip);
  }

  /* ---- landing gear (visual; animated by Player.update) ---- */
  const gear = new THREE.Group();
  const strutM = new THREE.MeshStandardMaterial({ color: 0x3a3d44, roughness: 0.5, metalness: 0.6 });
  const tireM = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.95, metalness: 0 });
  function gearLeg(x, y, z, strutH, wheelR) {
    const leg = new THREE.Group();
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, strutH, 6), strutM);
    strut.position.y = -strutH / 2;
    leg.add(strut);
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(wheelR, wheelR, wheelR * 0.55, 10), tireM);
    wheel.rotation.z = Math.PI / 2;
    wheel.position.y = -strutH;
    leg.add(wheel);
    leg.position.set(x, y, z);
    gear.add(leg);
  }
  gearLeg(0, -1.2, 3.6, 1.0, 0.3);       // nose gear
  gearLeg(-2.3, -1.0, -0.4, 1.15, 0.4);  // left main
  gearLeg(2.3, -1.0, -0.4, 1.15, 0.4);   // right main
  gear.position.y = 1.5;                  // retracted: tucked into the airframe
  gear.visible = false;
  g.add(gear);
  g.userData.gear = gear;
  g.userData.petals = petalMeshes;

  /* ---- speedbrake: dorsal panel behind the cockpit ---- */
  const sbrake = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.1, 2.4),
    new THREE.MeshStandardMaterial({ color: 0x50565e, metalness: 0.6, roughness: 0.45 }));
  sbrake.position.set(0, 0.92, -1.6);
  g.add(sbrake);
  g.userData.sbrake = sbrake;

  /* ---- anti-collision strobe (top of the tail) ---- */
  const strobe = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.06, fog: false }));
  strobe.position.set(0, 2.7, -4.1);
  g.add(strobe);
  g.userData.strobe = strobe;

  /* ---- landing light: soft beam while the gear is down ---- */
  const ldlight = new THREE.Group();
  const beamGeo = new THREE.ConeGeometry(7, 70, 12, 1, true);
  beamGeo.rotateX(Math.PI / 2);           // apex → +Z (forward)
  beamGeo.translate(0, 0, 35);
  const beam = new THREE.Mesh(beamGeo,
    new THREE.MeshBasicMaterial({
      color: 0xfff3c4, transparent: true, opacity: 0.07,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
    }));
  beam.position.set(0, -1.0, 5.5);
  beam.rotation.x = 0.12;                 // tilt the beam slightly down
  ldlight.add(beam);
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 3, 2.4), fog: false }));
  lamp.position.set(0, -1.0, 5.7);
  ldlight.add(lamp);
  ldlight.visible = false;
  g.add(ldlight);
  g.userData.ldlight = ldlight;
  ldlight.traverse(o => { o.castShadow = false; }); // additive beam must not cast shadows

  g.traverse(o => { if (o.isMesh && o.name !== 'glow' && o.name !== 'vapor') o.castShadow = true; });
  g.userData.flames = flames;
  g.userData.vapor = vapor;
  return g;
}

/* ================= Player ================= */
export class Player {
  constructor(scene) {
    this.group = buildJet(SCHEMES.player);
    scene.add(this.group);
    this.fm = new FlightModel();
    this.pos = this.fm.pos;     // live refs into the flight model
    this.quat = this.fm.quat;
    this.fwd = this.fm.fwd;
    this.right = this.fm.right;
    this.up = this.fm.up;
    this.flames = this.group.userData.flames;
    this.flameMats = this.flames.map(f => f.material);
    this.vapor = this.group.userData.vapor;
    this.contrailT = 0;
    this.smokeT = 0;

    // landing gear (G): down for runway ops — visual + drag + touchdown policy
    this.gearDown = false;
    this.gearVis = 0;
    this.sprayT = 0;
    this.reset();
  }

  // refresh body basis vectors (HUD calls this before drawing)
  _basis() { this.fm.basis(); }

  // telemetry delegations (read by HUD / weapons / AI)
  get speed() { return this.fm.speed; }
  get mach() { return this.fm.mach; }
  get gLoad() { return this.fm.gLoad; }
  get aoa() { return this.fm.aoa; }
  get stalled() { return this.fm.stalled; }
  get throttle() { return this.fm.throttle; }
  get fuel() { return this.fm.fuel; }
  get fuelMax() { return this.fm.fuelMax; }

  reset() {
    const fm = this.fm;
    fm.pos.set(0, 1300, 4200);
    if (ctx.world) fm.pos.y = Math.max(1300, ctx.world.height(0, 4200) + 600);
    fm.quat.setFromAxisAngle(UP_AXIS, Math.PI); // face north (-Z)
    // velocity ALONG the nose — a mismatch here made the jet wander on spawn
    fm.vel.set(0, 0, 260).applyQuaternion(fm.quat);
    fm.rates.set(0, 0, 0);
    fm.throttle = 0.78;
    fm.speed = 260; fm.gLoad = 1; fm.aoa = 0; fm.stalled = false;
    fm.fuel = fm.fuelMax;
    fm.onGround = false;
    fm.basis();
    this.hull = 100;
    this.maxHull = 100;
    this.ammo = 500;
    this.missiles = 6;
    this.flares = 12;
    this.dead = false;
    this.deathReason = '';
    this.gearDown = false;
    this.gearVis = 0;
    this.sprayT = 0;
    this.group.visible = true;
    this.group.position.copy(fm.pos);
    this.group.quaternion.copy(fm.quat);
    this.contrailT = 0;
    this.smokeT = 0;
  }

  update(dt, inp, world) {
    if (this.dead) return;
    const fm = this.fm;

    // surface under the jet — ground effect + landing detection use it
    const ghRaw = world.height(fm.pos.x, fm.pos.z);
    const floor = Math.max(ghRaw, 0);
    const water = ghRaw < -0.5;

    const throttle = inp.brake ? 0.1 : (inp.ab ? 1 : 0.78);
    // engine damage saps thrust
    const thrustScale = this.hull > 45 ? 1 : 0.55 + 0.45 * (this.hull / 45);
    const wind = world.windAt ? world.windAt(fm.pos.x, fm.pos.y, fm.pos.z) : undefined;
    fm.step(dt, {
      pitch: inp.pitch, roll: inp.roll, yaw: inp.yaw,
      throttle, ab: inp.ab && !inp.brake, brake: inp.brake, gear: this.gearDown,
    }, { time: ctx.time, turbulence: true, thrustScale, groundH: floor, wind });

    // sync render object
    this.group.position.copy(fm.pos);
    this.group.quaternion.copy(fm.quat);

    /* ---- ground / water contact ---- */
    if (fm.onGround) {
      // rolling on the wheels — but the sea is never a runway
      if (water) { this.die('পানিতে দুর্ঘটনা — WATER CRASH'); return; }
    } else if (fm.pos.y < floor + 2.6) {
      const sink = Math.max(0, -fm.vel.y);
      const eligible = !water && this.gearDown && fm.speed < 85 && sink < 7;
      if (eligible) {
        // touchdown: wheels on the deck
        fm.onGround = true;
        fm.pos.y = floor;
        fm.vel.y = 0;
        for (let i = 0; i < 5; i++) {
          fx.smoke.spawn(
            fm.pos.x + (Math.random() - 0.5) * 5, floor + 0.4 + Math.random() * 0.8,
            fm.pos.z + (Math.random() - 0.5) * 5,
            (Math.random() - 0.5) * 7, 1 + Math.random() * 2, (Math.random() - 0.5) * 7,
            1.0 + Math.random() * 0.8, 1.3, 5, 0.55, 0.88, 0.89, 0.91);
        }
        ctx.shake = Math.min(2.4, ctx.shake + 0.35 + sink * 0.08);
        if (ctx.audio) ctx.audio.tireThump();
        if (sink < 4 && fm.speed < 72) {
          ctx.score += 200;
          if (ctx.feedMsg) ctx.feedMsg('সফল অবতরণ · LANDING +200');
        }
      } else if (water) {
        this.die('পানিতে দুর্ঘটনা — WATER CRASH');
        return;
      } else {
        this.die('ভূমিতে আঘাত — TERRAIN CRASH');
        return;
      }
    }

    // combat zone boundary (soft push-back: gentle from 4600, firm past 5200)
    const rr = Math.hypot(fm.pos.x, fm.pos.z);
    ctx.zoneWarn = rr > 4900;
    if (rr > 4600) {
      const push = Math.min((rr - 4600) * 0.15, 70);
      fm.pos.x -= (fm.pos.x / rr) * push * dt;
      fm.pos.z -= (fm.pos.z / rr) * push * dt;
      if (rr > 6400) { const k = 6400 / rr; fm.pos.x *= k; fm.pos.z *= k; }
    }

    /* ---- landing gear animation (extension cycle ~0.75 s) ---- */
    const gT = this.gearDown ? 1 : 0;
    this.gearVis += clamp(gT - this.gearVis, -dt * 2.0, dt * 2.0);
    const gearObj = this.group.userData.gear;
    if (gearObj) {
      gearObj.visible = this.gearVis > 0.03;
      gearObj.position.y = (1 - this.gearVis) * 1.5;
    }

    /* ---- speedbrake: dorsal panel pops up on airbrake ---- */
    const sb = this.group.userData.sbrake;
    if (sb) sb.rotation.x += ((inp.brake ? -0.95 : 0) - sb.rotation.x) * Math.min(1, dt * 7);

    /* ---- nozzle petals: contract at idle/mil, blossom wide in AB ---- */
    const petals = this.group.userData.petals;
    if (petals) {
      const ns = 0.88 + (fm.ab ? 0.3 : fm.throttle * 0.1);
      for (const p of petals) p.scale.set(ns, ns, 1);
    }

    /* ---- anti-collision strobe on the tail (~1 flash/s) ---- */
    const strobe = this.group.userData.strobe;
    if (strobe) {
      this._strobeT = (this._strobeT || 0) - dt;
      if (this._strobeT <= 0) this._strobeT = 1.15;
      strobe.material.opacity = this._strobeT > 1.04 ? 1 : 0.06;
    }

    /* ---- landing-light beam while the gear is down ---- */
    const ldl = this.group.userData.ldlight;
    if (ldl) ldl.visible = this.gearVis > 0.5 && !this.dead;

    /* ---- airframe shake: pre-stall shaker, transonic buffet, high-q flutter ---- */
    if (fm.stalled) ctx.shake = Math.min(2.4, ctx.shake + dt * 1.4);
    else if (Math.abs(fm.mach - 1) < 0.08) ctx.shake = Math.min(2.4, ctx.shake + dt * 0.7);
    else if (fm.qbar > 52000) ctx.shake = Math.min(2.4, ctx.shake + dt * 0.25);

    /* ---- sea-skim spray when blasting low over the water ---- */
    if (water && fm.pos.y < 75 && !fm.onGround) {
      this.sprayT -= dt;
      if (this.sprayT <= 0) {
        this.sprayT = 0.03;
        for (const s of [-1, 1]) {
          tmpV.set(2.4 * s, -1.5, -1.5).applyQuaternion(fm.quat).add(fm.pos);
          fx.smoke.spawn(tmpV.x, Math.max(tmpV.y, 0.3), tmpV.z,
            fm.vel.x * 0.35 + s * 3 + (Math.random() - 0.5) * 5,
            2 + Math.random() * 3,
            fm.vel.z * 0.35 + (Math.random() - 0.5) * 5,
            1.0 + Math.random() * 0.6, 1.5, 5, 0.5, 0.97, 0.985, 1.0);
        }
      }
    }

    /* ---- rollout details: tire smoke under hard braking, AB ground dust ---- */
    if (fm.onGround) {
      this._grndFxT = (this._grndFxT || 0) - dt;
      if (this._grndFxT <= 0) {
        if (inp.brake && fm.speed > 35) {
          this._grndFxT = 0.06;
          for (const s of [-1, 1]) {
            tmpV.set(1.9 * s, -1.6, -0.5).applyQuaternion(fm.quat).add(fm.pos);
            fx.smoke.spawn(tmpV.x, floor + 0.4, tmpV.z,
              (Math.random() - 0.5) * 3, 0.8, (Math.random() - 0.5) * 3,
              0.7 + Math.random() * 0.5, 1.1, 6, 0.5, 0.85, 0.86, 0.88);
          }
        } else if (fm.ab && fm.throttle > 0.9 && fm.speed < 95) {
          this._grndFxT = 0.08;
          tmpV.set(0, -0.5, -7).applyQuaternion(fm.quat).add(fm.pos);
          fx.groundDust(tmpV.x, floor + 1, tmpV.z, 0.7);
        } else {
          this._grndFxT = 0.05;
        }
      }
    }

    /* ---- visuals: afterburner flames ---- */
    const ab = fm.ab;
    const fl = 0.3 + (ab ? 0.85 : fm.throttle * 0.4) + fm.speed / 1800;
    const flick = 0.85 + Math.random() * 0.3;
    for (let i = 0; i < this.flames.length; i++) {
      this.flames[i].scale.z = fl * flick * (i % 2 ? 0.72 : 1);
      this.flameMats[i].opacity = (i % 2 ? 0.9 : 0.7) * (0.75 + (ab ? 0.35 : 0) * flick);
    }

    /* ---- transonic vapor cone ---- */
    const m = fm.mach;
    if (m > 0.9 && m < 1.12) {
      const peak = 1 - Math.abs(m - 1) / 0.1;
      this.vapor.visible = true;
      this.vapor.material.opacity = Math.max(0, peak) * 0.32;
      this.vapor.scale.set(1 + (1 - peak) * 0.4, 1 + (1 - peak) * 0.4, 1);
    } else if (this.vapor.visible) {
      this.vapor.visible = false;
    }

    /* ---- wingtip contrails (high-G or high altitude) ---- */
    this.contrailT -= dt;
    if (this.contrailT <= 0 && (fm.gLoad > 4.2 || fm.pos.y > 750)) {
      this.contrailT = 0.045;
      for (const side of [-1, 1]) {
        tmpV.set(6.4 * side, -0.2, -1.0).applyQuaternion(fm.quat).add(fm.pos);
        fx.smoke.spawn(tmpV.x, tmpV.y, tmpV.z,
          (Math.random() - 0.5) * 1.5, 0.3, (Math.random() - 0.5) * 1.5,
          1.4 + Math.random() * 0.8, 1.6, 7, 0.34, 0.92, 0.94, 0.97);
      }
    }

    /* ---- battle damage: smoke & fire from the tail ---- */
    if (this.hull < 55) {
      this.smokeT -= dt;
      if (this.smokeT <= 0) {
        this.smokeT = this.hull < 25 ? 0.05 : 0.11;
        tmpV.set(0.4, 0, -5.5).applyQuaternion(fm.quat).add(fm.pos);
        fx.smoke.spawn(tmpV.x, tmpV.y, tmpV.z,
          (Math.random() - 0.5) * 3, 1.5, (Math.random() - 0.5) * 3,
          1.3 + Math.random(), 2.5, 14, 0.5, 0.13, 0.12, 0.12);
        if (this.hull < 25 && Math.random() < 0.6) {
          fx.fire.spawn(tmpV.x, tmpV.y, tmpV.z,
            (Math.random() - 0.5) * 6, 2, (Math.random() - 0.5) * 6,
            0.3 + Math.random() * 0.3, 2.5, 6, 0.9, 1, 0.5, 0.15);
        }
      }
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
    if (ctx.audio) ctx.audio.explosion(this.pos.x, this.pos.y, this.pos.z);
    ctx.shake = 2.2;
  }

  /* ---- camera ---- */
  updateCamera(dt, camera, mode, input) {
    const fm = this.fm;
    if (mode === 'cockpit' && !this.dead) {
      tmpV2.set(0, 0.85, 1.9).applyQuaternion(fm.quat).add(fm.pos);
      camera.position.lerp(tmpV2, 1 - Math.exp(-dt * 22));
      // slight head lag for weight feel
      tmpQ.copy(fm.quat);
      const nx = input ? input.lookX : 0, ny = input ? input.lookY : 0;
      const eul = new THREE.Euler(-ny * 0.42, -nx * 0.55, 0, 'XYZ');
      tmpQ.multiply(tmpV.setFromEuler(eul));
      camera.quaternion.slerp(tmpQ, 1 - Math.exp(-dt * 16));
      this._setFov(camera, 70 + (input && input.ab ? 4 : 0));
    } else if (!this.dead) {
      // chase camera
      tmpV.set(0, 3.4, -13.5).applyQuaternion(fm.quat).add(fm.pos);
      camera.position.lerp(tmpV, 1 - Math.exp(-dt * 7));
      const gh = ctx.world.height(camera.position.x, camera.position.z);
      const camFloor = Math.max(gh, 0) + 4;
      if (camera.position.y < camFloor) camera.position.y = camFloor;
      tmpV2.copy(UP_AXIS).lerp(fm.up, 0.55).normalize();
      camera.up.copy(tmpV2);
      // look-ahead with turn lead
      tmpV.copy(fm.pos).addScaledVector(fm.fwd, 26).addScaledVector(UP_AXIS, 2);
      if (input && Math.abs(input.yaw) > 0.1) tmpV.addScaledVector(fm.right, input.yaw * 9);
      camera.lookAt(tmpV);
      const spd01 = clamp((fm.speed - 150) / 480, 0, 1);
      this._setFov(camera, 60 + spd01 * 13 + (input && input.ab ? 5 : 0));
    } else {
      const t = ctx.time * 0.35;
      tmpV.set(Math.sin(t) * 34, 14, Math.cos(t) * 34).add(tmpV2.copy(fm.pos));
      camera.position.lerp(tmpV, 1 - Math.exp(-dt * 2));
      camera.up.set(0, 1, 0);
      camera.lookAt(fm.pos);
      this._setFov(camera, 62);
    }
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
