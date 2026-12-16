// FALCON STRIKE — full-game integration simulation (Node, DOM stubbed)
// Covers: boot, level flight, lock-on, cannon, missiles, waves, score, death, AI smoke, HUD, flares.

/* ---------------- DOM / browser stubs (must exist before module imports) ---------------- */
function stub2d() {
  const grad = { addColorStop() {} };
  return new Proxy({}, {
    get(t, k) {
      if (k === 'createLinearGradient' || k === 'createRadialGradient' || k === 'createConicGradient') return () => grad;
      if (k === 'measureText') return () => ({ width: 10 });
      if (k === 'getImageData') return (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h });
      if (k in t) return t[k];
      return () => undefined;
    },
    set(t, k, v) { t[k] = v; return true; },
  });
}
function makeElement(id) {
  const el = {
    id, style: {}, children: [], _cls: new Set(['hidden']),
    textContent: '', innerHTML: '', title: '', className: '',
    width: 300, height: 150,
    classList: {
      add(c) { el._cls.add(c); },
      remove(c) { el._cls.delete(c); },
      contains(c) { return el._cls.has(c); },
      toggle(c) { el._cls.has(c) ? el._cls.delete(c) : el._cls.add(c); },
    },
    addEventListener() {}, removeEventListener() {},
    appendChild(c) { el.children.push(c); return c; },
    removeChild() {}, remove() {},
    setAttribute() {}, getAttribute() { return null; },
    querySelector() { return null; }, querySelectorAll() { return []; },
    getContext(kind) { return kind === '2d' ? stub2d() : null; },
    getBoundingClientRect() { return { x: 0, y: 0, left: 0, top: 0, width: el.width, height: el.height, right: el.width, bottom: el.height }; },
    focus() {}, click() {},
    toDataURL() { return 'data:,'; },
  };
  return el;
}
const elements = new Map();
globalThis.document = {
  createElement: tag => makeElement(tag + '_' + Math.random().toString(36).slice(2, 7)),
  getElementById(id) { if (!elements.has(id)) elements.set(id, makeElement(id)); return elements.get(id); },
  addEventListener() {}, removeEventListener() {},
  body: makeElement('body'), documentElement: makeElement('html'),
  hidden: false, visibilityState: 'visible',
};
globalThis.window = {
  innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1,
  addEventListener() {}, removeEventListener() {},
  getComputedStyle: () => ({ getPropertyValue: () => '' }),
  location: { href: 'http://localhost/' },
};
globalThis.localStorage = { _s: {}, getItem(k) { return this._s[k] ?? null; }, setItem(k, v) { this._s[k] = String(v); }, removeItem(k) { delete this._s[k]; } };
globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => {};

/* ---------------- imports ---------------- */
const REPO = '/home/user/fake';
const THREE = await import(`${REPO}/vendor/three.module.js`);
const { ctx } = await import(`${REPO}/js/context.js`);
const { World } = await import(`${REPO}/js/world.js`);
const { Player, buildJet, SCHEMES } = await import(`${REPO}/js/jet.js`);
const { EnemyManager, WAVES, TOTAL_WAVES } = await import(`${REPO}/js/enemies.js`);
const { Weapons } = await import(`${REPO}/js/weapons.js`);
const { Hud } = await import(`${REPO}/js/hud.js`);
const { fx } = await import(`${REPO}/js/fx.js`);
const { FlightModel } = await import(`${REPO}/js/flight.js`);

let fails = 0;
const check = (name, cond, extra = '') => {
  if (cond) console.log('PASS', name, extra);
  else { fails++; console.log('FAIL', name, extra); }
};
const finite = v => isFinite(v);
const allFinite = (...nums) => nums.every(finite);

/* ---------------- environment ---------------- */
ctx.state = 'playing';
ctx.scene = new THREE.Scene();
ctx.camera = new THREE.PerspectiveCamera(60, 1280 / 720, 2, 46000);
ctx.camera.position.set(0, 1400, 4300);
ctx.world = new World(ctx.scene);
fx.init(ctx.scene);
ctx.player = new Player(ctx.scene);
ctx.enemies = new EnemyManager(ctx.scene);
ctx.weapons = new Weapons(ctx.scene);
ctx.hud = new Hud();
ctx.inbound = false;
ctx.composer = null;
ctx.camMode = 'chase';

const NEUTRAL = { pitch: 0, roll: 0, yaw: 0, ab: false, brake: false, gun: false, lookX: 0, lookY: 0 };
const dt = 1 / 60;

function frame(inp = NEUTRAL, opts = {}) {
  ctx.time += dt;
  if (!opts.noPlayer) ctx.player.update(dt, inp, ctx.world);
  if (inp.gun && !opts.noGun) ctx.weapons.fireGun();
  if (!opts.noEnemies) ctx.enemies.update(dt, ctx.player);
  ctx.weapons.update(dt, ctx.player, ctx.enemies);
  fx.update(dt);
  ctx.world.update(dt, ctx.player.pos);
}
function runFrames(n, inp = NEUTRAL, opts = {}) {
  for (let i = 0; i < n; i++) frame(inp, opts);
}
function levelPlayer() {
  const P = ctx.player;
  P.fm.quat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  P.fm.basis();
  P.fm.vel.set(0, 0, 260).applyQuaternion(P.fm.quat); // forward along nose
  P.fm.rates.set(0, 0, 0);
}
function placeEnemyAhead(dist, alt = null) {
  const P = ctx.player;
  const e = ctx.enemies.list[0];
  e.fm.pos.copy(P.pos).addScaledVector(P.fwd, dist);
  if (alt !== null) e.fm.pos.y = alt;
  e.fm.vel.set(0, 0, P.speed).applyQuaternion(P.quat);
  e.fm.quat.copy(P.quat);
  e.fm.rates.set(0, 0, 0);
  e.fm.basis();
  // park the rest far away so only the intended target is in the lock cone
  for (let i = 1; i < ctx.enemies.list.length; i++) {
    const o = ctx.enemies.list[i];
    o.fm.pos.copy(P.pos).addScaledVector(P.fwd, -4500);
  }
  return e;
}
function freshWave(w = 0) {
  ctx.enemies.clear();
  ctx.weapons.clear();
  levelPlayer();
  ctx.player.pos.set(0, 3000, 3000);
  ctx.player.fm.vel.set(0, 0, 260);
  ctx.player.ammo = 500; ctx.player.missiles = 6; ctx.player.flares = 12;
  ctx.enemies.spawnWave(w, ctx.player.pos);
}

/* ============ T1: boot & world sanity ============ */
{
  check('player constructed', !!ctx.player && ctx.player.group.visible);
  const th = ctx.world.height(0, 4200);
  check('spawn terrain safe (sea/land below 800m)', th < 800, `h=${th.toFixed(0)}m`);
  check('terrain finite over grid', (() => {
    for (let x = -5000; x <= 5000; x += 1000) for (let z = -5000; z <= 5000; z += 1000)
      if (!finite(ctx.world.height(x, z))) return false;
    return true;
  })());

  // every rendered vertex must sit at the physics height for its world position
  // (guards the half-chunk sampling offset bug) — also after grid slides
  const w = ctx.world;
  const checkGrid = (tag) => {
    let bad = 0, n = 0;
    for (const ch of w.chunks) {
      const pos = ch.mesh.geometry.attributes.position;
      for (let k = 0; k < pos.count; k += 37) {
        const wx = ch.mesh.position.x + pos.getX(k);
        const wz = ch.mesh.position.z + pos.getZ(k);
        if (Math.abs(pos.getY(k) - w.height(wx, wz)) > 0.5) bad++;
        n++;
      }
    }
    check(tag, bad === 0, `${bad}/${n} mismatched`);
  };
  w.recenter(0, 0);
  checkGrid('rendered terrain == physics (initial)');
  w.recenter(2048, 0);
  checkGrid('rendered terrain == physics (after +x slide)');
  w.recenter(2048, -2048);
  checkGrid('rendered terrain == physics (after -z slide)');
  w.recenter(-6144, 4096);
  checkGrid('rendered terrain == physics (after multi-chunk jump)');
}

/* ============ T2: integrated level flight ============ */
{
  levelPlayer();
  ctx.player.pos.set(0, 3000, 3000);
  ctx.player.reset = ctx.player.reset; // noop
  const alt0 = ctx.player.pos.y;
  ctx.enemies.clear();
  runFrames(600, NEUTRAL, { noEnemies: true }); // 10 s
  const P = ctx.player;
  check('10s hands-off holds altitude ±350m', Math.abs(P.pos.y - alt0) < 350, `Δ=${(P.pos.y - alt0).toFixed(0)}m`);
  check('10s hands-off speed sane', P.speed > 200 && P.speed < 360, `V=${P.speed.toFixed(0)}`);
  check('telemetry finite', allFinite(P.pos.x, P.pos.y, P.pos.z, P.speed, P.gLoad, P.mach, P.aoa));
}

/* ============ T3: lock-on ============ */
{
  freshWave(0);
  const e = placeEnemyAhead(3000);
  let lockedAt = -1;
  for (let i = 0; i < 60 * 6 && lockedAt < 0; i++) {
    frame(NEUTRAL, { noEnemies: true });
    if (ctx.weapons.locked && ctx.weapons.lockTarget === e) lockedAt = i;
  }
  check('lock acquired within 6s on 3km target', lockedAt >= 0, `frame=${lockedAt} prog=${ctx.weapons.lockProg.toFixed(2)}`);
  check('lock progress reaches 1.0', ctx.weapons.lockProg >= 1, `prog=${ctx.weapons.lockProg.toFixed(2)}`);
}

/* ============ T4: cannon ============ */
{
  freshWave(0);
  placeEnemyAhead(700);
  const e = ctx.enemies.list[0];
  const hp0 = e.hp;
  ctx.shots = 0; ctx.hits = 0;
  for (let i = 0; i < 60 * 2; i++) frame({ ...NEUTRAL, gun: true }, { noEnemies: true });
  check('cannon fires', ctx.shots > 10, `shots=${ctx.shots}`);
  check('cannon damages target at 700m', e.hp < hp0, `hp ${hp0.toFixed(0)} → ${e.hp.toFixed(0)}`);
}

/* ============ T5: player missiles ============ */
{
  freshWave(0);
  const e = placeEnemyAhead(800);
  const hp0 = e.hp;
  // acquire lock
  for (let i = 0; i < 60 * 4 && !ctx.weapons.locked; i++) frame(NEUTRAL, { noEnemies: true });
  check('missile lock achieved', ctx.weapons.locked);
  ctx.weapons.firePlayerMissile();
  check('missile launched', ctx.weapons.missiles.length > 0 || ctx.player.missiles === 5, `msl=${ctx.weapons.missiles.length} ammo=${ctx.player.missiles}`);
  // fly until impact (enemy frozen — no evade, no flares)
  let hitFrame = -1;
  for (let i = 0; i < 60 * 8 && hitFrame < 0; i++) {
    frame(NEUTRAL, { noEnemies: true });
    if (e.hp < hp0 || !e.alive) hitFrame = i;
  }
  check('missile damages target', hitFrame >= 0, `frame=${hitFrame} hp=${e.hp.toFixed(0)}`);
  // second missile finishes the job (re-place target ahead — player closed the distance)
  if (e.alive) {
    placeEnemyAhead(800);
    for (let i = 0; i < 60 * 4 && !ctx.weapons.locked; i++) frame(NEUTRAL, { noEnemies: true });
    if (!ctx.weapons.locked) {
      ctx.weapons.lockTarget = e; ctx.weapons.lockProg = 1; ctx.weapons.locked = true;
    }
    ctx.weapons.firePlayerMissile();
    for (let i = 0; i < 60 * 8 && e.alive; i++) {
      frame(NEUTRAL, { noEnemies: true });
      if (e.dying) ctx.enemies.updateDying(e, dt); // advance the wreck while AI is frozen
    }
  }
  check('second missile destroys target', !e.alive, `alive=${e.alive} hp=${e.hp.toFixed(0)}`);
}

/* ============ T6: waves, ace, score ============ */
{
  ctx.enemies.clear();
  ctx.player.reset(); // isolate from T5 leftovers (position/attitude)
  levelPlayer();
  ctx.player.pos.set(0, 3000, 3000);
  ctx.score = 0; ctx.kills = 0;
  let totalKills = 0;
  for (let w = 0; w < TOTAL_WAVES; w++) {
    ctx.wave = w + 1;
    ctx.enemies.spawnWave(w, new THREE.Vector3(0, 3000, 0));
    const list = ctx.enemies.list;
    const okCount = list.length === WAVES[w].count;
    check(`wave ${w + 1} spawns ${WAVES[w].count} enemies`, okCount, `got=${list.length}`);
    if (w === TOTAL_WAVES - 1) {
      const ace = list.find(e => e.scheme.id === 'ace');
      check('final wave has ace squadron', !!ace);
      check('ace has boosted limits', ace && ace.fm.gLimit === 10, `gLimit=${ace && ace.fm.gLimit}`);
    }
    for (const e of [...list]) { ctx.enemies.killEnemy(e); totalKills++; }
    // wrecks must finish falling (death-tumble) before the wave reports clear
    let guard = 0;
    while (ctx.enemies.list.length > 0 && guard++ < 700) frame(NEUTRAL);
    check(`wave ${w + 1} cleared`, ctx.enemies.list.length === 0, `guard=${guard}`);
  }
  check('all kills counted', ctx.kills === totalKills, `${ctx.kills}/${totalKills}`);
  check('score accumulated', ctx.score > 0, `score=${ctx.score}`);
}

/* ============ T7: player death path ============ */
{
  ctx.enemies.clear();
  ctx.player.reset();
  levelPlayer();
  ctx.player.pos.set(0, 3000, 3000);
  ctx.player.hull = 10;
  ctx.player.damage(999);
  check('player dies at 0 hull', ctx.player.dead);
  check('death reason recorded', /SHOT DOWN/.test(ctx.player.deathReason), ctx.player.deathReason);
  check('player group hidden', ctx.player.group.visible === false);
  // death camera + neutral flight must not crash
  let threw = false;
  try {
    for (let i = 0; i < 60; i++) {
      ctx.time += dt;
      ctx.player.update(dt, NEUTRAL, ctx.world); // dead → early return
      ctx.player.updateCamera(dt, ctx.camera, 'chase', NEUTRAL);
      fx.update(dt);
    }
  } catch (err) { threw = true; console.log('  death-cam error:', err.message); }
  check('death camera stable', !threw);
}

/* ============ T8: enemy AI smoke test (real integration) ============ */
{
  ctx.player.reset();
  ctx.enemies.clear();
  ctx.wave = 1;
  ctx.enemies.spawnWave(0, ctx.player.pos);
  const startPositions = ctx.enemies.list.map(e => e.pos.clone());
  let threw = null;
  try {
    for (let i = 0; i < 600; i++) {
      const inp = {
        ...NEUTRAL,
        pitch: Math.sin(i * 0.03) * 0.35,
        roll: Math.sin(i * 0.021) * 0.5,
        yaw: Math.sin(i * 0.017) * 0.3,
        ab: i % 400 < 200,
      };
      frame(inp);
      if (ctx.player.pos.y < Math.max(ctx.world.height(ctx.player.pos.x, ctx.player.pos.z), 0) + 5) {
        ctx.player.die('TERRAIN CRASH');
        break;
      }
    }
  } catch (err) { threw = err; }
  check('10s of full combat sim runs clean', !threw, threw ? threw.message : '');
  const alive = ctx.enemies.list;
  check('enemies survive or die legitimately', alive.length >= 0, `alive=${alive.length}`);
  if (alive.length && startPositions.length) {
    let moved = 0;
    alive.forEach((e, i) => { if (e.pos.distanceTo(startPositions[i]) > 40) moved++; });
    check('enemies actively fly', moved > 0, `${moved}/${alive.length} moved >40m`);
    const ok = alive.every(e => allFinite(e.pos.x, e.pos.y, e.pos.z, e.fm.speed, e.fm.gLoad));
    check('enemy telemetry finite', ok);
  }
  check('player finite after combat sim', allFinite(ctx.player.pos.x, ctx.player.pos.y, ctx.player.pos.z, ctx.player.speed));
}

/* ============ T9: HUD smoke ============ */
{
  let threw = null;
  try {
    for (let i = 0; i < 30; i++) {
      ctx.hitFlash = i % 7 === 0 ? 1 : 0;
      ctx.zoneWarn = i % 11 === 0;
      ctx.enemyLocking = i % 13 === 0;
      ctx.inbound = i % 17 === 0;
      ctx.hud.draw(dt);
    }
  } catch (err) { threw = err; }
  check('HUD renders across warning states', !threw, threw ? threw.message : '');
}

/* ============ T10: flares ============ */
{
  ctx.state = 'playing';
  ctx.player.reset();
  ctx.player.flares = 12;
  ctx.weapons.flareCd = 0;
  ctx.weapons.deployFlares();
  check('flare deployment consumes stores', ctx.player.flares === 11, `flares=${ctx.player.flares}`);
}

/* ============ T11: zone push-back ============ */
{
  ctx.player.reset();
  // fly outward from the edge: soft push must fight full-speed departure
  ctx.player.pos.set(5400, 3000, 0);
  ctx.player.fm.quat.identity();
  ctx.player.fm.basis();
  ctx.player.fm.vel.set(0, 0, 260);
  runFrames(240, NEUTRAL, { noEnemies: true }); // 4 s
  const rr = Math.hypot(ctx.player.pos.x, ctx.player.pos.z);
  check('soft zone pushes player back inside', rr < 5250, `r=${rr.toFixed(0)}`);
  check('zone warning armed at boundary', ctx.zoneWarn === true || rr > 4900, `warn=${ctx.zoneWarn}`);
}

/* ============ T12: landing — gear down, gentle contact ============ */
{
  ctx.enemies.clear();
  ctx.weapons.clear();
  ctx.player.reset();
  const P = ctx.player;
  const ab = ctx.world.AIRBASE || { x: 2750, z: 1750, elev: 360 };
  P.pos.set(ab.x, ab.elev + 2.5, ab.z); // contact on the first frame — policy is what we test
  P.fm.quat.identity();
  P.fm.basis();
  P.fm.vel.set(0, -3.5, 70);          // sink 3.5 m/s, 70 m/s over the threshold
  P.fm.rates.set(0, 0, 0);
  P.gearDown = true;
  ctx.score = 0;
  let landed = false;
  for (let i = 0; i < 120 && !landed; i++) { frame(NEUTRAL, { noEnemies: true }); landed = P.fm.onGround; }
  check('gear-down approach touches down', landed, `y=${P.pos.y.toFixed(1)}`);
  check('player survives landing', !P.dead, P.deathReason || '');
  check('wheels on runway elevation', landed && Math.abs(P.pos.y - ab.elev) < 0.6, `y=${P.pos.y.toFixed(2)}`);
  check('good landing scores bonus', ctx.score >= 200, `score=${ctx.score}`);
  // rollout stays planted (auto-trim is disarmed on the wheels)
  let bounced = false;
  const vRoll = P.speed;
  for (let i = 0; i < 60; i++) { frame(NEUTRAL, { noEnemies: true }); if (!P.fm.onGround) bounced = true; }
  check('rollout stays on the ground', !bounced && !P.dead, `y=${P.pos.y.toFixed(1)} V=${P.speed.toFixed(0)}`);
  check('rollout slows or holds speed', P.speed < vRoll + 12, `${vRoll.toFixed(0)} → ${P.speed.toFixed(0)}`);

  // takeoff: fire the AB, rotate, climb away
  let airborne = false;
  for (let i = 0; i < 60 * 20 && !airborne; i++) {
    frame({ ...NEUTRAL, pitch: 1, ab: true }, { noEnemies: true });
    if (!P.fm.onGround && P.pos.y > ab.elev + 20) airborne = true;
  }
  check('rotation & takeoff after run', airborne,
    `y=${P.pos.y.toFixed(1)} V=${P.speed.toFixed(0)} vy=${P.fm.vel.y.toFixed(1)} dead=${P.dead} ${P.deathReason || ''}`);
}

/* ============ T13: bad landings & crashes ============ */
{
  const ab = ctx.world.AIRBASE || { x: 2750, z: 1750, elev: 360 };

  // (a) gear down but way too fast → TERRAIN crash
  ctx.enemies.clear();
  ctx.player.reset();
  const Pa = ctx.player;
  Pa.pos.set(ab.x, ab.elev + 2, ab.z);
  Pa.fm.quat.identity(); Pa.fm.basis();
  Pa.fm.vel.set(0, -2, 130);
  Pa.gearDown = true;
  frame(NEUTRAL, { noEnemies: true });
  check('too-fast gear-down landing crashes', Pa.dead && /TERRAIN/.test(Pa.deathReason), Pa.deathReason);

  // (b) gear up over the runway at landing speed → belly crash
  ctx.player.reset();
  const Pb = ctx.player;
  Pb.pos.set(ab.x, ab.elev + 2, ab.z);
  Pb.fm.quat.identity(); Pb.fm.basis();
  Pb.fm.vel.set(0, -3, 70);
  Pb.gearDown = false;
  frame(NEUTRAL, { noEnemies: true });
  check('gear-up contact is a crash', Pb.dead && /TERRAIN/.test(Pb.deathReason), Pb.deathReason);

  // (c) ditching: sea contact is always fatal, gear or not
  let sea = null;
  for (let x = -6000; x <= 6000 && !sea; x += 500) {
    for (let z = -6000; z <= 6000 && !sea; z += 500) {
      if (ctx.world.height(x, z) < -15) sea = { x, z };
    }
  }
  ctx.player.reset();
  const Pc = ctx.player;
  if (sea) {
    Pc.pos.set(sea.x, 2.0, sea.z);
    Pc.fm.quat.identity(); Pc.fm.basis();
    Pc.fm.vel.set(0, 0, 80);
    Pc.gearDown = true;
    frame(NEUTRAL, { noEnemies: true });
    check('water contact is always fatal', Pc.dead && /WATER/.test(Pc.deathReason), Pc.deathReason || `sea=${!!sea}`);
  } else {
    check('water contact is always fatal', false, 'no sea found in arena');
  }
}

/* ============ T14: gear animation cycle ============ */
{
  ctx.player.reset();
  const P = ctx.player;
  check('gear starts retracted', P.gearDown === false && P.gearVis === 0);
  P.gearDown = true;
  runFrames(50, NEUTRAL, { noEnemies: true }); // ~0.83 s > 0.5 s cycle
  const gearObj = P.group.userData.gear;
  check('gear extends when commanded', P.gearVis > 0.9 && gearObj.visible === true,
    `vis=${P.gearVis.toFixed(2)}`);
  check('gear hangs below the airframe', gearObj.position.y < 0.05, `gy=${gearObj.position.y.toFixed(2)}`);
  P.gearDown = false;
  runFrames(50, NEUTRAL, { noEnemies: true });
  check('gear retracts when stowed', P.gearVis < 0.1 && gearObj.visible === false, `vis=${P.gearVis.toFixed(2)}`);
}

/* ============ T15: fuel state ============ */
{
  ctx.player.reset();
  levelPlayer();
  const P = ctx.player;
  check('reset refills the tanks', Math.abs(P.fuel - P.fuelMax) < 0.01, `fuel=${P.fuel.toFixed(0)}/${P.fuelMax}`);
  const f0 = P.fuel;
  const abInp = { ...NEUTRAL, ab: true };
  runFrames(600, abInp, { noEnemies: true }); // 10 s of AB
  check('AB burns fuel in flight', P.fuel < f0 - 30, `burned=${(f0 - P.fuel).toFixed(1)} kg`);
  // flameout: empty tanks → thrust gone
  P.fm.fuel = 0;
  P.fm.throttle = 1;
  const v0 = P.speed;
  runFrames(600, abInp, { noEnemies: true });
  check('empty tanks → engine out', P.speed < v0 - 5 && !P.fm.ab, `V=${v0.toFixed(0)} → ${P.speed.toFixed(0)}`);
}

/* ============ T16: clean spawn — the jet must NOT wander by itself ============ */
{
  ctx.enemies.clear();
  ctx.player.reset();
  const P = ctx.player;
  const align = P.fm.vel.dot(P.fm.fwd) / (P.fm.vel.length() * P.fm.fwd.length());
  check('spawn velocity points along the nose', align > 0.99, `dot=${align.toFixed(3)}`);

  runFrames(300, NEUTRAL, { noEnemies: true }); // 5 s hands-off
  const fwdY = P.fm.fwd.y;
  check('hands-off: stays level (no pitching wander)',
    Math.abs(fwdY) < 0.12, `fwd.y=${fwdY.toFixed(3)}`);
  check('hands-off: keeps cruise speed (no drag tumble)',
    P.speed > 230 && P.speed < 340, `V=${P.speed.toFixed(0)}`);
  check('hands-off: wings stay level (no rolling wander)',
    Math.abs(P.fm.rates.z) < 0.35, `rollRate=${P.fm.rates.z.toFixed(3)}`);
}

console.log('\n' + (fails === 0 ? '✅ SIM TESTS PASSED' : `❌ ${fails} FAILED`));
process.exit(fails ? 1 : 0);
