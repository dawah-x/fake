// Input core tests for js/input.js (pure logic — no DOM needed)
const REPO = '/home/user/fake';
const {
  createInputState, applyMouseMovement, buildInput, resetStick, setMouseFly,
} = await import(`${REPO}/js/input.js`);

let fails = 0;
const check = (name, cond, extra = '') => {
  if (cond) console.log('PASS', name, extra);
  else { fails++; console.log('FAIL', name, extra); }
};
const dt = 1 / 60;
const keys = (...codes) => new Set(codes);

function run(st, ks, frames = 1, mouseDown = false) {
  const out = {};
  for (let i = 0; i < frames; i++) buildInput(st, ks, dt, mouseDown, out);
  return out;
}

/* 1. fresh state is perfectly neutral — the old (0,0)-cursor bias is gone */
{
  const st = createInputState();
  const o = run(st, keys());
  check('fresh input is neutral (no cursor bias)',
    o.pitch === 0 && o.roll === 0 && o.yaw === 0,
    `pitch=${o.pitch} roll=${o.roll} yaw=${o.yaw}`);
}

/* 2. mouse right → roll right; mouse up → nose up (mouse-flight ON) */
{
  const st = createInputState({ mouseFly: true });
  applyMouseMovement(st, 300, 0);
  const o = run(st, keys());
  check('mouse right rolls right', o.roll > 0.5, `roll=${o.roll.toFixed(2)}`);

  const st2 = createInputState({ mouseFly: true });
  applyMouseMovement(st2, 0, -300);
  const o2 = run(st2, keys());
  check('mouse up pitches nose up', o2.pitch > 0.5, `pitch=${o2.pitch.toFixed(2)}`);
}

/* 3. self-centring: deflection returns to neutral on its own */
{
  const st = createInputState({ mouseFly: true });
  applyMouseMovement(st, 400, -400); // hard flick both axes
  const held = run(st, keys());
  check('flick produces deflection', Math.abs(held.roll) > 0.5 && Math.abs(held.pitch) > 0.5,
    `p=${held.pitch.toFixed(2)} r=${held.roll.toFixed(2)}`);
  const o = run(st, keys(), 60 * 3); // 3 s hands-off
  check('stick self-centres within 3 s', o.pitch === 0 && o.roll === 0,
    `pitch=${o.pitch.toFixed(3)} roll=${o.roll.toFixed(3)}`);
}

/* 4. spike guard: absurd deltas clamp, never poison state */
{
  const st = createInputState({ mouseFly: true });
  applyMouseMovement(st, 99999, -99999);
  const o = run(st, keys());
  check('mouse spikes clamp to full-but-finite deflection',
    o.roll > 0.9 && o.pitch > 0.9 && isFinite(o.pitch + o.roll),
    `p=${o.pitch.toFixed(2)} r=${o.roll.toFixed(2)}`);
  applyMouseMovement(st, NaN, Infinity);
  const o2 = run(st, keys());
  check('non-finite mouse input ignored', isFinite(o2.pitch + o2.roll + st.stickX + st.stickY));
}

/* 5. keyboard slews (analog feel) instead of snapping */
{
  const st = createInputState();
  const o1 = run(st, keys('KeyW'), 1);
  check('keyboard ramps up gradually', o1.pitch > 0 && o1.pitch < 0.2, `frame1=${o1.pitch.toFixed(3)}`);
  const o2 = run(st, keys('KeyW'), 45);
  check('keyboard reaches full deflection', Math.abs(o2.pitch - 1) < 1e-9, `pitch=${o2.pitch.toFixed(3)}`);
  const o3 = run(st, keys(), 6); // release — smooth return, not a snap
  check('release slews back toward neutral', o3.pitch > 0.4 && o3.pitch < 0.9, `pitch=${o3.pitch.toFixed(3)}`);
  const o4 = run(st, keys(), 40);
  check('released key ends at neutral', o4.pitch === 0, `pitch=${o4.pitch}`);
}

/* 6. key conventions: W/S pitch, A/D roll, Q/E rudder */
{
  const st = createInputState();
  check('KeyS pitches nose down', run(st, keys('KeyS'), 30).pitch < -0.9);
  check('KeyA rolls left', run(st, keys('KeyA'), 30).roll < -0.9);
  check('KeyD rolls right', run(st, keys('KeyD'), 30).roll > 0.9);
  check('KeyE yaws right', run(st, keys('KeyE'), 30).yaw > 0.9);
  check('KeyQ yaws left', run(st, keys('KeyQ'), 30).yaw < -0.9);
  check('arrow keys work like WASD', run(createInputState(), keys('ArrowUp', 'ArrowRight'), 30).pitch > 0.9);
}

/* 7. deadzone kills micro-jitter */
{
  const st = createInputState({ mouseFly: true });
  applyMouseMovement(st, 8, 0); // tiny nudge → below deadzone
  const o = run(st, keys());
  check('micro-nudge sits in deadzone', o.roll === 0 && o.pitch === 0, `roll=${o.roll}`);
}

/* 8. buttons & switches */
{
  const st = createInputState();
  check('Space fires gun', run(st, keys('Space')).gun === true);
  check('mouse button fires gun', run(createInputState(), keys(), 1, true).gun === true);
  check('no input → no gun', run(createInputState(), keys()).gun === false);
  check('Shift = afterburner', run(st, keys('ShiftLeft')).ab === true);
  check('Z = airbrake', run(st, keys('KeyZ')).brake === true);
}

/* 9. combining keyboard + mouse stays clamped and finite */
{
  const st = createInputState({ mouseFly: true });
  applyMouseMovement(st, -400, 400);
  const o = run(st, keys('KeyW', 'KeyD'), 30);
  check('combined inputs clamp to [-1,1] and stay finite',
    o.pitch >= -1 && o.pitch <= 1 && o.roll >= -1 && o.roll <= 1 &&
    isFinite(o.pitch + o.roll + o.yaw + o.lookX + o.lookY),
    `p=${o.pitch.toFixed(2)} r=${o.roll.toFixed(2)}`);
}

/* 10. resetStick clears everything (menu → game start) */
{
  const st = createInputState({ mouseFly: true });
  applyMouseMovement(st, 400, -400);
  run(st, keys('KeyW', 'KeyD', 'KeyE'), 20);
  resetStick(st);
  const o = run(st, keys());
  check('resetStick returns to neutral',
    o.pitch === 0 && o.roll === 0 && o.yaw === 0 && st.stickX === 0 && st.stickY === 0);
}

/* 11. DEFAULT is WASD-only: the mouse never flies the plane */
{
  const st = createInputState(); // no opts → mouseFly false
  applyMouseMovement(st, 400, -400);
  const o = run(st, keys());
  check('default: mouse never rolls or pitches the plane',
    o.roll === 0 && o.pitch === 0, `roll=${o.roll} pitch=${o.pitch}`);
  check('default: mouse still drives the cockpit look',
    Math.abs(o.lookX) > 0.5 && Math.abs(o.lookY) > 0.5,
    `lookX=${o.lookX.toFixed(2)} lookY=${o.lookY.toFixed(2)}`);
  const o2 = run(st, keys(), 60 * 2);
  check('head-look self-centres within 2 s', o2.lookX === 0 && o2.lookY === 0,
    `lookX=${o2.lookX}`);

  setMouseFly(st, true);
  applyMouseMovement(st, 300, 0);
  const o3 = run(st, keys());
  check('toggle ON engages the mouse stick', o3.roll > 0.5, `roll=${o3.roll.toFixed(2)}`);
  setMouseFly(st, false);
  const o4 = run(st, keys());
  check('toggle OFF drops the stick immediately', o4.roll === 0 && o4.pitch === 0);
}

console.log('\n' + (fails === 0 ? '✅ INPUT TESTS PASSED' : `❌ ${fails} FAILED`));
process.exit(fails ? 1 : 0);
