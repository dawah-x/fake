// Physics unit tests for FlightModel
const REPO = '/home/user/fake';
const { FlightModel } = await import(`${REPO}/js/flight.js`);
const THREE = await import(`${REPO}/vendor/three.module.js`);

let fails = 0;
const check = (name, cond, extra = '') => {
  if (cond) console.log('PASS', name, extra);
  else { fails++; console.log('FAIL', name, extra); }
};
const dt = 1 / 60;
const NEUTRAL = { pitch: 0, roll: 0, yaw: 0, throttle: 0.75, ab: false, brake: false };

function makeFM(alt = 2000, speed = 280) {
  const fm = new FlightModel();
  fm.pos.set(0, alt, 0);
  fm.vel.set(0, 0, speed);
  fm.basis();
  return fm;
}
function run(fm, ctrl, seconds, opts = {}) {
  const n = Math.round(seconds / dt);
  for (let i = 0; i < n; i++) fm.step(dt, ctrl, { time: i * dt, ...opts });
}

/* 1. hands-off trim: level flight should hold altitude & speed */
{
  const fm = makeFM();
  run(fm, NEUTRAL, 20);
  const dAlt = fm.pos.y - 2000;
  check('hands-off altitude hold', Math.abs(dAlt) < 250, `Δalt=${dAlt.toFixed(0)}m`);
  check('hands-off speed in cruise band', fm.speed > 180 && fm.speed < 360, `V=${fm.speed.toFixed(0)} m/s`);
  check('trim aoa positive & small', fm.aoa > 0.005 && fm.aoa < 0.16, `α=${(fm.aoa * 57.3).toFixed(1)}°`);
  check('no NaN after trim', isFinite(fm.pos.x + fm.pos.y + fm.pos.z + fm.speed));
}

/* 2. pull → climb with G, speed bleeds (track PEAK G — limiter engages mid-pull) */
{
  const fm = makeFM();
  run(fm, NEUTRAL, 3);
  const alt0 = fm.pos.y, spd0 = fm.speed;
  let peakG = 0;
  for (let i = 0; i < 60 * 8; i++) {
    fm.step(dt, { ...NEUTRAL, pitch: 1 }, { time: i * dt });
    peakG = Math.max(peakG, fm.gLoad);
  }
  check('pull climbs', fm.pos.y > alt0 + 400, `Δalt=${(fm.pos.y - alt0).toFixed(0)}m`);
  check('peak G reaches combat range', peakG > 6 && peakG < 11.5, `peak=${peakG.toFixed(1)}`);
  check('G-limiter caps near 9.5', peakG <= 11.5, `peak=${peakG.toFixed(1)}`);
  check('speed bleeds in climb', fm.speed < spd0 - 30, `${spd0.toFixed(0)} → ${fm.speed.toFixed(0)}`);
}

/* 3. roll performance */
{
  const fm = makeFM();
  run(fm, NEUTRAL, 3);
  let maxRoll = 0;
  for (let i = 0; i < 180; i++) {
    fm.step(dt, { ...NEUTRAL, roll: 1 }, { time: i * dt });
    maxRoll = Math.max(maxRoll, Math.abs(fm.rates.z));
  }
  check('roll rate ≥ 120°/s at combat speed', maxRoll > 2.1, `${(maxRoll * 57.3).toFixed(0)}°/s`);
}

/* 4. stall: idle + pull → departs; recovery with throttle */
{
  const fm = makeFM(3000, 240);
  fm.throttle = 0;
  let sawStall = false;
  for (let i = 0; i < 60 * 25 && !sawStall; i++) {
    fm.step(dt, { pitch: 1, roll: 0, yaw: 0, throttle: 0, ab: false, brake: false }, { time: i * dt });
    if (fm.stalled) sawStall = true;
  }
  check('stall occurs at idle + full pull', sawStall, `V=${fm.speed.toFixed(0)} α=${(fm.aoa * 57.3).toFixed(0)}°`);
  // recovery: neutral + full throttle
  let recovered = false;
  for (let i = 0; i < 60 * 20 && !recovered; i++) {
    fm.step(dt, { ...NEUTRAL, throttle: 1, ab: true }, { time: 100 + i * dt });
    if (!fm.stalled && fm.speed > 120 && fm.gLoad < 6) recovered = true;
  }
  check('recovers from stall with power', recovered && !fm.stalled,
    `V=${fm.speed.toFixed(0)} α=${(fm.aoa * 57.3).toFixed(1)}° n=${fm.gLoad.toFixed(1)}`);
}

/* 5. afterburner top speed (low altitude) */
{
  const fm = makeFM(800, 250);
  run(fm, { ...NEUTRAL, throttle: 1, ab: true }, 60);
  check('AB top speed > 380 m/s at 800m', fm.speed > 380, `V=${fm.speed.toFixed(0)} M=${fm.mach.toFixed(2)}`);
}

/* 6. military cruise settles 200–340 */
{
  const fm = makeFM(3000, 200);
  run(fm, NEUTRAL, 45);
  check('mil cruise 200–340 m/s', fm.speed > 200 && fm.speed < 340, `V=${fm.speed.toFixed(0)}`);
}

/* 7. dive with forward stick then release accelerates (gravity + shallow trim) */
{
  const fm = makeFM(4000, 260);
  fm.quat.setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.5); // nose down 29°
  fm.basis();
  const v0 = fm.vel.length();
  for (let i = 0; i < 60 * 10; i++) {
    const t = i * dt;
    const c = { pitch: t < 2 ? -0.5 : 0, roll: 0, yaw: 0, throttle: 0.2, ab: false, brake: false };
    fm.step(dt, c, { time: t });
  }
  check('dive then release gains speed', fm.speed > v0 + 25, `${v0.toFixed(0)} → ${fm.speed.toFixed(0)}`);
}

/* 8. random abuse: no NaN, no explosion */
{
  const fm = makeFM(1500, 220);
  let bad = 0;
  for (let i = 0; i < 60 * 90; i++) {
    const c = {
      pitch: Math.sin(i * 0.11) + (Math.random() - 0.5),
      roll: Math.cos(i * 0.07) + (Math.random() - 0.5),
      yaw: Math.sin(i * 0.05) * 0.5,
      throttle: i % 600 < 300 ? 1 : 0.2,
      ab: i % 900 < 400, brake: i % 1500 > 1400,
    };
    fm.step(dt, c, { time: i * dt, turbulence: true });
    if (!isFinite(fm.pos.x + fm.pos.y + fm.pos.z + fm.vel.x + fm.vel.y + fm.vel.z + fm.quat.x + fm.quat.w)) bad++;
  }
  check('90s of random abuse stays finite', bad === 0, `bad=${bad} alt=${fm.pos.y.toFixed(0)} V=${fm.speed.toFixed(0)}`);
}

/* 9. sideslip / yaw authority */
{
  const fm = makeFM();
  run(fm, NEUTRAL, 3);
  const yaw0 = fm.quat.clone();
  run(fm, { ...NEUTRAL, yaw: 1 }, 2);
  check('rudder yaws nose', yaw0.angleTo(fm.quat) > 0.1, `Δ=${yaw0.angleTo(fm.quat).toFixed(2)} rad`);
}

/* 10. terminal roll rate sane (≈150–350 °/s) */
{
  const fm = makeFM(1000, 300);
  run(fm, NEUTRAL, 3);
  let rate = 0;
  for (let i = 0; i < 300; i++) { fm.step(dt, { ...NEUTRAL, roll: 1 }, {}); rate = Math.abs(fm.rates.z); }
  const deg = rate * 57.3;
  check('terminal roll 150–350 °/s', deg > 150 && deg < 350, `${deg.toFixed(0)}°/s`);
}

/* 11. ground effect: near the surface lift rises vs free air */
{
  const near = makeFM(500, 220);
  const free = makeFM(500, 220);
  // hold a constant 8 m AGL while the trim settles (groundH tracks the jet)
  for (let i = 0; i < 180; i++) {
    near.step(dt, { ...NEUTRAL }, { time: i * dt, groundH: near.pos.y - 8 });
  }
  run(free, NEUTRAL, 3);
  check('ground effect raises lift', near.gLoad > free.gLoad + 0.05,
    `n_near=${near.gLoad.toFixed(3)} n_free=${free.gLoad.toFixed(3)} ge=${near.groundEffect.toFixed(2)}`);
}

/* 12. transonic wave drag: M1 drag > subsonic drag */
{
  const m1 = makeFM(0, 343);
  const sub = makeFM(0, 240);
  m1.step(dt, { ...NEUTRAL, throttle: 0.3 }, { time: 0 });
  sub.step(dt, { ...NEUTRAL, throttle: 0.3 }, { time: 0 });
  check('transonic wave drag > subsonic', m1.cd > sub.cd + 0.008,
    `cd_M1=${m1.cd.toFixed(3)} cd_M0.7=${sub.cd.toFixed(3)} M=${m1.mach.toFixed(2)}`);
}

/* 13. fuel: AB burns much faster; empty tanks = engine out */
{
  const ab = makeFM(3000, 260);
  const f0 = ab.fuel;
  run(ab, { ...NEUTRAL, throttle: 1, ab: true }, 10);
  const abBurn = f0 - ab.fuel;
  const mil = makeFM(3000, 260);
  const f1 = mil.fuel;
  run(mil, { ...NEUTRAL, throttle: 0.6 }, 10);
  const milBurn = f1 - mil.fuel;
  check('AB burns ≫ mil fuel', abBurn > milBurn * 2.5,
    `AB=${abBurn.toFixed(1)}kg vs mil=${milBurn.toFixed(1)}kg per 10s`);

  const dead = makeFM(3000, 300);
  dead.fuel = 0;
  run(dead, { ...NEUTRAL, throttle: 1, ab: true }, 10);
  check('zero fuel → engine out decelerates', dead.speed < 285,
    `V=${dead.speed.toFixed(0)} thr=${dead.throttle.toFixed(2)}`);
}

/* 14. throttle spool: gradual spool-up, not instant */
{
  const fm = makeFM(3000, 260);
  fm.throttle = 0.2;
  run(fm, { ...NEUTRAL, throttle: 1 }, 0.5);
  check('throttle spools up gradually', fm.throttle > 0.25 && fm.throttle < 0.5, `thr=${fm.throttle.toFixed(2)}`);
  run(fm, { ...NEUTRAL, throttle: 1 }, 3);
  check('throttle reaches full after spool', fm.throttle > 0.95, `thr=${fm.throttle.toFixed(2)}`);
}

/* 15. landing gear adds drag */
{
  const up = makeFM(1000, 250);
  const dn = makeFM(1000, 250);
  up.step(dt, { ...NEUTRAL, gear: false }, { time: 0 });
  dn.step(dt, { ...NEUTRAL, gear: true }, { time: 0 });
  check('gear down adds drag', dn.cd > up.cd + 0.01, `Δcd=${(dn.cd - up.cd).toFixed(3)}`);
}

/* 16. takeoff run: roll, rotate, lift off the runway */
{
  const fm = makeFM(0, 70);
  fm.pos.y = 0;
  fm.vel.set(0, 0, 70);
  fm.quat.identity();
  fm.basis();
  fm.onGround = true;
  let liftoffT = -1, yDuring = 1e9;
  for (let i = 0; i < 60 * 30 && liftoffT < 0; i++) {
    fm.step(dt, {
      pitch: i > 45 ? 1 : 0, roll: 0, yaw: 0,
      throttle: 1, ab: true, brake: false, gear: true,
    }, { time: i * dt, groundH: 0 });
    if (fm.onGround) yDuring = Math.min(yDuring, fm.pos.y);
    else liftoffT = i * dt;
  }
  check('takeoff run rotates & lifts off', liftoffT > 0 && fm.pos.y > 0.3,
    `t=${liftoffT.toFixed(1)}s y=${fm.pos.y.toFixed(1)} V=${fm.speed.toFixed(0)}`);
  check('wheels never sink through runway', yDuring >= -0.01, `minY=${yDuring.toFixed(3)}`);
  check('climbing after liftoff', fm.vel.y > 0.5, `vy=${fm.vel.y.toFixed(1)}`);
}

/* 17. wind: aero uses air-relative velocity — ground speed ≠ airspeed */
{
  const tail = makeFM(2000, 260);
  run(tail, NEUTRAL, 8, { wind: { x: 0, y: 0, z: 10 } }); // 10 m/s tailwind
  check('tailwind: ground speed exceeds airspeed',
    tail.groundSpeed > tail.speed + 4,
    `gs=${tail.groundSpeed.toFixed(1)} as=${tail.speed.toFixed(1)}`);

  const cross = makeFM(2000, 260);
  run(cross, NEUTRAL, 12, { wind: { x: 8, y: 0, z: 0 } }); // crosswind toward +X
  check('crosswind: weathervane crabs into the wind',
    cross.fwd.x < -0.005, `fwd.x=${cross.fwd.x.toFixed(4)}`);
}

/* 18. fuel mass: the jet lightens as tanks drain → better acceleration */
{
  const heavy = makeFM(3000, 260);           // full tanks (1600 kg)
  const light = makeFM(3000, 260);
  light.fuel = 120;                          // nearly empty but not flameout
  run(heavy, { ...NEUTRAL, throttle: 1, ab: true }, 10);
  run(light, { ...NEUTRAL, throttle: 1, ab: true }, 10);
  check('light jet out-accelerates heavy jet',
    light.speed > heavy.speed + 1,
    `light=${light.speed.toFixed(1)} heavy=${heavy.speed.toFixed(1)} effMass=${light.effMass.toFixed(0)}`);
}

console.log('\n' + (fails === 0 ? '✅ FLIGHT TESTS PASSED' : `❌ ${fails} FAILED`));
process.exit(fails ? 1 : 0);
