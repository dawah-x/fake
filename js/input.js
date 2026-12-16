// FALCON STRIKE — flight input core (pure logic, no DOM → unit-testable)
//
// Problems with the old scheme (absolute cursor position = stick):
//   • mouse started at (0,0) → permanent full-deflection bias until moved
//   • cursor pinned to a screen edge (or left the window) → stuck input
//   • clicking UI left the cursor off-center → wrong deflection on resume
//
// New scheme: mouse DELTAS accumulate into a virtual stick that
// auto-centres (self-centering stick, like a real aircraft), so input
// ALWAYS returns to neutral on its own. Keyboard axes slew toward their
// target instead of snapping to full deflection (analog feel).

export const STICK_SENS = 0.0038;  // stick units per pixel of mouse travel
export const STICK_CENTER = 0.6;   // units/s auto-return to neutral
export const KEY_SLEW = 4.0;       // units/s keyboard ramp (full in 0.25 s)
export const DEADZONE = 0.05;      // stick/keyboard resting deadzone
export const SPIKE_LIMIT = 250;    // px per event — ignores pointer-lock jumps

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const dz = v => (Math.abs(v) < DEADZONE ? 0 : v);
function slew(cur, tgt, dt) {
  const d = tgt - cur;
  const step = KEY_SLEW * dt;
  return Math.abs(d) <= step ? tgt : cur + Math.sign(d) * step;
}
function toward(cur, target, maxStep) {
  const d = target - cur;
  return Math.abs(d) <= maxStep ? target : cur + Math.sign(d) * maxStep;
}

export function createInputState() {
  return { stickX: 0, stickY: 0, kPitch: 0, kRoll: 0, kYaw: 0, sens: STICK_SENS };
}

/** feed one mousemove (delta px; spikes clamped — pointer lock can jump) */
export function applyMouseMovement(st, dx, dy) {
  if (!isFinite(dx) || !isFinite(dy)) return;
  dx = clamp(dx, -SPIKE_LIMIT, SPIKE_LIMIT);
  dy = clamp(dy, -SPIKE_LIMIT, SPIKE_LIMIT);
  st.stickX = clamp(st.stickX + dx * st.sens, -1, 1);
  st.stickY = clamp(st.stickY + dy * st.sens, -1, 1);
}

export function resetStick(st) {
  st.stickX = 0;
  st.stickY = 0;
  st.kPitch = 0; st.kRoll = 0; st.kYaw = 0;
}

/**
 * Build the per-frame control object.
 * keys: Set of KeyboardEvent.code, mouseDown: bool, dt: seconds.
 * Returns: pitch(+ nose up), roll(+ right), yaw(+ right), ab, brake, gun, lookX, lookY
 */
export function buildInput(st, keys, dt, mouseDown, out = {}) {
  /* keyboard → slewed analog axes */
  const kp = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) -
             (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
  const kr = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) -
             (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
  const ky = (keys.has('KeyE') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0);
  st.kPitch = slew(st.kPitch, kp, dt);
  st.kRoll = slew(st.kRoll, kr, dt);
  st.kYaw = slew(st.kYaw, ky, dt);

  /* self-centering virtual stick */
  const c = STICK_CENTER * dt;
  st.stickX = toward(st.stickX, 0, c);
  st.stickY = toward(st.stickY, 0, c);
  const sx = dz(st.stickX);
  const sy = dz(st.stickY);

  out.pitch = clamp(st.kPitch - sy, -1, 1); // mouse up (−Y) → nose up
  out.roll = clamp(st.kRoll + sx, -1, 1);   // mouse right → roll right
  out.yaw = clamp(st.kYaw, -1, 1);
  out.ab = keys.has('ShiftLeft') || keys.has('ShiftRight');
  out.brake = keys.has('KeyZ');
  out.gun = keys.has('Space') || !!mouseDown;
  out.lookX = sx;
  out.lookY = sy;
  return out;
}
