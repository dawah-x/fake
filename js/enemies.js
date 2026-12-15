// FALCON STRIKE — enemy AI, waves
import * as THREE from 'three';
import { ctx } from './context.js';
import { fx } from './fx.js';
import { buildJet, SCHEMES } from './jet.js';

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const UP = new THREE.Vector3(0, 1, 0);
const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler();
const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const tmpV3 = new THREE.Vector3();
const tmpV4 = new THREE.Vector3();

export const WAVES = [
  { count: 2, skill: 0.45, hp: 75, missiles: 1, scheme: SCHEMES.enemy },
  { count: 3, skill: 0.55, hp: 85, missiles: 1, scheme: SCHEMES.enemy },
  { count: 3, skill: 0.65, hp: 95, missiles: 2, scheme: SCHEMES.enemy },
  { count: 4, skill: 0.75, hp: 105, missiles: 2, scheme: SCHEMES.enemy },
  { count: 3, skill: 0.95, hp: 140, missiles: 3, scheme: SCHEMES.ace },
];
export const TOTAL_WAVES = WAVES.length;

const CALLSIGNS = ['BANDIT', 'VIPER', 'ROOK', 'JACKAL', 'COBRA', 'RAVEN', 'HYENA', 'FERRET'];

export class EnemyManager {
  constructor(scene) {
    this.scene = scene;
    this.list = [];
    this.template = buildJet(SCHEMES.enemy);
    this.aceTemplate = buildJet(SCHEMES.ace);
    this.template.visible = false;
    this.aceTemplate.visible = false;
    this.seq = 0;
  }

  spawnWave(idx, playerPos) {
    const def = WAVES[idx];
    for (let i = 0; i < def.count; i++) {
      const tpl = def.scheme === SCHEMES.ace ? this.aceTemplate : this.template;
      const g = tpl.clone(true);
      g.visible = true;
      // clone() shares materials — give flames independent materials for flicker
      g.traverse(o => { if (o.isMesh && o.name === 'flame') o.material = o.material.clone(); });
      const flames = [];
      g.traverse(o => { if (o.isMesh && o.name === 'flame') flames.push(o); });

      // spawn on a ring around the player
      const ang = Math.random() * Math.PI * 2;
      const dist = 3600 + Math.random() * 1700;
      const px = playerPos.x + Math.sin(ang) * dist;
      const pz = playerPos.z + Math.cos(ang) * dist;
      const minY = ctx.world.height(px, pz) + 800;
      const py = clamp(playerPos.y + (Math.random() * 1000 - 350), Math.max(minY, 500), 3400);
      g.position.set(px, py, pz);

      // face toward player
      tmpV.set(playerPos.x - px, playerPos.y - py, playerPos.z - pz).normalize();
      g.quaternion.setFromUnitVectors(Z_AXIS, tmpV);
      // fix roll so belly is down-ish
      tmpV2.set(0, 1, 0).applyQuaternion(g.quaternion);
      if (tmpV2.y < 0) g.quaternion.multiply(tmpQ.setFromAxisAngle(Z_AXIS, Math.PI));

      const name = def.scheme === SCHEMES.ace
        ? 'ACE ' + (CALLSIGNS[this.seq % CALLSIGNS.length])
        : CALLSIGNS[this.seq % CALLSIGNS.length] + '-' + (this.seq + 1);
      this.seq++;

      const e = {
        group: g, pos: g.position, quat: g.quaternion,
        fwd: new THREE.Vector3(0, 0, 1),
        right: new THREE.Vector3(), up: new THREE.Vector3(),
        flames,
        speed: 190 + Math.random() * 50,
        maxSpd: def.scheme === SCHEMES.ace ? 340 : 300,
        hp: def.hp, maxHp: def.hp,
        skill: def.skill, missiles: def.missiles, mslCd: 3 + Math.random() * 3,
        lockT: -2, gunCd: Math.random() * 2, burst: 0, burstT: 0, burstSide: 1,
        evadeT: 0, evadeDir: new THREE.Vector3(), evadeCd: 0,
        smokeT: 0, dead: false, name,
        isAce: def.scheme === SCHEMES.ace,
        damage(amount, hx, hy, hz) {
          if (this.dead) return;
          this.hp -= amount;
          if (hx !== undefined) fx.sparks(hx, hy, hz, 4);
          if (this.hp <= 0) this.die();
        },
        die() {
          if (this.dead) return;
          this.dead = true;
          this.group.visible = false;
          fx.explosion(this.pos.x, this.pos.y, this.pos.z, 1.55);
          if (ctx.audio) ctx.audio.explosion(ctx.camera.position.distanceTo(this.pos));
          ctx.kills++;
          const pts = 100 + Math.max(0, ctx.waveIdx) * 25 + (this.isAce ? 150 : 0);
          ctx.score += pts;
          ctx.feedMsg(`+${pts} ${this.name} ধ্বংস ✓`);
        },
      };
      this.scene.add(g);
      this.list.push(e);
    }
  }

  update(dt, player) {
    const list = this.list;
    for (let idx = 0; idx < list.length; idx++) {
      const e = list[idx];
      if (e.dead) continue;
      e.fwd.set(0, 0, 1).applyQuaternion(e.quat);
      e.right.set(1, 0, 0).applyQuaternion(e.quat);
      e.up.set(0, 1, 0).applyQuaternion(e.quat);

      const dToP = e.pos.distanceTo(player.pos);
      const playerAlive = !player.dead;

      /* ---- choose target point & speed ---- */
      let tPoint = tmpV4;
      let desiredSpd = e.maxSpd * 0.85;
      const sep = tmpV3.set(0, 0, 0);

      // separation from other bandits
      for (let j = 0; j < list.length; j++) {
        if (j === idx) continue;
        const o = list[j];
        if (o.dead) continue;
        const dx = e.pos.x - o.pos.x, dy = e.pos.y - o.pos.y, dz = e.pos.z - o.pos.z;
        const dd = Math.hypot(dx, dy, dz);
        if (dd < 350 && dd > 0.01) sep.addScaledVector(tmpV2.set(dx / dd, dy / dd, dz / dd), (350 - dd) * 4);
      }

      e.evadeCd -= dt;
      if (e.evadeT > 0) {
        e.evadeT -= dt;
        tPoint.copy(e.pos).addScaledVector(e.evadeDir, 1500);
        desiredSpd = e.maxSpd;
      } else if (playerAlive && (
          (e.hp < e.maxHp * 0.3 && e.evadeCd <= 0) ||
          (dToP < 1300 && this._playerBehind(e, player) && e.evadeCd <= 0))) {
        // break turn
        e.evadeT = 2.4 + Math.random() * 1.6;
        e.evadeCd = 7;
        const side = Math.random() < 0.5 ? 1 : -1;
        e.evadeDir.copy(e.right).multiplyScalar(side).addScaledVector(UP, 0.45).normalize();
        tPoint.copy(e.pos).addScaledVector(e.evadeDir, 1500);
        desiredSpd = e.maxSpd;
        // defensive flares if player missile around
        if (ctx.weapons && Math.random() < 0.5) this._dropFlares(e);
      } else if (playerAlive) {
        // lead pursuit
        const tLead = clamp(dToP / 750, 0.2, 2.2);
        tPoint.copy(player.pos).addScaledVector(player.fwd, player.speed * tLead);
        if (dToP < 700) {
          // too close — fly past offset
          tPoint.copy(player.pos).addScaledVector(e.right, (Math.random() < 0.5 ? 1 : -1) * 1100)
            .addScaledVector(UP, 350);
          desiredSpd = e.maxSpd;
        } else desiredSpd = dToP > 2300 ? e.maxSpd : clamp(player.speed + 40, 160, e.maxSpd);
      } else {
        // player dead — fly off
        tPoint.copy(e.pos).addScaledVector(e.fwd, 3000);
        desiredSpd = e.maxSpd * 0.8;
      }
      tPoint.add(sep);

      /* ---- terrain avoidance (water surface counts as ground) ---- */
      const aheadX = e.pos.x + e.fwd.x * 650, aheadZ = e.pos.z + e.fwd.z * 650;
      const ah = Math.max(ctx.world.height(aheadX, aheadZ), 0);
      const forceUp = e.pos.y < ah + 260 && e.fwd.y < 0.3;

      /* ---- steer ---- */
      let pitchCmd, yawCmd, rollCmd;
      if (forceUp) {
        tPoint.copy(e.pos).addScaledVector(e.fwd, 500);
        tPoint.y = e.pos.y + 600;
        pitchCmd = 1;
        const bank = Math.atan2(-e.right.y, e.up.y);
        rollCmd = clamp((0 - bank) * 1.5, -1, 1);
        yawCmd = 0;
        desiredSpd = Math.max(desiredSpd, e.maxSpd * 0.9);
      } else {
        tmpV.copy(tPoint).sub(e.pos).normalize();
        tmpV2.copy(tmpV).applyQuaternion(tmpQ.copy(e.quat).invert());
        const pitchErr = Math.atan2(tmpV2.y, tmpV2.z);
        const yawErr = Math.atan2(tmpV2.x, tmpV2.z);
        const bank = Math.atan2(-e.right.y, e.up.y);
        const desiredBank = clamp(yawErr * 1.9, -1.15, 1.15);
        pitchCmd = clamp(pitchErr * 1.7, -1, 1);
        yawCmd = clamp(yawErr * 1.1, -1, 1);
        rollCmd = clamp((desiredBank - bank) * 1.8, -1, 1);
      }

      const auth = clamp(e.speed / 130, 0.2, 1.15);
      let pRate = (1.35 + e.skill * 0.55) * auth;
      pRate = Math.min(pRate, 17 * 9.81 / Math.max(e.speed, 80));
      const rRate = Math.min((2.6 + e.skill * 0.85) * auth, 4.4);
      const yRate = 0.6 * auth;
      tmpE.set(-pitchCmd * pRate * dt, yawCmd * yRate * dt, -rollCmd * rRate * dt, 'XYZ');
      e.quat.multiply(tmpQ.setFromEuler(tmpE)).normalize();

      /* ---- speed & move ---- */
      e.speed += (desiredSpd - e.speed) * (1 - Math.exp(-dt * 0.9));
      e.speed -= 9.81 * e.fwd.y * dt;
      e.speed = clamp(e.speed, 60, e.maxSpd);
      e.pos.addScaledVector(e.fwd, e.speed * dt);

      /* ---- ground / water collision ---- */
      const gh = Math.max(ctx.world.height(e.pos.x, e.pos.z), 0);
      if (e.pos.y <= gh + 4) { e.damage(999, e.pos.x, e.pos.y, e.pos.z); continue; }

      /* ---- weapons ---- */
      if (playerAlive) {
        tmpV.copy(player.pos).sub(e.pos);
        const dist = tmpV.length();
        tmpV.normalize();
        const ang = Math.acos(clamp(e.fwd.dot(tmpV), -1, 1));

        // cannon burst
        e.gunCd -= dt;
        if (e.burst > 0) {
          e.burstT -= dt;
          if (e.burstT <= 0) {
            e.burstT = 0.085;
            e.burst--;
            ctx.weapons.enemyBullet(e, player);
          }
        } else if (dist < 1400 && ang < 0.05 + (1 - e.skill) * 0.035 && e.gunCd <= 0) {
          e.burst = 6;
          e.gunCd = 1.7 + Math.random() * 1.4 - e.skill * 0.6;
        }

        // missile lock & launch
        e.mslCd -= dt;
        if (dist > 850 && dist < 4300 && ang < 0.3 && e.mslCd <= 0) {
          e.lockT += dt * (0.75 + e.skill * 0.55);
          if (e.lockT > 1.55 && e.missiles > 0) {
            ctx.weapons.enemyFireMissile(e, player);
            e.lockT = -1;
            e.mslCd = 7.5 - e.skill * 2.5;
          }
        } else {
          e.lockT = Math.max(-2, e.lockT - dt);
        }

        // ram check
        if (dist < 22) {
          e.damage(999, e.pos.x, e.pos.y, e.pos.z);
          player.damage(120);
          continue;
        }
      }

      /* ---- damage smoke ---- */
      if (e.hp < e.maxHp * 0.45) {
        e.smokeT -= dt;
        if (e.smokeT <= 0) {
          e.smokeT = 0.085;
          tmpV.copy(e.pos).addScaledVector(e.fwd, -5);
          fx.smoke.spawn(tmpV.x, tmpV.y, tmpV.z,
            (Math.random() - 0.5) * 3, 1.5, (Math.random() - 0.5) * 3,
            1.5 + Math.random(), 3, 16, 0.5, 0.14, 0.13, 0.13);
        }
      }

      /* ---- flame flicker ---- */
      const fl = 0.55 + Math.random() * 0.25;
      for (let f = 0; f < e.flames.length; f++) {
        e.flames[f].scale.z = fl * (f % 2 ? 0.75 : 1);
      }
    }
    // reap dead
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].dead) { this.scene.remove(list[i].group); list.splice(i, 1); }
    }
  }

  _playerBehind(e, player) {
    tmpV.copy(player.pos).sub(e.pos).normalize();
    return e.fwd.dot(tmpV) < -0.15; // player is in rear hemisphere of enemy
  }

  _dropFlares(e) {
    const R = Math.random;
    for (let i = 0; i < 8; i++) {
      fx.fire.spawn(
        e.pos.x - e.fwd.x * 3, e.pos.y - 1, e.pos.z - e.fwd.z * 3,
        -e.fwd.x * (22 + R() * 20) + (R() - 0.5) * 14,
        -4 - R() * 8,
        -e.fwd.z * (22 + R() * 20) + (R() - 0.5) * 14,
        1.2 + R() * 0.4, 1.5, 0.5, 1, 1, 0.9, 0.58);
    }
    // decoy player's missiles aimed at this enemy
    if (ctx.weapons) {
      for (const m of ctx.weapons.missiles) {
        if (m.fromPlayer && m.target === e && !m.decoyed && Math.random() < 0.7) m.decoyed = true;
      }
    }
  }

  clear() {
    for (const e of this.list) this.scene.remove(e.group);
    this.list.length = 0;
  }
}
