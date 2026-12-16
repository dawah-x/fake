// FALCON STRIKE — enemy aircraft AI & wave manager (FlightModel-driven)
import * as THREE from 'three';
import { ctx } from './context.js';
import { buildJet, SCHEMES } from './jet.js';
import { fx } from './fx.js';
import { FlightModel } from './flight.js';

const UP_AXIS = new THREE.Vector3(0, 1, 0);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

export const WAVES = [
  { count: 2, hp: 75, speed: 340, skill: 0.45, missiles: 1, ace: false },
  { count: 3, hp: 85, speed: 380, skill: 0.55, missiles: 1, ace: false },
  { count: 3, hp: 95, speed: 420, skill: 0.65, missiles: 2, ace: false },
  { count: 4, hp: 105, speed: 460, skill: 0.75, missiles: 2, ace: false },
  { count: 3, hp: 140, speed: 500, skill: 0.95, missiles: 3, ace: true },
];
export const TOTAL_WAVES = WAVES.length;

export class EnemyManager {
  constructor(scene) {
    this.scene = scene;
    this.enemies = [];
  }

  /** weapons.js and main.js iterate `.list` */
  get list() { return this.enemies; }

  clear() {
    for (const e of this.enemies) this.scene.remove(e.group);
    this.enemies = [];
  }

  spawnWave(idx, playerPos = null) {
    const cfg = WAVES[Math.min(idx, WAVES.length - 1)];
    const cx = playerPos ? playerPos.x : 0;
    const cz = playerPos ? playerPos.z : 0;
    for (let i = 0; i < cfg.count; i++) {
      const scheme = cfg.ace && i === 0 ? SCHEMES.ace : SCHEMES.enemy;
      const group = buildJet(scheme);

      const fm = new FlightModel(cfg.ace
        ? { mass: 13000, gLimit: 10, rollCtrl: 34, alphaLimit: 0.27 }
        : { mass: 13000 });

      const e = {
        fm, group, scheme,
        pos: fm.pos, quat: fm.quat, fwd: fm.fwd, right: fm.right, up: fm.up,
        hp: cfg.hp + idx * 3, maxHp: cfg.hp + idx * 3,
        skill: cfg.skill, missiles: cfg.missiles,
        lockT: 0, lastHit: 'cannon',
        evading: false, evadeT: 0,
        fireTimer: 1.4 + Math.random() * 2.2,
        mslTimer: 4 + Math.random() * 9,
        mslCd: false,
        hitFlashT: 0,
        smokeT: 0,
        ctrT: 0,
        desiredSpd: cfg.speed,
        alive: true, dead: false,
        flames: group.userData.flames,
        flameMats: group.userData.flames.map(f => f.material),
        vapor: group.userData.vapor,
      };
      // contract used by weapons.js bullet/missile impacts
      e.damage = (n, hx, hy, hz) => {
        if (!e.alive) return;
        e.hp -= n;
        e.hitFlashT = 0.1;
        if (hx !== undefined) e.hitAt = { x: hx, y: hy, z: hz };
        if (e.hp <= 0) this.killEnemy(e);
      };

      // spawn positions around the player
      const a = Math.random() * Math.PI * 2;
      const r = 2700 + Math.random() * 700;
      const alt = 1500 + Math.random() * 2100;
      fm.pos.set(cx + Math.cos(a) * r, alt, cz + Math.sin(a) * r);
      fm.quat.setFromAxisAngle(UP_AXIS, a + Math.PI + (Math.random() - 0.5) * 0.9);
      fm.vel.set(0, 0, cfg.speed * 0.8).applyQuaternion(fm.quat);
      fm.basis();
      fm.throttle = 0.9;

      group.position.copy(fm.pos);
      group.quaternion.copy(fm.quat);
      e.speed = fm.speed;
      e.gLoad = 1;
      this.scene.add(group);
      this.enemies.push(e);
    }
    if (ctx.audio) { ctx.audio.wave(); ctx.audio.say('bandits'); }
    ctx.inbound = this.list.length;
  }

  /* ---- main AI ---- */
  update(dt, player) {
    const p = player ?? ctx.player;
    const ppos = p.pos;

    for (const e of this.enemies) {
      if (!e.alive) continue;
      const fm = e.fm;

      /* burning wreck: no AI, just tumble & fall */
      if (e.dying) { this.updateDying(e, dt); continue; }

      /* --- decide target point --- */
      tmpToP.subVectors(ppos, e.pos);
      const dist = tmpToP.length();
      let target = tmpTarget.copy(ppos);
      let engageGun = false;

      if (!p.dead && !e.evading) {
        /* missile defense */
        if ((ctx.weapons ? ctx.weapons.missiles : []).some(m => !m.fromPlayer && m.target === e && !m.decoyed && m.pos.distanceTo(e.pos) < 1800)) {
          e.evading = true; e.evadeT = 2.6 + Math.random();
        } else if (dist < 5200) {
          /* gun pursuit: lead aim */
          tmpLead.copy(ppos).addScaledVector(p.fwd, p.speed * (dist / 880));
          target = tmpTarget.copy(tmpLead);
          if (dist < 1500) engageGun = true;
        } else {
          /* approach with offset to avoid tail camping */
          const off = tmpOff.set(Math.sin(ctx.time * 0.4 + e.fm.pos.x) * 320, 180, Math.cos(ctx.time * 0.37) * 320);
          target = tmpTarget.copy(ppos).add(off);
        }
        /* altitude floor for AI (avoid terrain & sea) */
        const floor = Math.max(ctx.world.height(target.x, target.z), 0) + 260;
        if (target.y < floor) target.y = floor;
      } else if (e.evading) {
        e.evadeT -= dt;
        if (e.evadeT <= 0) e.evading = false;
        /* break turn: hard bank + nose low then pull */
        tmpToP.normalize();
        target.copy(e.pos)
          .addScaledVector(tmpToP, 900 * Math.cos(e.evadeT * 2.4))
          .addScaledVector(e.fm.right, 900 * Math.sin(e.evadeT * 2.4))
          .addScaledVector(UP_AXIS, -260);
        const floor = Math.max(ctx.world.height(target.x, target.z), 0) + 300;
        if (target.y < floor) target.y = floor;
      } else {
        /* player dead: loiter */
        target.copy(ppos).y = Math.max(ppos.y, 800);
      }

      /* --- steer: 3D slerp toward target --- */
      tmpDir.subVectors(target, e.pos);
      if (tmpDir.lengthSq() > 1) tmpDir.normalize();
      tmpFwd.copy(e.fwd);
      if (tmpFwd.lengthSq() > 0) tmpFwd.normalize(); else tmpFwd.copy(e.fwd);
      tmpTargetQ.setFromUnitVectors(tmpFwd, tmpDir);
      const maxRate = (2.0 + e.skill * 1.2) * dt;
      tmpTargetQ.setFromAxisAngle(tmpAxis.set(tmpTargetQ.x, tmpTargetQ.y, tmpTargetQ.z).normalize(),
        Math.min(Math.max(tmpTargetQ.w > 0 ? 2 * Math.acos(clamp(tmpTargetQ.w, -1, 1)) : 2 * Math.acos(clamp(-tmpTargetQ.w, -1, 1)), 0), maxRate));
      e.quat.multiply(tmpTargetQ);

      /* --- bank control --- */
      const upProj = tmpUp.copy(UP_AXIS).projectOnPlane(e.fwd);
      let bank = 0;
      if (upProj.lengthSq() > 1e-6) {
        upProj.normalize();
        tmpR.crossVectors(e.fwd, e.up).normalize();
        bank = Math.atan2(tmpR.dot(upProj), tmpUp.copy(UP_AXIS).dot(upProj));
        if (!isFinite(bank)) bank = 0;
      }
      const desiredBank = clamp(-e.fm.pos.x * 0.0003 - 0.25, -1.15, 1.15);
      const rollCmdJ = clamp((desiredBank - bank) * 1.8, -1, 1);
      let rollCmd = rollCmdJ;

      /* --- pitch/yaw from orientation error --- */
      const pitchErr = clamp(tmpDir.dot(e.up) * 1.6, -1, 1);
      const yawErr = clamp(tmpDir.dot(e.right) * 1.8, -1, 1);
      let pitchCmd = clamp(pitchErr * 1.7 + e.skill * 0.12, -1, 1);

      /* --- defensive jink: player on their six → hard random weave --- */
      if (!p.dead && !e.jinkT && !e.evading) {
        tmpJ1.subVectors(p.pos, e.pos);
        const dJ = tmpJ1.length();
        if (dJ < 950) {
          const back = tmpJ2.copy(e.fwd).multiplyScalar(-1).dot(tmpJ1.normalize());
          if (back > 0.86) {
            e.jinkT = 1.1 + Math.random() * 0.9;
            e.jinkSeed = Math.random() * 10;
          }
        }
      }
      if (e.jinkT > 0) {
        e.jinkT -= dt;
        const t = ctx.time * 7 + (e.jinkSeed || 0) * 3;
        pitchCmd = clamp(pitchCmd + Math.sin(t) * 0.85, -1, 1);
        rollCmd = clamp(rollCmd + Math.sin(t * 0.7 + 1.3), -1, 1);
      }

      /* --- speed management (throttle/AB/brake) --- */
      let desiredSpd = e.desiredSpd;
      if (!p.dead && !e.evading) desiredSpd = p.speed + 45;
      if (e.evading) desiredSpd = Math.min(fm.speed + 90, 470);
      if (dist < 900 && engageGun) desiredSpd = Math.min(desiredSpd, p.speed + 90);
      const spdErr = desiredSpd - fm.speed;
      const throttle = clamp(0.72 + spdErr * 0.03, 0.05, 1);
      const ab = spdErr > 35 && !e.evading ? true : (e.evading ? spdErr > 20 : spdErr > 35);
      const brake = spdErr < -70 && !engageGun;

      /* --- stall protection (AI pushes nose down when slow) --- */
      if (fm.speed < 100) pitchCmd = Math.min(pitchCmd, -0.5);
      else if (fm.speed < 140 && pitchCmd > 0.6) pitchCmd = 0.6;

      /* --- ground avoidance override --- */
      const gh = ctx.world.height(e.pos.x, e.pos.z);
      const floor = Math.max(gh, 0);
      const groundLow = e.pos.y - floor < 260;
      if (groundLow) {
        pitchCmd = -0.5;
        if (e.pos.y - floor < 130) pitchCmd = -0.9;
      }

      /* --- integrate with the flight model --- */
      const wind = ctx.world.windAt ? ctx.world.windAt(fm.pos.x, fm.pos.y, fm.pos.z) : undefined;
      fm.step(dt, {
        pitch: pitchCmd, roll: rollCmd, yaw: clamp(yawErr, -1, 1),
        throttle, ab, brake,
      }, { time: ctx.time, turbulence: true, wind });
      e.speed = fm.speed;
      e.gLoad = fm.gLoad;

      // sync render object
      e.group.position.copy(fm.pos);
      e.group.quaternion.copy(fm.quat);

      /* --- ground crash --- */
      if (fm.pos.y < floor + 5) {
        e.alive = false; e.dead = true;
        this.scene.remove(e.group);
        fx.explosion(e.pos.x, e.pos.y, e.pos.z, 1.4);
        if (ctx.audio) ctx.audio.explosion(e.pos.x, e.pos.y, e.pos.z);
        if (!p.dead) ctx.kills++;
        continue;
      }

      /* --- ram damage --- */
      if (!p.dead && dist < 14) {
        p.damage(65);
        e.alive = false; e.dead = true;
        this.scene.remove(e.group);
        fx.explosion(e.pos.x, e.pos.y, e.pos.z, 1.7);
        if (ctx.audio) ctx.audio.explosion(e.pos.x, e.pos.y, e.pos.z);
        continue;
      }

      /* --- afterburner flame flicker --- */
      const fl = 0.3 + (fm.ab ? 0.85 : fm.throttle * 0.4) + fm.speed / 1800;
      const flick = 0.85 + Math.random() * 0.3;
      for (let i = 0; i < e.flames.length; i++) {
        e.flames[i].scale.z = fl * flick * (i % 2 ? 0.72 : 1);
        e.flameMats[i].opacity = (i % 2 ? 0.9 : 0.7) * (0.75 + (fm.ab ? 0.35 : 0) * flick);
      }

      /* --- transonic vapor on enemies too --- */
      const mach = fm.mach;
      if (mach > 0.9 && mach < 1.12) {
        e.vapor.visible = true;
        e.vapor.material.opacity = (1 - Math.abs(mach - 1) / 0.1) * 0.28;
      } else if (e.vapor.visible) e.vapor.visible = false;

      /* --- wingtip contrails on hard turns --- */
      e.ctrT -= dt;
      if (e.ctrT <= 0 && fm.gLoad > 4.5) {
        e.ctrT = 0.06;
        for (const side of [-1, 1]) {
          tmpToP.set(6.4 * side, -0.2, -1.0).applyQuaternion(fm.quat).add(fm.pos);
          fx.smoke.spawn(tmpToP.x, tmpToP.y, tmpToP.z,
            (Math.random() - 0.5) * 1.5, 0.3, (Math.random() - 0.5) * 1.5,
            1.3 + Math.random() * 0.7, 1.5, 6, 0.3, 0.92, 0.94, 0.97);
        }
      }

      /* --- battle damage smoke --- */
      if (e.hp < e.maxHp * 0.45) {
        e.smokeT -= dt;
        if (e.smokeT <= 0) {
          e.smokeT = 0.13;
          tmpToP.set(0.4, 0, -5.2).applyQuaternion(fm.quat).add(fm.pos);
          fx.smoke.spawn(tmpToP.x, tmpToP.y, tmpToP.z,
            (Math.random() - 0.5) * 3, 1.5, (Math.random() - 0.5) * 3,
            1.2 + Math.random(), 2.4, 12, 0.5, 0.14, 0.13, 0.13);
        }
      }

      if (!p.dead) {
        /* --- RWR lock: guns/missiles tracking the player --- */
        const aimDotNow = e.fwd.dot(tmpDir);
        const canLock = aimDotNow > 0.985 && dist < 3600 && !groundLow;
        e.lockT = clamp(e.lockT + (canLock ? dt : -dt * 1.5), 0, 1.2);

        /* --- guns --- */
        e.fireTimer -= dt;
        if (engageGun && aimDotNow > 0.995 && dist < 1500 && e.fireTimer <= 0 && !groundLow) {
          e.fireTimer = (0.05 + Math.random() * 0.05) * (1.45 - e.skill);
          if (ctx.weapons) ctx.weapons.enemyBullet(e, p);
          if (ctx.audio) ctx.audio.gun(true, e.pos.x, e.pos.y, e.pos.z);
        }

        /* --- missiles (only after a solid lock so RWR warns first) --- */
        if (!e.mslCd && e.missiles > 0) e.mslTimer -= dt;
        if (e.missiles > 0 && !groundLow && e.mslTimer <= 0 && dist < 3600 &&
            aimDotNow > 0.985 && e.lockT > 0.75 && !e.mslCd) {
          e.mslCd = true;
          e.missiles--;
          e.mslTimer = 8 + Math.random() * 9;
          if (ctx.weapons) ctx.weapons.enemyFireMissile(e, p);
          setTimeout(() => { e.mslCd = false; }, 900);
        }
      }
    }

    this.enemies = this.enemies.filter(e => e.alive);
  }

  damageEnemy(e, n) {
    e.hp -= n;
    e.hitFlashT = 0.1;
    if (e.hp <= 0) this.killEnemy(e);
  }

  killEnemy(e) {
    if (!e.alive || e.dying) return;
    e.dead = true;             // no longer targetable — wreck keeps flying
    e.dying = 4;               // burning-fall countdown (ground impact ends it sooner)
    e.spin = new THREE.Vector3(
      (Math.random() - 0.5) * 13,
      (Math.random() - 0.5) * 9,
      (Math.random() - 0.5) * 17);
    e.smokeT = 0;
    ctx.kills++;
    const wave = ctx.wave + 1;
    ctx.score += 100 + 25 * wave;
    fx.explosion(e.pos.x, e.pos.y, e.pos.z, 1.45);
    if (ctx.audio) ctx.audio.explosion(e.pos.x, e.pos.y, e.pos.z);
    const reason = e.lastHit === 'missile' ? 'MISSILE HIT' : e.lastHit === 'flak' ? 'FLAK BURST' : 'CANNON FIRE';
    if (ctx.audio) ctx.audio.say(reason);
    ctx.shake = Math.min(2.4, ctx.shake + 0.4);
    /* splash damage to nearby enemies */
    for (const other of this.enemies) {
      if (other !== e && other.alive && !other.dead) {
        const d = other.pos.distanceTo(e.pos);
        if (d < 75) this.damageEnemy(other, Math.max(0, (1 - d / 75) * 28));
      }
    }
  }

  /* burning wreck: ballistic tumble with fire/smoke until ground or burn-out */
  updateDying(e, dt) {
    const fm = e.fm;
    e.dying -= dt;
    fm.vel.y -= 9.81 * dt;
    fm.pos.addScaledVector(fm.vel, dt);
    const s = e.spin;
    _spinE.set(s.x * dt, s.y * dt, s.z * dt, 'XYZ');
    fm.quat.multiply(_spinQ.setFromEuler(_spinE)).normalize();
    e.group.position.copy(fm.pos);
    e.group.quaternion.copy(fm.quat);

    e.smokeT -= dt;
    if (e.smokeT <= 0) {
      e.smokeT = 0.035;
      fx.fire.spawn(fm.pos.x, fm.pos.y, fm.pos.z,
        (Math.random() - 0.5) * 4, 1, (Math.random() - 0.5) * 4,
        0.5 + Math.random() * 0.5, 3, 9, 0.9, 1, 0.55, 0.18);
      fx.smoke.spawn(fm.pos.x, fm.pos.y, fm.pos.z,
        (Math.random() - 0.5) * 3, 2, (Math.random() - 0.5) * 3,
        1.6 + Math.random(), 4, 16, 0.5, 0.14, 0.13, 0.13);
    }

    const gh = Math.max(ctx.world.height(fm.pos.x, fm.pos.z), 0);
    if (fm.pos.y <= gh + 2 || e.dying <= 0) {
      e.alive = false;
      this.scene.remove(e.group);
      if (fm.pos.y <= gh + 2) {
        fx.explosion(fm.pos.x, gh + 2, fm.pos.z, 1.6); // ground impact
      } else {
        fx.explosion(fm.pos.x, fm.pos.y, fm.pos.z, 0.9); // burned out
      }
      if (ctx.audio) ctx.audio.explosion(fm.pos.x, fm.pos.y, fm.pos.z);
    }
  }

  render() {}
}

const tmpToP = new THREE.Vector3();
const tmpTarget = new THREE.Vector3();
const tmpLead = new THREE.Vector3();
const tmpOff = new THREE.Vector3();
const tmpDir = new THREE.Vector3();
const tmpFwd = new THREE.Vector3();
const tmpUp = new THREE.Vector3();
const tmpR = new THREE.Vector3();
const tmpAxis = new THREE.Vector3();
const tmpJ1 = new THREE.Vector3(), tmpJ2 = new THREE.Vector3();
const tmpTargetQ = new THREE.Quaternion();
const _spinQ = new THREE.Quaternion();
const _spinE = new THREE.Euler();
