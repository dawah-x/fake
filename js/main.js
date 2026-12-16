// FALCON STRIKE — bootstrap, game loop, input, UI
import * as THREE from 'three';
import { EffectComposer } from '../vendor/postprocessing/EffectComposer.js';
import { RenderPass } from '../vendor/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../vendor/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../vendor/postprocessing/OutputPass.js';
import { ctx } from './context.js';
import { World } from './world.js';
import { Player } from './jet.js';
import { EnemyManager, WAVES, TOTAL_WAVES } from './enemies.js';
import { Weapons } from './weapons.js';
import { fx } from './fx.js';
import { Hud } from './hud.js';
import { AudioManager } from './audio.js';
import { createInputState, applyMouseMovement, buildInput, resetStick, setMouseFly } from './input.js';

const $ = id => document.getElementById(id);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3();
const _q = new THREE.Quaternion();

const input = {
  pitch: 0, roll: 0, yaw: 0, ab: false, brake: false, gun: false, lookX: 0, lookY: 0,
};
const inSt = createInputState(); // keyboard-only flight by default (js/input.js)
let lastMX = null, lastMY = null; // windowed-mode mouse delta fallback
let lockGraceUntil = 0;           // swallow the pointer-lock acquisition jump
try { inSt.mouseFly = localStorage.getItem('falcon_strike_mousefly') === '1'; } catch { /* default off */ }

let waveGap = 0, endScheduled = false, toastTimer = 0;
const clock = new THREE.Clock();

/* ================= UI helpers ================= */
const show = id => $(id).classList.remove('hidden');
const hide = id => $(id).classList.add('hidden');
function hideAllScreens() { ['loading', 'menu', 'controls', 'pause', 'end'].forEach(hide); }

function toast(text, cls = '', dur = 2800) {
  const el = $('toast');
  el.textContent = text;
  el.className = 'show ' + cls;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = ''; }, dur);
}

function getBest() { try { return parseInt(localStorage.getItem('falcon_strike_best') || '0', 10) || 0; } catch { return 0; } }
function setBest(v) { try { localStorage.setItem('falcon_strike_best', String(v)); } catch { /* ignore */ } }
function updateBestLabel() {
  const b = getBest();
  $('menu-best').textContent = b > 0 ? `সর্বোচ্চ স্কোর: ${b.toLocaleString('en-US')}` : '';
}

/* ================= game flow ================= */
function startGame() {
  ctx.score = 0; ctx.kills = 0; ctx.shots = 0; ctx.hits = 0;
  ctx.waveIdx = -1; ctx.wave = 1; ctx.time = 0; ctx.feed = [];
  ctx.hitFlash = 0; ctx.zoneWarn = false; ctx.inbound = false; ctx.enemyLocking = false;
  ctx.camMode = 'chase';
  ctx.player.reset();
  ctx.player.group.visible = true;
  ctx.enemies.clear();
  ctx.weapons.clear();
  fx.clear();
  waveGap = 1.4;
  endScheduled = false;
  ctx.state = 'playing';
  resetStick(inSt);          // no leftover deflection from menus/UI
  wantPointerLock();         // gesture comes from the Start button click
  hideAllScreens();
  toast('রাডারে শত্রু সনাক্ত — প্রস্তুত হোন', 'amber', 3200);
  if (ctx.audio) { ctx.audio.resume(); ctx.audio.wave(); }
}

function toMenu() {
  ctx.state = 'menu';
  ctx.camMode = 'chase';
  ctx.time = 0;
  releasePointerLock();
  ctx.player.reset();
  ctx.player.group.visible = true;
  ctx.enemies.clear();
  ctx.weapons.clear();
  fx.clear();
  hideAllScreens();
  show('menu');
  updateBestLabel();
}

function togglePause() {
  if (ctx.state === 'playing') {
    ctx.state = 'paused';
    show('pause');
    releasePointerLock();
  } else if (ctx.state === 'paused') {
    ctx.state = 'playing';
    hide('pause');
    resetStick(inSt);        // resume with a clean stick
    wantPointerLock();
    if (ctx.audio) ctx.audio.resume();
  }
}

function endGame(win, reason) {
  if (ctx.state === 'over') return;
  ctx.state = 'over';
  releasePointerLock();      // cursor back for the end-screen buttons
  const title = $('end-title');
  title.textContent = win ? 'MISSION COMPLETE' : 'MISSION FAILED';
  title.className = win ? 'win' : 'lose';
  $('end-reason').textContent = reason || '';
  const t = Math.floor(ctx.time);
  const mm = String(Math.floor(t / 60)).padStart(2, '0');
  const ss = String(t % 60).padStart(2, '0');
  const acc = ctx.shots > 0 ? Math.round(ctx.hits / ctx.shots * 100) : 0;
  const wave = Math.min(ctx.waveIdx + 1, TOTAL_WAVES);
  $('end-stats').innerHTML = [
    ['স্কোর', ctx.score.toLocaleString('en-US')],
    ['ধ্বংস শত্রু', String(ctx.kills)],
    ['সময়', `${mm}:${ss}`],
    ['নিখুঁততা', `${acc}%`],
    ['ওয়েভ', `${wave}/${TOTAL_WAVES}`],
    ['প্রহার', String(ctx.shots)],
  ].map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
  const best = getBest();
  if (ctx.score > best) {
    setBest(ctx.score);
    $('end-best').textContent = `★ নতুন সর্বোচ্চ স্কোর: ${ctx.score.toLocaleString('en-US')} ★`;
  } else {
    $('end-best').textContent = best > 0 ? `সর্বোচ্চ স্কোর: ${best.toLocaleString('en-US')}` : '';
  }
  setTimeout(() => { if (ctx.state === 'over') show('end'); }, win ? 700 : 1500);
}

function waveLogic(dt) {
  const P = ctx.player;
  if (P.dead) {
    if (!endScheduled) {
      endScheduled = true;
      setTimeout(() => { endScheduled = false; endGame(false, P.deathReason); }, 1600);
    }
    return;
  }
  if (ctx.enemies.list.length > 0) { waveGap = 3.2; return; }
  if (ctx.waveIdx + 1 >= TOTAL_WAVES) {
    endGame(true, 'সব শত্রু বিমান নিষ্ক্রিয় — বিমানচালক নিরাপদ ফিরে এসেছে');
    return;
  }
  waveGap -= dt;
  if (waveGap <= 0) {
    ctx.waveIdx++;
    ctx.wave = ctx.waveIdx + 1;
    const def = WAVES[ctx.waveIdx];
    ctx.enemies.spawnWave(ctx.waveIdx, P.pos);
    const isAce = def.ace;
    toast(isAce
      ? `⚠ এসি পাইলট ইনকামিং — ${def.count} ব্যান্ডিট`
      : `ওয়েভ ${ctx.waveIdx + 1} · ${def.count} BANDITS INBOUND`,
      isAce ? 'warn' : 'amber', 3000);
    if (ctx.audio) ctx.audio.wave();
    waveGap = 3.2;
  }
}

/* ================= input ================= */
function readInput(dt) {
  buildInput(inSt, ctx.keys, dt, ctx.mouse.down, input);
  ctx.stickX = inSt.stickX;
  ctx.stickY = inSt.stickY;
}

/* Pointer lock: hides the cursor and frees the mouse from window edges.
   If the embed blocks it, the delta-based stick still self-centres, so
   controls keep working (visible cursor) — never stuck deflection. */
function wantPointerLock() {
  if (!inSt.mouseFly) return; // WASD-only mode: no lock needed, cursor stays free
  const c = document.getElementById('gl');
  if (!c || !c.requestPointerLock) return;
  try {
    const p = c.requestPointerLock();
    if (p && typeof p.catch === 'function') p.catch(() => { /* fallback: windowed */ });
  } catch { /* fallback: windowed */ }
}
function releasePointerLock() {
  try {
    if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
  } catch { /* ok */ }
}
let unlockAt = -1e9; // ignore the Escape keydown that accompanies an unlock

function setupInput() {
  // losing the lock (Esc / alt-tab) while playing → pause, never stuck input
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement) {
      lockGraceUntil = performance.now() + 150; // ignore the acquisition jump
    } else {
      unlockAt = performance.now();
      if (ctx.state === 'playing') togglePause();
    }
  });

  const scrollKeys = ['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
  window.addEventListener('keydown', e => {
    if (scrollKeys.includes(e.code)) e.preventDefault(); // never scroll the page
    if (e.repeat) return;
    ctx.keys.add(e.code);
    if (ctx.state === 'menu' || ctx.state === 'loading') return;
    switch (e.code) {
      case 'Escape':
        // skip the Escape that the browser consumed to exit pointer lock
        if (performance.now() - unlockAt < 400) break;
        if (ctx.state === 'playing' || ctx.state === 'paused') togglePause();
        break;
      case 'KeyC':
        if (ctx.state === 'playing' || ctx.state === 'over') {
          ctx.camMode = ctx.camMode === 'chase' ? 'cockpit' : 'chase';
          ctx.player.group.visible = ctx.camMode === 'chase' && !ctx.player.dead;
          if (ctx.audio) ctx.audio.ui();
        }
        break;
      case 'Tab':
        if (ctx.state === 'playing') ctx.weapons.cycleTarget(ctx.enemies);
        break;
      case 'KeyX':
        if (ctx.state === 'playing') ctx.weapons.deployFlares();
        break;
      case 'KeyF':
        if (ctx.state === 'playing' && !ctx.weapons.firePlayerMissile()) {
          toast(ctx.player.missiles <= 0 ? 'মিসাইল শেষ' : 'লক নেই — লক হলে ছাড়ুন', 'amber', 1400);
        }
        break;
      case 'KeyG':
        if (ctx.state === 'playing') {
          ctx.player.gearDown = !ctx.player.gearDown;
          if (ctx.audio) {
            ctx.audio.gearMotor();
            if (ctx.player.gearDown) ctx.audio.say('gear down');
          }
          toast(ctx.player.gearDown ? 'গিয়ার নিচে — GEAR DOWN' : 'গিয়ার উপরে — GEAR UP', 'amber', 1200);
        }
        break;
      case 'KeyM':
        toggleMute();
        break;
    }
  });
  window.addEventListener('keyup', e => ctx.keys.delete(e.code));
  window.addEventListener('mousemove', e => {
    ctx.mouse.x = e.clientX; ctx.mouse.y = e.clientY;
    // delta-based stick: works locked (movementX) and windowed (clientX delta)
    const hasM = typeof e.movementX === 'number' && typeof e.movementY === 'number';
    const dx = hasM ? e.movementX : (lastMX === null ? 0 : e.clientX - lastMX);
    const dy = hasM ? e.movementY : (lastMY === null ? 0 : e.clientY - lastMY);
    lastMX = e.clientX; lastMY = e.clientY;
    if (performance.now() < lockGraceUntil) return; // pointer-lock jump guard
    applyMouseMovement(inSt, dx, dy);
  });
  window.addEventListener('mousedown', e => {
    if (e.button === 0) ctx.mouse.down = true;
    if (e.button === 2 && ctx.state === 'playing') {
      if (!ctx.weapons.firePlayerMissile()) toast(ctx.player.missiles <= 0 ? 'মিসাইল শেষ' : 'লক নেই — লক হলে ছাড়ুন', 'amber', 1400);
    }
  });
  window.addEventListener('mouseup', e => { if (e.button === 0) ctx.mouse.down = false; });
  window.addEventListener('contextmenu', e => e.preventDefault());
  window.addEventListener('blur', () => { ctx.keys.clear(); ctx.mouse.down = false; });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && ctx.state === 'playing') togglePause();
  });
}

function toggleMute() {
  if (!ctx.audio || !ctx.audio.ok) return;
  ctx.muted = !ctx.muted;
  ctx.audio.setMuted(ctx.muted);
  $('btn-mute').textContent = ctx.muted ? '🔇 সাউন্ড: বন্ধ' : '🔊 সাউন্ড: চালু';
  if (!ctx.muted) ctx.audio.ui();
}

function setupUI() {
  $('btn-start').addEventListener('click', () => {
    if (ctx.audio) { ctx.audio.init(); ctx.audio.resume(); ctx.audio.ui(); }
    startGame();
  });
  $('btn-controls').addEventListener('click', () => { if (ctx.audio) ctx.audio.ui(); hide('menu'); show('controls'); });
  $('btn-ctrl-back').addEventListener('click', () => { if (ctx.audio) ctx.audio.ui(); hide('controls'); show('menu'); });
  const mfBtn = $('btn-mousefly');
  if (mfBtn) {
    const label = () => {
      mfBtn.textContent = inSt.mouseFly
        ? '🖱️ মাউস ফ্লাইট: চালু — বন্ধ করে WASD-এ যান'
        : '🖱️ মাউস ফ্লাইট: বন্ধ — WASD দিয়ে উড়ুন';
    };
    label();
    mfBtn.addEventListener('click', () => {
      if (ctx.audio) ctx.audio.ui();
      setMouseFly(inSt, !inSt.mouseFly);
      try { localStorage.setItem('falcon_strike_mousefly', inSt.mouseFly ? '1' : '0'); } catch { /* ignore */ }
      label();
    });
  }
  $('btn-mute').addEventListener('click', () => { if (ctx.audio) { ctx.audio.init(); ctx.audio.resume(); } toggleMute(); });
  $('btn-resume').addEventListener('click', () => { if (ctx.audio) ctx.audio.ui(); togglePause(); });
  $('btn-restart').addEventListener('click', () => { if (ctx.audio) ctx.audio.ui(); startGame(); });
  $('btn-quit').addEventListener('click', () => { if (ctx.audio) ctx.audio.ui(); toMenu(); });
  $('btn-again').addEventListener('click', () => { if (ctx.audio) ctx.audio.ui(); startGame(); });
  $('btn-tomenu').addEventListener('click', () => { if (ctx.audio) ctx.audio.ui(); toMenu(); });
}

/* ================= update modes ================= */
function updateMenu(dt) {
  readInput(dt);
  const P = ctx.player;
  if (P.dead) P.reset(); // safety: menu jet never stays dead
  // gentle circular autopilot (altitude clears any terrain below the orbit)
  const a = ctx.time * 0.05;
  const tx = Math.sin(a) * 3000, tz = Math.cos(a) * 3000;
  const safeAlt = Math.max(1500, ctx.world.height(tx, tz) + 650);
  _v.set(tx - P.pos.x, safeAlt - P.pos.y, tz - P.pos.z);
  if (_v.lengthSq() < 1) _v.set(0, 0, -1);
  _v.normalize();
  _v2.copy(_v).applyQuaternion(_q.copy(P.quat).invert());
  const pitchErr = Math.atan2(_v2.y, _v2.z);
  const yawErr = Math.atan2(_v2.x, _v2.z);
  _v3.set(1, 0, 0).applyQuaternion(P.quat);
  _v4.set(0, 1, 0).applyQuaternion(P.quat);
  const bank = Math.atan2(-_v3.y, _v4.y);
  const desiredBank = clamp(yawErr * 1.9, -0.95, 0.95);
  P.update(dt, {
    pitch: clamp(pitchErr * 1.5, -0.55, 0.55),
    roll: clamp((desiredBank - bank) * 1.6, -1, 1),
    yaw: clamp(yawErr * 0.8, -0.6, 0.6),
    ab: false, brake: false, gun: false, lookX: 0, lookY: 0,
  }, ctx.world);
  fx.update(dt);
  ctx.world.update(dt, P.pos);
  // cinematic orbit camera
  const t = ctx.time * 0.28;
  _v.set(Math.sin(t) * 34, 7 + Math.sin(t * 0.6) * 5, Math.cos(t) * 34 - 6).applyQuaternion(P.quat).add(P.pos);
  ctx.camera.position.lerp(_v, 1 - Math.exp(-dt * 2.5));
  ctx.camera.up.set(0, 1, 0);
  _v2.copy(P.pos).addScaledVector(P.fwd, 6);
  ctx.camera.lookAt(_v2);
  if (Math.abs(ctx.camera.fov - 58) > 0.05) {
    ctx.camera.fov += (58 - ctx.camera.fov) * 0.05;
    ctx.camera.updateProjectionMatrix();
  }
}

const NEUTRAL = { pitch: 0, roll: 0, yaw: 0, ab: false, brake: false, gun: false, lookX: 0, lookY: 0 };

function updatePlay(dt, active) {
  ctx.hitFlash = Math.max(0, ctx.hitFlash - dt * 4);
  readInput(dt);
  if (active) {
    if (input.gun) ctx.weapons.fireGun();
    ctx.player.update(dt, input, ctx.world);
  } else if (!ctx.player.dead) {
    // victory screen: jet keeps cruising with neutral controls
    ctx.player.update(dt, NEUTRAL, ctx.world);
  }
  ctx.enemies.update(dt, ctx.player);
  ctx.weapons.update(dt, ctx.player, ctx.enemies);
  fx.update(dt);
  ctx.world.update(dt, ctx.player.pos);
  ctx.player.updateCamera(dt, ctx.camera, ctx.camMode, input);
  if (active) waveLogic(dt);
}

/* ================= main loop ================= */
function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(clock.getDelta(), 0.05);
  const st = ctx.state;
  if (st !== 'paused') ctx.time += dt;

  if (st === 'menu') updateMenu(dt);
  else if (st === 'playing' || st === 'over') updatePlay(dt, st === 'playing');

  if (ctx.audio) { ctx.audio._input = input; ctx.audio.update(dt, st); }
  if (ctx.hud) ctx.hud.draw(st === 'paused' ? 0 : dt);
  if (ctx.composer) ctx.composer.render();
}

/* ================= boot ================= */
function setupRenderer() {
  const renderer = new THREE.WebGLRenderer({ canvas: $('gl'), antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  ctx.renderer = renderer;
}

function setupScene() {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 2, 46000);
  camera.position.set(0, 1400, 4300);
  ctx.scene = scene;
  ctx.camera = camera;
  const composer = new EffectComposer(ctx.renderer);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(
    new THREE.Vector2(window.innerWidth, window.innerHeight), 0.5, 0.55, 0.82));
  composer.addPass(new OutputPass());
  ctx.composer = composer;
}

function onResize() {
  const w = window.innerWidth, h = window.innerHeight;
  ctx.renderer.setSize(w, h);
  ctx.composer.setSize(w, h);
  ctx.camera.aspect = w / h;
  ctx.camera.updateProjectionMatrix();
  if (ctx.hud) ctx.hud.resize();
}
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.addEventListener('resize', () => { if (ctx.renderer) onResize(); });
}

/* staged loading so the bar actually animates */
const steps = [
  ['রেন্ডারার চালু হচ্ছে…', setupRenderer],
  ['আকাশ ও আলো তৈরি হচ্ছে…', setupScene],
  ['পর্বত ও সমুদ্র খনন হচ্ছে…', () => { ctx.world = new World(ctx.scene); }],
  ['ফাইটার জেট অ্যাসেম্বল হচ্ছে…', () => { ctx.player = new Player(ctx.scene); }],
  ['শত্রু স্কোয়াড্রন প্রস্তুত হচ্ছে…', () => {
    ctx.enemies = new EnemyManager(ctx.scene);
    ctx.weapons = new Weapons(ctx.scene);
    fx.init(ctx.scene);
  }],
  ['HUD ক্যালিব্রেশন…', () => {
    ctx.hud = new Hud();
    ctx.audio = new AudioManager();
    ctx.audio.bindContext(ctx);
  }],
  ['ইনপুট সংযোগ…', () => { setupInput(); setupUI(); }],
];

function runStep(i) {
  if (i >= steps.length) {
    updateBestLabel();
    ctx.state = 'menu';
    hide('loading');
    show('menu');
    clock.getDelta();
    loop();
    return;
  }
  $('load-tip').textContent = steps[i][0];
  $('load-fill').style.width = Math.round((i / steps.length) * 100) + '%';
  setTimeout(() => {
    try {
      steps[i][1]();
    } catch (err) {
      $('load-tip').textContent = 'ত্রুটি: ' + err.message;
      console.error(err);
      return;
    }
    runStep(i + 1);
  }, 40);
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  runStep(0);
}