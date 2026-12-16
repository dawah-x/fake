// FALCON STRIKE — shared simplified aerodynamics flight model (6-DOF-ish)
// Forces: lift (perp. to velocity, with ground effect), drag (CD0 + k·CL² + wave drag),
//         side force, thrust (spool lag, fuel flow), gravity.
// Moments: control power × q̄, static stability, damping, dihedral & adverse-yaw,
//          mach tuck, transonic/pre-stall buffet, ground steering & rollout.
// FBW protections: G-limiter, α-limiter, auto-trim → modern fly-by-wire feel.
import * as THREE from 'three';

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

function hnoise(i, seed) {
  const s = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1; // -1..1
}
function smoothNoise(t, seed) {
  const i = Math.floor(t), f = t - i;
  const u = f * f * (3 - 2 * f);
  return hnoise(i, seed) + (hnoise(i + 1, seed) - hnoise(i, seed)) * u;
}

const QBAR_REF = 39200; // 0.5 · ρ₀ · 280²  — normalized dynamic pressure reference

// module-level scratch (single-threaded)
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _vb = new THREE.Vector3();
const _vd = new THREE.Vector3();
const _ld = new THREE.Vector3();
const _F = new THREE.Vector3();
const _sf = new THREE.Vector3();
const _acc = new THREE.Vector3();
const _fwd = new THREE.Vector3(), _right = new THREE.Vector3(), _up = new THREE.Vector3();

export class FlightModel {
  constructor(opts = {}) {
    // --- vehicle parameters (loaded multirole fighter) ---
    this.mass = opts.mass ?? 13500;          // kg
    this.S = opts.S ?? 40;                   // wing area m²
    this.maxThrustMil = opts.maxThrustMil ?? 55000;  // N
    this.maxThrustAb = opts.maxThrustAb ?? 110000;   // N
    this.CD0 = opts.CD0 ?? 0.025;
    this.kInd = opts.kInd ?? 0.085;          // induced drag factor
    this.CLalpha = opts.CLalpha ?? 4.6;      // per rad
    this.alphaStall = opts.alphaStall ?? 0.27;

    // fuel (kg) — AB burns ~3× mil; empty tanks = engine out (glide)
    this.fuelMax = opts.fuelMax ?? 1600;
    this.fuel = this.fuelMax;

    // --- angular dynamics (rad/s² at normalized q̄ = 1) ---
    this.pitchCtrl = opts.pitchCtrl ?? 14;
    this.pitchDamp = opts.pitchDamp ?? 10;
    this.pitchStatic = opts.pitchStatic ?? 9;   // +α → nose-down (stable)
    this.rollCtrl = opts.rollCtrl ?? 30;
    this.rollDamp = opts.rollDamp ?? 7;
    this.yawCtrl = opts.yawCtrl ?? 6;
    this.yawDamp = opts.yawDamp ?? 9;           // yaw damper (suppresses dutch roll)
    this.yawStatic = opts.yawStatic ?? 7;       // +β → nose-right (weathervane)
    this.adverseYaw = opts.adverseYaw ?? 0.7;   // roll → yaw coupling
    this.dihedral = opts.dihedral ?? 1.1;       // β → roll coupling

    // --- FBW limits ---
    this.gLimit = opts.gLimit ?? 9.5;
    this.alphaLimit = opts.alphaLimit ?? 0.25;

    // --- state ---
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.quat = new THREE.Quaternion();
    this.rates = new THREE.Vector3(); // body rates: x = pitch, y = yaw, z = roll
    this.onGround = false;            // wheels down & rolling (game enables on landing)

    // --- telemetry ---
    this.speed = 0; this.mach = 0; this.groundSpeed = 0;
    this.aoa = 0; this.sideslip = 0;
    this.gLoad = 1; this.qbar = 0;
    this.stalled = false; this.throttle = 0.75; this.ab = false;
    this.cd = 0.025; this.cl = 0; this.agl = 9999; this.groundEffect = 0;

    this.fwd = new THREE.Vector3(0, 0, 1);
    this.right = new THREE.Vector3(1, 0, 0);
    this.up = new THREE.Vector3(0, 1, 0);
  }

  basis() {
    this.fwd.set(0, 0, 1).applyQuaternion(this.quat);
    this.right.set(1, 0, 0).applyQuaternion(this.quat);
    this.up.set(0, 1, 0).applyQuaternion(this.quat);
  }

  /** actual mass: lightens as fuel burns (full tanks = mass, empty ≈ −1.6 t) */
  get effMass() { return this.mass - (this.fuelMax - this.fuel); }

  /**
   * ctrl: { pitch, roll, yaw ∈ [-1,1], throttle ∈ [0,1] (target), ab, brake, gear }
   * opts: { time, turbulence: bool, thrustScale: number, groundH: number }
   *        groundH — world height of the surface under the jet (enables ground
   *        effect and, while onGround, rollout friction + steering).
   */
  step(dt, ctrl, opts = {}) {
    dt = clamp(dt, 0, 0.05);
    this.basis();
    const fwd = this.fwd, right = this.right, up = this.up;
    const m = this.effMass; // lightens as fuel burns

    const alt = Math.max(this.pos.y, 0);
    const rho = 1.225 * Math.exp(-alt / 8500);
    const aSound = Math.max(280, 340 - alt * 0.0041);

    /* wind: aero responds to AIR-relative velocity; the ground track
       integrates true velocity — crab angles & drift emerge naturally */
    const wnd = opts.wind;
    const rvx = this.vel.x - (wnd ? wnd.x : 0);
    const rvy = this.vel.y - (wnd ? wnd.y : 0);
    const rvz = this.vel.z - (wnd ? wnd.z : 0);
    const V = Math.sqrt(rvx * rvx + rvy * rvy + rvz * rvz); // true airspeed
    this.speed = V;
    this.groundSpeed = this.vel.length();
    this.mach = V / aSound;

    // ground height under the aircraft (surface for ground effect / rollout)
    const groundH = opts.groundH;
    const agl = groundH !== undefined ? this.pos.y - groundH : 9999;
    this.agl = agl;
    // ground effect: within ~16 m of the surface lift rises & induced drag falls
    const ge = groundH !== undefined && agl < 16 ? clamp(1 - agl / 16, 0, 1) : 0;
    this.groundEffect = ge;

    // air-relative velocity in body frame
    _q.copy(this.quat).invert();
    _vb.set(rvx, rvy, rvz).applyQuaternion(_q);

    let aoa = 0, beta = 0;
    const tailwind = _vb.z; // forward component of airflow
    if (V > 6 && tailwind > 0.5) {
      aoa = Math.atan2(-_vb.y, tailwind);
      beta = Math.atan2(_vb.x, tailwind);
    }
    this.aoa = aoa;
    this.sideslip = beta;
    this.qbar = 0.5 * rho * V * V;
    const qs = clamp(this.qbar / QBAR_REF, 0, 4);

    /* ---------- aerodynamic coefficients ---------- */
    const aS = this.alphaStall;
    const aA = Math.abs(aoa);
    let CL = this.CLalpha * aoa;
    if (aA > aS) {
      const CLs = this.CLalpha * aS;
      const decay = Math.max(0.4, 1 - (aA - aS) * 1.7);
      CL = Math.sign(aoa) * CLs * decay;
    }
    CL *= 1 + 0.28 * ge;                    // ground effect: more lift in cushion
    this.stalled = aA > aS;
    const kEff = this.kInd * (1 - 0.4 * ge); // …and less induced drag
    let CD = this.CD0 + kEff * CL * CL;
    // compressibility: wave-drag rise through the transonic band (peaks at M1,
    // negligible below M0.9 — tight Gaussian so cruise is barely affected).
    // Amplitude tuned so AB still punches through the barrier (test: >380 m/s).
    const wave = Math.exp(-Math.pow((this.mach - 1.0) / 0.07, 2));
    CD += 0.014 * wave;
    if (ctrl.gear) CD += 0.013;             // landing gear drag
    if (ctrl.brake) CD += 0.07;
    // deep stall / tumbling: flat-plate drag
    const tumbling = V > 6 && tailwind <= 0.5;
    if (tumbling) CD += 0.6;
    this.cd = CD; this.cl = CL;

    const L = this.qbar * this.S * CL;
    const D = this.qbar * this.S * CD;
    const Y = -this.qbar * this.S * 0.8 * beta; // side force along body right

    /* ---------- forces ---------- */
    const F = _F.set(0, 0, 0);
    if (V > 1) {
      _vd.set(rvx, rvy, rvz).divideScalar(V);
      // lift ⟂ velocity, inside body symmetry plane: velocity × right
      _ld.crossVectors(_vd, right);
      const lm = _ld.length();
      if (lm > 1e-4) { _ld.divideScalar(lm); F.addScaledVector(_ld, L); }
      F.addScaledVector(_vd, -D);
    }
    F.addScaledVector(right, Y);

    /* ---------- thrust: spool lag + fuel flow ---------- */
    const targetThr = clamp(ctrl.throttle ?? 0.75, 0, 1);
    // real turbofan spool: slower to spool up than down
    this.throttle += clamp(targetThr - this.throttle, -0.6 * dt, 0.42 * dt);
    this.ab = !!ctrl.ab && this.throttle > 0.55 && this.fuel > 0;
    // fuel burn (kg/s): idle floor + throttle-proportional + AB penalty
    const burn = 0.45 + this.throttle * 1.15 + (this.ab ? 2.6 : 0);
    this.fuel = Math.max(0, this.fuel - burn * dt);
    const alive = this.fuel > 0 ? 1 : 0;     // flameout at zero fuel
    let thrust = alive * this.throttle * this.maxThrustMil;
    if (this.ab) thrust += (this.maxThrustAb - this.maxThrustMil) * Math.min(1, (this.throttle - 0.55) * 3.2);
    thrust *= Math.pow(rho / 1.225, 0.65);
    if (opts.thrustScale !== undefined) thrust *= opts.thrustScale;
    F.addScaledVector(fwd, thrust);

    // gravity
    F.y -= m * 9.81;

    /* ---------- turbulence / gusts ---------- */
    if (opts.turbulence) {
      const t = opts.time ?? 0;
      const lowAlt = 0.2 + 0.8 * Math.exp(-alt / 2500); // stronger near ground
      const g = 5.5 * lowAlt;
      F.x += smoothNoise(t * 1.15, 11) * g;
      F.y += smoothNoise(t * 1.65, 22) * g;
      F.z += smoothNoise(t * 0.9, 33) * g * 0.5;
    }

    /* ---------- specific force / G-load ---------- */
    _sf.copy(F);
    _sf.y += m * 9.81; // remove gravity → accelerometer reads specific force
    const n = _sf.dot(up) / (m * 9.81);
    this.gLoad += (n - this.gLoad) * Math.min(1, dt * 10);

    /* ---------- translational integration ---------- */
    _acc.copy(F).divideScalar(m);
    this.vel.addScaledVector(_acc, dt);
    this.pos.addScaledVector(this.vel, dt);

    /* ---------- ground rollout (wheels on deck) ---------- */
    if (this.onGround) {
      if (groundH === undefined) {
        this.onGround = false; // no surface known → airborne again
      } else {
        // contact: don't sink through the surface; zero any sink rate
        if (this.pos.y < groundH) {
          this.pos.y = groundH;
          if (this.vel.y < 0) this.vel.y = 0;
        }
        // rolling friction (+ brakes)
        const hs = Math.hypot(this.vel.x, this.vel.z);
        if (hs > 0.02) {
          const mu = ctrl.brake ? 0.45 : 0.022;
          const dec = mu * 9.81 * dt;
          const k = Math.max(0, 1 - dec / hs);
          this.vel.x *= k; this.vel.z *= k;
        }
        // liftoff: lift takes over once we rise clear of the contact band
        // (must exceed the game's contact offset — jet.js uses floor + 2.6 —
        //  so a climbing jet is never re-captured mid-takeoff)
        if (this.pos.y > groundH + 3.0 && this.vel.y > 0.3) this.onGround = false;
      }
    }

    /* ---------- angular dynamics ---------- */
    let pitchCmd = clamp(ctrl.pitch ?? 0, -1, 1);
    const rollCmd = clamp(ctrl.roll ?? 0, -1, 1);
    const yawCmd = clamp(ctrl.yaw ?? 0, -1, 1);

    // FBW G-limiter (limits positive-G pull only)
    if (n > this.gLimit && pitchCmd > 0) pitchCmd *= Math.max(0, 1 - (n - this.gLimit) * 1.4);
    // FBW α-limiter (prevents departure)
    if (aoa > this.alphaLimit && pitchCmd > 0) pitchCmd *= Math.max(0, 1 - (aoa - this.alphaLimit) * 24);
    if (aoa < -this.alphaLimit && pitchCmd < 0) pitchCmd *= Math.max(0, 1 - (-aoa - this.alphaLimit) * 24);
    // auto-trim: hands-off level flight (like a modern FBW jet)
    // trim α = W / (q̄·S·CLα) — the angle of attack that exactly carries weight.
    // Disabled on the wheels (real jets disarm trim for ground ops).
    if (Math.abs(ctrl.pitch ?? 0) < 0.12 && !this.onGround) {
      const qFloor = Math.max(this.qbar, 300);
      const aoaTrim = clamp((m * 9.81) / (qFloor * this.S * this.CLalpha), 0.004, 0.21);
      const trim = clamp((aoaTrim - aoa) * 3.5, -0.5, 0.5);
      pitchCmd = clamp(pitchCmd + trim, -1, 1);
    }

    const r = this.rates;
    let ax = (-pitchCmd * this.pitchCtrl
      + aoa * this.pitchStatic
      - r.x * this.pitchDamp) * qs;
    // mach tuck: center-of-pressure shift pushes the nose down through M1
    const tuck = 0.5 * clamp((this.mach - 0.9) / 0.35, 0, 1) * qs;
    ax += tuck;
    // ground effect: center of pressure shifts aft → gentle nose-up near the
    // surface (the wheels restrain it on the runway, so only airborne)
    if (!this.onGround) ax -= 0.5 * ge * qs;
    let ay = (yawCmd * this.yawCtrl
      + beta * this.yawStatic
      - r.y * this.yawDamp
      - rollCmd * this.adverseYaw) * qs;
    let az = (-rollCmd * this.rollCtrl
      + beta * this.dihedral
      - r.z * this.rollDamp) * qs;

    /* buffet: transonic airframe shake + pre-stall shaker */
    let buffet = 0;
    const dm = Math.abs(this.mach - 1);
    if (dm < 0.1) buffet += (0.1 - dm) / 0.1 * 0.6;
    if (aA > aS * 0.82 && !this.stalled && V > 30) buffet += 0.55;
    if (buffet > 0) {
      const t = opts.time ?? 0;
      r.x += smoothNoise(t * 21, 77) * buffet * 0.9 * dt;
      r.y += smoothNoise(t * 17, 71) * buffet * 0.55 * dt;
      r.z += smoothNoise(t * 25, 88) * buffet * 0.8 * dt;
    }

    if (opts.turbulence) {
      const t = opts.time ?? 0;
      const lowAlt = 0.2 + 0.8 * Math.exp(-alt / 2500);
      r.x += smoothNoise(t * 2.3, 44) * 0.5 * lowAlt * dt;
      r.y += smoothNoise(t * 2.9, 55) * 0.4 * lowAlt * dt;
      r.z += smoothNoise(t * 3.4, 66) * 0.6 * lowAlt * dt;
    }

    r.x = clamp(r.x + ax * dt, -4, 4);
    r.y = clamp(r.y + ay * dt, -3, 3);
    r.z = clamp(r.z + az * dt, -5, 5);

    /* ---------- ground handling while rolling ---------- */
    if (this.onGround) {
      const hs = Math.hypot(this.vel.x, this.vel.z);
      // nose-wheel steering: rudder steers, authority grows with speed
      const steer = yawCmd * 1.15 * Math.min(hs / 40, 1);
      r.y += (steer - r.y) * Math.min(1, dt * 6);
      // wheels keep the jet level — kill roll rate & any developing bank
      r.z *= Math.max(0, 1 - dt * 9);
      // no nose-over on the wheels
      if (fwd.y < -0.01 && ax > 0) r.x = Math.min(r.x, 0);
      if (r.x > 0) r.x *= Math.max(0, 1 - dt * 4); // damp positive (nose-down) rate
    }

    _e.set(r.x * dt, r.y * dt, r.z * dt, 'XYZ');
    this.quat.multiply(_q.setFromEuler(_e)).normalize();
    this.basis(); // keep fwd/right/up fresh for callers this frame

    /* ---------- NaN safety ---------- */
    if (!isFinite(this.pos.x + this.pos.y + this.pos.z + this.vel.x + this.vel.y + this.vel.z)) {
      this.vel.set(0, 0, 0);
      this.rates.set(0, 0, 0);
      this.pos.y = Math.max(this.pos.y, 500);
      if (!isFinite(this.pos.x)) this.pos.x = 0;
      if (!isFinite(this.pos.z)) this.pos.z = 0;
    }
  }
}

