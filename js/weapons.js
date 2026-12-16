// FALCON STRIKE — weapons: cannon tracers, homing missiles, lock-on, flares
import * as THREE from 'three';
import { ctx } from './context.js';
import { fx } from './fx.js';

const Z_AXIS = new THREE.Vector3(0, 0, 1);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const tmpV3 = new THREE.Vector3();
const COL = new THREE.Color();

function segSphere(ax, ay, az, bx, by, bz, cx, cy, cz, r) {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const ab2 = abx * abx + aby * aby + abz * abz + 1e-6;
  let t = (acx * abx + acy * aby + acz * abz) / ab2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const px = ax + abx * t - cx, py = ay + aby * t - cy, pz = az + abz * t - cz;
  return px * px + py * py + pz * pz < r * r;
}

function makeMissileMesh(fromPlayer) {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({
    color: fromPlayer ? 0xd8d8d0 : 0x9a5a4a, metalness: 0.5, roughness: 0.45,
  });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 2.3, 8), bodyMat);
  body.rotation.x = Math.PI / 2;
  g.add(body);
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.4, 8),
    new THREE.MeshStandardMaterial({ color: 0xcc3322, metalness: 0.5, roughness: 0.4 }));
  tip.rotation.x = Math.PI / 2;
  tip.position.z = 1.35;
  g.add(tip);
  // fins
  const finMat = new THREE.MeshStandardMaterial({ color: 0x555a60, metalness: 0.6, roughness: 0.4 });
  for (let i = 0; i < 4; i++) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.04, 0.5), finMat);
    fin.position.z = -0.85;
    fin.rotation.z = i * Math.PI / 2;
    fin.position.x = Math.cos(i * Math.PI / 2) * 0.2;
    fin.position.y = Math.sin(i * Math.PI / 2) * 0.2;
    g.add(fin);
  }
  // motor flame
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.14, 1.4, 8, 1, true),
    new THREE.MeshBasicMaterial({
      color: fromPlayer ? 0xffb060 : 0xff7040, transparent: true, opacity: 0.85,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
    }));
  flame.geometry.rotateX(-Math.PI / 2);
  flame.geometry.translate(0, 0, -0.7);
  flame.position.z = -1.2;
  flame.name = 'flame';
  g.add(flame);
  g.visible = false;
  return g;
}

export class Weapons {
  constructor(scene) {
    this.scene = scene;
    this.bullets = [];
    this.missiles = [];

    // tracer instanced mesh
    const geo = new THREE.BoxGeometry(0.2, 0.2, 7);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
    this.tracer = new THREE.InstancedMesh(geo, mat, 400);
    this.tracer.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.tracer.frustumCulled = false;
    this.tracer.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(400 * 3), 3);
    scene.add(this.tracer);

    // missile pools
    this.poolPlayer = []; this.poolEnemy = [];
    for (let i = 0; i < 8; i++) {
      const a = makeMissileMesh(true); scene.add(a); this.poolPlayer.push(a);
      const b = makeMissileMesh(false); scene.add(b); this.poolEnemy.push(b);
    }

    this.gunCd = 0; this.mslCd = 0; this.flareCd = 0; this.flareT = 0;
    this.gunSide = 1;
    this.lockTarget = null; this.lockProg = 0; this.locked = false; this.manualT = 0;
    this.lockSweep = 0;
  }

  /* ---------- player cannon ---------- */
  fireGun() {
    const P = ctx.player;
    if (P.dead || P.ammo <= 0 || this.gunCd > 0 || ctx.state !== 'playing') return;
    P.ammo--; ctx.shots++;
    this.gunCd = 1 / 14;
    this.gunSide *= -1;
    const o = tmpV.copy(P.pos)
      .addScaledVector(P.fwd, 5.5)
      .addScaledVector(P.right, 3.4 * this.gunSide)
      .addScaledVector(P.up, -0.15);
    const d = tmpV2.copy(P.fwd);
    d.x += (Math.random() - 0.5) * 0.007;
    d.y += (Math.random() - 0.5) * 0.007;
    d.z += (Math.random() - 0.5) * 0.007;
    d.normalize();
    // muzzle flash at the gun port
    fx.flash(o.x, o.y, o.z, 0.13);
    this.bullets.push({
      x: o.x, y: o.y, z: o.z,
      vx: d.x * 860 + P.fwd.x * P.speed * 0.55,
      vy: d.y * 860 + P.fwd.y * P.speed * 0.55,
      vz: d.z * 860 + P.fwd.z * P.speed * 0.55,
      life: 1.5, dmg: 9, fp: true, col: [1, 0.85, 0.4],
    });
    ctx.shake = Math.min(2.4, ctx.shake + 0.045);
    if (ctx.audio) ctx.audio.gun();
  }

  enemyBullet(e, player) {
    const lead = tmpV3.copy(player.pos)
      .addScaledVector(player.fwd, player.speed * 0.14);
    const o = tmpV.copy(e.pos).addScaledVector(e.fwd, 7).addScaledVector(e.right, (Math.random() < 0.5 ? -3 : 3));
    const d = tmpV2.copy(lead).sub(o).normalize();
    const spread = 0.016 * (1.35 - e.skill);
    d.x += (Math.random() - 0.5) * spread;
    d.y += (Math.random() - 0.5) * spread;
    d.z += (Math.random() - 0.5) * spread;
    d.normalize();
    this.bullets.push({
      x: o.x, y: o.y, z: o.z,
      vx: d.x * 850, vy: d.y * 850, vz: d.z * 850,
      life: 1.6, dmg: 3, fp: false, col: [1, 0.3, 0.15],
    });
    if (ctx.audio) ctx.audio.gun(true, e.pos.x, e.pos.y, e.pos.z);
  }

  /* ---------- missiles ---------- */
  spawnMissile(fromPlayer, pos, dir, speed, target) {
    const pool = fromPlayer ? this.poolPlayer : this.poolEnemy;
    let mesh = pool.find(m => !m.visible);
    if (!mesh) { mesh = makeMissileMesh(fromPlayer); this.scene.add(mesh); pool.push(mesh); }
    mesh.visible = true;
    mesh.position.copy(pos);
    const flame = mesh.getObjectByName('flame');
    if (flame) flame.scale.set(1, 1, 1);
    this.missiles.push({
      mesh, pos: mesh.position, vel: dir.clone().multiplyScalar(speed),
      target, fromPlayer, life: 12, speed, smokeT: 0, decoyed: false, t: 0,
    });
    if (ctx.audio) ctx.audio.missile();
    if (fromPlayer) ctx.shake = Math.min(2.4, ctx.shake + 0.3);
  }

  firePlayerMissile() {
    const P = ctx.player;
    if (P.dead || ctx.state !== 'playing') return false;
    if (!(this.locked && this.lockTarget && !this.lockTarget.dead && P.missiles > 0 && this.mslCd <= 0)) return false;
    P.missiles--; this.mslCd = 0.6;
    this.gunSide *= -1;
    const o = tmpV.copy(P.pos).addScaledVector(P.fwd, 1).addScaledVector(P.right, 3.5 * this.gunSide);
    const d = tmpV2.copy(P.fwd);
    this.spawnMissile(true, o, d, 150 + P.speed * 0.6, this.lockTarget);
    this.lockTarget = null; this.lockProg = 0; this.locked = false; this.manualT = 0;
    return true;
  }

  enemyFireMissile(e, player) {
    if (e.missiles <= 0) return;
    e.missiles--;
    const o = tmpV.copy(e.pos).addScaledVector(e.fwd, 1).addScaledVector(e.right, 3.5 * (e.mslSide = -(e.mslSide || 1)));
    const d = tmpV2.copy(e.fwd);
    this.spawnMissile(false, o, d, 140 + e.speed * 0.6, 'player');
    if (ctx.audio && ctx.camera.position.distanceTo(e.pos) < 6000) ctx.audio.missile(true, e.pos.x, e.pos.y, e.pos.z);
  }

  deployFlares() {
    const P = ctx.player;
    if (P.dead || this.flareCd > 0 || P.flares <= 0 || ctx.state !== 'playing') return;
    P.flares--; this.flareCd = 3; this.flareT = 1.7;
    const R = Math.random;
    for (let i = 0; i < 12; i++) {
      fx.fire.spawn(
        P.pos.x - P.fwd.x * 3, P.pos.y - 1, P.pos.z - P.fwd.z * 3,
        -P.fwd.x * (25 + R() * 25) + (R() - 0.5) * 16,
        -4 - R() * 8,
        -P.fwd.z * (25 + R() * 25) + (R() - 0.5) * 16,
        1.3 + R() * 0.5, 1.6, 0.5, 1, 1, 0.92, 0.6);
    }
    if (ctx.audio) ctx.audio.flare();
    // decoy chance for inbound missiles
    for (const m of this.missiles) {
      if (!m.fromPlayer && !m.decoyed && m.target === 'player' && Math.random() < 0.8) m.decoyed = true;
    }
  }

  /* ---------- lock-on ---------- */
  updateLock(dt, player, enemies) {
    const list = enemies.list;
    // manual target cycling
    if (this.manualT > 0) this.manualT -= dt;
    let target = this.lockTarget;
    // validate
    if (target && (target.dead || !list.includes(target))) target = null;
    if (this.manualT <= 0 && target) {
      const to = tmpV.copy(target.pos).sub(player.pos);
      const d = to.length();
      to.normalize();
      if (d < 300 || d > 5200 || player.fwd.dot(to) < Math.cos(40 * Math.PI / 180)) target = null;
    }
    // auto acquire best in cone
    if (!target || this.manualT <= 0) {
      let best = null, bestScore = 1e9;
      for (const e of list) {
        if (e.dead) continue;
        const to = tmpV.copy(e.pos).sub(player.pos);
        const d = to.length();
        if (d < 300 || d > 5000) continue;
        to.normalize();
        const dot = player.fwd.dot(to);
        if (dot < Math.cos(40 * Math.PI / 180)) continue;
        if (this.lineBlocked(player.pos, e.pos)) continue;
        const ang = Math.acos(clamp(dot, -1, 1));
        const score = ang + d * 0.000015;
        if (score < bestScore) { bestScore = score; best = e; }
      }
      if (best !== this.lockTarget) { target = best; this.lockProg = 0; }
    }
    if (target !== this.lockTarget) { this.lockTarget = target; this.lockProg = 0; this.locked = false; }
    if (this.lockTarget) {
      this.lockProg = Math.min(1, this.lockProg + dt / 1.05);
      this.locked = this.lockProg >= 1;
      if (ctx.audio) {
        ctx.audio.setLock(this.locked ? 'locked' : 'locking');
        ctx.audio.setLockProgress(this.lockProg);
      }
    } else {
      this.locked = false;
      if (ctx.audio) ctx.audio.setLock('none');
    }
    // inbound / enemy-lock flags for HUD
    let inbound = false;
    for (const m of this.missiles) {
      if (!m.fromPlayer && !m.decoyed && m.target === 'player' && m.life > 0) { inbound = true; break; }
    }
    ctx.inbound = inbound;
    ctx.enemyLocking = false;
    for (const e of list) { if (!e.dead && e.lockT > 0.75) { ctx.enemyLocking = true; break; } }
    if (ctx.audio) ctx.audio.setRwr(inbound, ctx.enemyLocking);
  }

  cycleTarget(enemies) {
    const list = enemies.list.filter(e => !e.dead);
    if (!list.length) return;
    const i = list.indexOf(this.lockTarget);
    this.lockTarget = list[(i + 1) % list.length];
    this.lockProg = 0; this.locked = false; this.manualT = 4;
  }

  lineBlocked(a, b) {
    const w = ctx.world;
    for (let k = 1; k <= 5; k++) {
      const t = k / 6;
      const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t, z = a.z + (b.z - a.z) * t;
      if (w.height(x, z) > y + 40) return true;
    }
    return false;
  }

  /* ---------- update ---------- */
  update(dt, player, enemies) {
    this.gunCd -= dt; this.mslCd -= dt;
    this.flareCd -= dt; this.flareT -= dt;
    if (ctx.state === 'playing' && !player.dead) this.updateLock(dt, player, enemies);

    /* bullets */
    const B = this.bullets;
    for (let i = B.length - 1; i >= 0; i--) {
      const b = B[i];
      b.life -= dt;
      if (b.life <= 0) { B.splice(i, 1); continue; }
      const px = b.x, py = b.y, pz = b.z;
      b.vy -= 9 * dt;
      b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      // terrain / water surface
      const gh = Math.max(ctx.world.height(b.x, b.z), 0);
      if (b.y < gh) {
        if (gh > 0.5) fx.puff(b.x, gh + 0.5, b.z);
        B.splice(i, 1); continue;
      }
      if (b.fp) {
        let hit = false;
        for (const e of enemies.list) {
          if (e.dead) continue;
          if (segSphere(px, py, pz, b.x, b.y, b.z, e.pos.x, e.pos.y, e.pos.z, 7.5)) {
            e.lastHit = 'cannon';
            e.damage(b.dmg, b.x, b.y, b.z);
            ctx.hits++; ctx.hitFlash = 1;
            if (ctx.audio) ctx.audio.hitmark();
            hit = true; break;
          }
        }
        if (hit) { B.splice(i, 1); continue; }
      } else if (!player.dead) {
        if (segSphere(px, py, pz, b.x, b.y, b.z, player.pos.x, player.pos.y, player.pos.z, 7)) {
          player.damage(b.dmg);
          B.splice(i, 1); continue;
        }
      }
      if (B.length > 380) B.splice(0, 1);
    }

    /* draw tracers */
    const n = Math.min(B.length, 400);
    for (let i = 0; i < n; i++) {
      const b = B[i];
      tmpV.set(b.vx, b.vy, b.vz).normalize();
      tmpQ.setFromUnitVectors(Z_AXIS, tmpV);
      tmpM.compose(
        tmpV2.set(b.x, b.y, b.z), tmpQ,
        tmpV3.set(1, 1, 1 + Math.min(2.5, Math.hypot(b.vx, b.vy, b.vz) / 400)));
      this.tracer.setMatrixAt(i, tmpM);
      COL.setRGB(b.col[0], b.col[1], b.col[2]);
      this.tracer.setColorAt(i, COL);
    }
    this.tracer.count = n;
    this.tracer.instanceMatrix.needsUpdate = true;
    if (this.tracer.instanceColor) this.tracer.instanceColor.needsUpdate = true;

    /* missiles */
    const M = this.missiles;
    for (let i = M.length - 1; i >= 0; i--) {
      const m = M[i];
      m.t += dt; m.life -= dt;
      // target position
      let tgt = null;
      if (m.target === 'player') { if (!player.dead && !m.decoyed) tgt = player.pos; }
      else if (m.target && !m.target.dead) tgt = m.target.pos;

      if (tgt) {
        tmpV.copy(tgt).sub(m.pos);
        const dist = tmpV.length();
        tmpV.normalize();
        tmpV2.copy(m.vel).normalize();
        const ang = Math.acos(clamp(tmpV2.dot(tmpV), -1, 1));
        const maxAng = 1.55 * dt;
        if (ang > 1e-4) {
          const t = Math.min(1, maxAng / ang);
          tmpV2.lerp(tmpV, t).normalize();
        }
        m.speed = Math.min(m.speed + 150 * dt, 430);
        m.vel.copy(tmpV2).multiplyScalar(m.speed);
        // proximity fuse
        if (dist < 22) {
          this.explodeMissile(m, i, tgt);
          continue;
        }
      } else {
        m.speed = Math.min(m.speed + 60 * dt, 380);
        m.vel.setLength(m.speed);
      }
      m.pos.addScaledVector(m.vel, dt);
      // orient mesh
      tmpV.copy(m.vel).normalize();
      tmpQ.setFromUnitVectors(Z_AXIS, tmpV);
      m.mesh.quaternion.copy(tmpQ);
      const fl = m.mesh.getObjectByName('flame');
      if (fl) fl.scale.z = 0.8 + Math.random() * 0.5;
      // smoke trail
      m.smokeT -= dt;
      if (m.smokeT <= 0) {
        m.smokeT = 0.022;
        fx.smoke.spawn(m.pos.x, m.pos.y, m.pos.z, (Math.random() - 0.5) * 2, 0.5, (Math.random() - 0.5) * 2,
          1.1 + Math.random() * 0.7, 2.2, 11, 0.4, 0.82, 0.82, 0.84);
      }
      // terrain / water hit
      const gh = Math.max(ctx.world.height(m.pos.x, m.pos.z), 0);
      if (m.pos.y < gh) { this.explodeMissile(m, i, null); continue; }
      if (m.life <= 0) { this.explodeMissile(m, i, null); continue; }
      // out of world
      if (Math.hypot(m.pos.x, m.pos.z) > 9000) { this.killMissile(m, i); continue; }
    }
  }

  explodeMissile(m, i, tgt) {
    const x = m.pos.x, y = m.pos.y, z = m.pos.z;
    fx.explosion(x, y, z, 1.25);
    if (ctx.audio) ctx.audio.explosion(ctx.camera.position.distanceTo(m.pos));
    // splash damage
    if (m.fromPlayer) {
      for (const e of ctx.enemies.list) {
        if (e.dead) continue;
        const d = Math.hypot(e.pos.x - x, e.pos.y - y, e.pos.z - z);
        if (d < 70) { e.lastHit = 'missile'; e.damage(60 * (1 - d / 90), x, y, z); ctx.hitFlash = 1; }
      }
    } else if (!ctx.player.dead && !m.decoyed) {
      const P = ctx.player;
      const d = Math.hypot(P.pos.x - x, P.pos.y - y, P.pos.z - z);
      if (d < 60) P.damage(45 * (1 - d / 80));
    }
    this.killMissile(m, i);
  }

  killMissile(m, i) {
    m.mesh.visible = false;
    this.missiles.splice(i, 1);
  }

  clear() {
    this.bullets.length = 0;
    for (const m of this.missiles) m.mesh.visible = false;
    this.missiles.length = 0;
    this.tracer.count = 0;
    this.lockTarget = null; this.lockProg = 0; this.locked = false; this.manualT = 0;
    this.gunCd = this.mslCd = this.flareCd = this.flareT = 0;
    if (ctx.audio) { ctx.audio.setLock('none'); ctx.audio.setRwr(false, false); }
  }
}
