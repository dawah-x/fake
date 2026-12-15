// FALCON STRIKE — shared simplified aerodynamics flight model (6-DOF-ish)
// Forces: lift (perpendicular to velocity), drag (CD0 + k·CL²), side force, thrust, gravity.
// Moments: control power × dynamic pressure, static stability, damping, dihedral & adverse-yaw coupling.
// FBW protections: G-limiter, α-limiter, auto-trim → feels like a modern fly-by-wire fighter.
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

    // --- angular dynamics (rad/s² at normalized q̄ = 1) ---
    this.pitchCtrl = opts.pitchCtrl ?? 14;
    this.pitchDamp = opts.pitchDamp ?? 10;
    this.pitchStatic = opts.pitchStatic ?? 9;   // +α → nose-down (stable)
    this.rollCtrl = opts.rollCtrl ?? 30;
    this.rollDamp = opts.rollDamp ?? 7;
    this.yawCtrl = opts.yawCtrl ?? 6;
    this.yawDamp = opts.yawDamp ?? 6;
    this.yawStatic = opts.yawStatic ?? 7;      // +β → nose-right (weathervane)
    this.adverseYaw = opts.adverseYaw ?? 0.7;  // roll → yaw coupling
    this.dihedral = opts.dihedral ?? 1.1;      // β → roll coupling

    // --- FBW limits ---
    this.gLimit = opts.gLimit ?? 9.5;
    this.alphaLimit = opts.alphaLimit ?? 0.25;

    // --- state ---
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.quat = new THREE.Quaternion();
    this.rates = new THREE.Vector3(); // body rates: x = pitch, y = yaw, z = roll

    // --- telemetry ---
    this.speed = 0; this.mach = 0;
    this.aoa = 0; this.sideslip = 0;
    this.gLoad = 1; this.qbar = 0;
    this.stalled = false; this.throttle = 0.75; this.ab = false;

    this.fwd = new THREE.Vector3(0, 0, 1);
    this.right = new THREE.Vector3(1, 0, 0);
    this.up = new THREE.Vector3(0, 1, 0);
  }

  basis() {
    this.fwd.set(0, 0, 1).applyQuaternion(this.quat);
    this.right.set(1, 0, 0).applyQuaternion(this.quat);
    this.up.set(0, 1, 0).applyQuaternion(this.quat);
  }

  /**
   * ctrl: { pitch, roll, yaw ∈ [-1,1], throttle ∈ [0,1] (target), ab: bool, brake: bool }
   * opts: { time, turbulence: bool, thrustScale: number }
   */
  step(dt, ctrl, opts = {}) {
    dt = clamp(dt, 0, 0.05);
    this.basis();
    const fwd = this.fwd, right = this.right, up = this.up;

    const alt = Math.max(this.pos.y, 0);
    const rho = 1.225 * Math.exp(-alt / 8500);
    const V = this.vel.length();
    this.speed = V;
    const aSound = Math.max(280, 340 - alt * 0.0041);
    this.mach = V / aSound;

    // velocity in body frame
    _q.copy(this.quat).invert();
    _vb.copy(this.vel).applyQuaternion(_q);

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
    this.stalled = aA > aS;
    let CD = this.CD0 + this.kInd * CL * CL;
    if (ctrl.brake) CD += 0.07;
    // deep stall / tumbling: flat-plate drag
    const tumbling = V > 6 && tailwind <= 0.5;
    if (tumbling) CD += 0.6;

    const L = this.qbar * this.S * CL;
    const D = this.qbar * this.S * CD;
    const Y = -this.qbar * this.S * 0.8 * beta; // side force along body right

    /* ---------- forces ---------- */
    const F = _F.set(0, 0, 0);
    if (V > 1) {
      _vd.copy(this.vel).divideScalar(V);
      // lift ⟂ velocity, inside body symmetry plane: velocity × right
      _ld.crossVectors(_vd, right);
      const lm = _ld.length();
      if (lm > 1e-4) { _ld.divideScalar(lm); F.addScaledVector(_ld, L); }
      F.addScaledVector(_vd, -D);
    }
    F.addScaledVector(right, Y);

    // thrust (jet engines lose thrust with air density)
    const targetThr = clamp(ctrl.throttle ?? 0.75, 0, 1);
    this.throttle += clamp(targetThr - this.throttle, -0.9 * dt, 0.7 * dt);
    this.ab = !!ctrl.ab && this.throttle > 0.5;
    let thrust = this.throttle * this.maxThrustMil;
    if (this.ab) thrust += (this.maxThrustAb - this.maxThrustMil) * Math.min(1, (this.throttle - 0.5) * 4);
    thrust *= Math.pow(rho / 1.225, 0.65);
    if (opts.thrustScale !== undefined) thrust *= opts.thrustScale;
    F.addScaledVector(fwd, thrust);

    // gravity
    F.y -= this.mass * 9.81;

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
    _sf.y += this.mass * 9.81; // remove gravity → accelerometer reads specific force
    const n = _sf.dot(up) / (this.mass * 9.81);
    this.gLoad += (n - this.gLoad) * Math.min(1, dt * 10);

    /* ---------- translational integration ---------- */
    _acc.copy(F).divideScalar(this.mass);
    this.vel.addScaledVector(_acc, dt);
    this.pos.addScaledVector(this.vel, dt);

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
    // trim α = W / (q̄·S·CLα) — the angle of attack that exactly carries weight
    if (Math.abs(ctrl.pitch ?? 0) < 0.12) {
      const qFloor = Math.max(this.qbar, 300);
      const aoaTrim = clamp((this.mass * 9.81) / (qFloor * this.S * this.CLalpha), 0.004, 0.21);
      const trim = clamp((aoaTrim - aoa) * 3.5, -0.5, 0.5);
      pitchCmd = clamp(pitchCmd + trim, -1, 1);
    }

    const r = this.rates;
    const ax = (-pitchCmd * this.pitchCtrl
      + aoa * this.pitchStatic
      - r.x * this.pitchDamp) * qs;
    const ay = (yawCmd * this.yawCtrl
      + beta * this.yawStatic
      - r.y * this.yawDamp
      - rollCmd * this.adverseYaw) * qs;
    const az = (-rollCmd * this.rollCtrl
      + beta * this.dihedral
      - r.z * this.rollDamp) * qs;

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
