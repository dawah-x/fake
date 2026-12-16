// FALCON STRIKE — HUD: canvas 2D flight display
import * as THREE from 'three';
import { ctx } from './context.js';
import { TOTAL_WAVES } from './enemies.js';

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const proj = new THREE.Vector3();
const GREEN = 'rgba(141,255,90,0.95)';
const GREEN_D = 'rgba(141,255,90,0.35)';
const RED = 'rgba(255,70,70,0.95)';
const AMBER = 'rgba(255,193,77,0.95)';
const FONT = '"Consolas","SF Mono",Menlo,monospace';

export class Hud {
  constructor() {
    this.canvas = document.getElementById('hud');
    this.g = this.canvas.getContext('2d');
    this.peakG = 1; // G-meter peak hold
    this.resize();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = window.innerWidth; this.h = window.innerHeight;
    this.canvas.width = this.w * dpr;
    this.canvas.height = this.h * dpr;
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  draw(dt) {
    const g = this.g, W = this.w, H = this.h;
    g.clearRect(0, 0, W, H);
    const state = ctx.state;
    const gVign = document.getElementById('g-vignette');
    if (state === 'menu' || state === 'loading') {
      if (gVign) gVign.style.opacity = '0';
      return;
    }
    const P = ctx.player;
    if (!P) return;

    // G-load grey-out vignette (edges darken as G builds / negative G)
    if (gVign) {
      const n = P.gLoad;
      let v = 0;
      if (n > 4.2) v = Math.min(0.92, (n - 4.2) / 5.2 * 0.92);
      else if (n < -1) v = Math.min(0.92, (-n - 1) / 3.5 * 0.92);
      gVign.style.opacity = v.toFixed(3);
    }

    const sc = clamp(Math.min(W, H) / 720, 0.62, 1.35);
    const cx = W / 2, cy = H / 2;

    // attitude
    P._basis();
    const fwd = P.fwd, right = P.right, up = P.up;
    const bank = Math.atan2(-right.y, up.y);
    const pitch = Math.asin(clamp(fwd.y, -1, 1));
    const heading = (Math.atan2(fwd.x, -fwd.z) * 180 / Math.PI + 360) % 360;
    const kts = P.speed * 1.94384;
    const altFt = P.pos.y * 3.28084;
    const radarAlt = P.pos.y - ctx.world.height(P.pos.x, P.pos.z);
    const aSound = Math.max(280, 340 - P.pos.y * 0.0041);
    const mach = P.speed / aSound;
    const fovRad = ctx.camera.fov * Math.PI / 180;
    const pxPerDeg = (H / 2) / (fovRad / 2);

    g.save();
    g.font = `600 ${Math.round(13 * sc)}px ${FONT}`;
    g.lineJoin = 'round';

    /* ---------- speed streaks (airflow over the canopy) ---------- */
    this.drawWindStreaks(g, W, H, sc);

    /* ---------- sun glare + lens flare ---------- */
    this.drawGlare(g, sc);

    /* ---------- horizon ladder ---------- */
    g.save();
    g.beginPath();
    g.rect(cx - 320 * sc, cy - 240 * sc, 640 * sc, 480 * sc);
    g.clip();
    g.translate(cx, cy);
    g.rotate(-bank);
    g.strokeStyle = GREEN; g.fillStyle = GREEN;
    g.lineWidth = 1.6;
    // horizon line
    const hy = pitch * pxPerDeg;
    g.beginPath();
    g.moveTo(-250 * sc, hy); g.lineTo(-34 * sc, hy);
    g.moveTo(34 * sc, hy); g.lineTo(250 * sc, hy);
    g.stroke();
    // pitch marks
    for (let d = -60; d <= 60; d += 5) {
      if (d === 0) continue;
      const y = hy + d * pxPerDeg;
      if (Math.abs(y) > 235 * sc) continue;
      const major = d % 10 === 0;
      const w = major ? 60 * sc : 28 * sc;
      g.globalAlpha = major ? 0.95 : 0.55;
      g.beginPath();
      if (d > 0) { // above horizon: dashed level lines
        g.setLineDash([7 * sc, 5 * sc]);
      } else g.setLineDash([]);
      g.moveTo(-w, y); g.lineTo(-20 * sc, y);
      g.moveTo(20 * sc, y); g.lineTo(w, y);
      g.stroke();
      g.setLineDash([]);
      if (major) {
        g.font = `600 ${Math.round(11 * sc)}px ${FONT}`;
        g.textAlign = 'right'; g.textBaseline = 'middle';
        g.fillText(String(Math.abs(d)), -w - 6 * sc, y);
        g.textAlign = 'left';
        g.fillText(String(Math.abs(d)), w + 6 * sc, y);
        g.font = `600 ${Math.round(13 * sc)}px ${FONT}`;
      }
      g.globalAlpha = 1;
    }
    g.restore();

    /* ---------- bank pointer ---------- */
    g.save();
    g.translate(cx, cy);
    g.strokeStyle = GREEN; g.fillStyle = GREEN; g.lineWidth = 2;
    // arc scale
    g.globalAlpha = 0.5;
    g.beginPath();
    for (const a of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
      const r0 = 118 * sc, r1 = a % 30 === 0 ? 132 * sc : 126 * sc;
      const th = (-90 + a) * Math.PI / 180 - bank;
      g.moveTo(Math.cos(th) * r0, Math.sin(th) * r0);
      g.lineTo(Math.cos(th) * r1, Math.sin(th) * r1);
    }
    g.stroke();
    g.globalAlpha = 1;
    // roll indicator triangle
    const tri = -bank - Math.PI / 2;
    g.save();
    g.rotate(tri);
    g.beginPath();
    g.moveTo(0, -112 * sc);
    g.lineTo(-7 * sc, -100 * sc);
    g.lineTo(7 * sc, -100 * sc);
    g.closePath();
    g.fill();
    g.restore();
    g.restore();

    /* ---------- center gun reticle ---------- */
    this.drawReticle(g, cx, cy, sc);

    /* ---------- virtual stick indicator (mouse deflection, self-centres) ---------- */
    {
      const sxi = ctx.stickX || 0, syi = ctx.stickY || 0;
      if (Math.abs(sxi) + Math.abs(syi) > 0.04) {
        const ix = cx + sxi * 46 * sc, iy = cy + syi * 46 * sc;
        g.save();
        g.strokeStyle = 'rgba(141,255,90,0.4)';
        g.fillStyle = 'rgba(141,255,90,0.9)';
        g.lineWidth = 1.3 * sc;
        g.beginPath(); g.moveTo(cx, cy); g.lineTo(ix, iy); g.stroke();
        g.beginPath(); g.arc(ix, iy, 4.5 * sc, 0, Math.PI * 2); g.fill();
        g.restore();
      }
    }

    /* ---------- target boxes / lock ---------- */
    this.drawTargets(g, sc, pxPerDeg);

    /* ---------- heading tape (top) ---------- */
    this.drawHeadingTape(g, cx, 22 * sc, 260 * sc, heading, sc);

    /* ---------- mission clock ---------- */
    {
      const t = Math.floor(ctx.time);
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = `700 ${Math.round(12 * sc)}px ${FONT}`;
      g.fillStyle = GREEN_D;
      g.fillText(`T+${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`, cx, 50 * sc);
    }

    /* ---------- speed tape (left) ---------- */
    this.drawTape(g, cx - 195 * sc, cy, 'SPD', kts.toFixed(0), 'KTS', -1, kts, 20, sc, P.speed > 680 ? AMBER : GREEN);
    /* ---------- altitude tape (right) ---------- */
    this.drawTape(g, cx + 195 * sc, cy, 'ALT', Math.round(altFt).toLocaleString('en-US'), 'FT', 1, altFt, 500, sc, GREEN);

    /* ---------- AoA & VSI instruments ---------- */
    this.drawAoaGauge(g, cx - 195 * sc, cy + 152 * sc, 31 * sc, sc, P);
    this.drawVsiGauge(g, cx + 195 * sc, cy + 152 * sc, 31 * sc, sc, P);

    /* ---------- wind (from world.windAt): arrow + FROM bearing ---------- */
    if (ctx.world && ctx.world.windAt) {
      const w = ctx.world.windAt(P.pos.x, P.pos.y, P.pos.z);
      const wSpd = Math.hypot(w.x, w.z);
      const toB = (Math.atan2(w.x, -w.z) * 180 / Math.PI + 360) % 360;
      const fromB = (toB + 180) % 360;
      const wx0 = cx - 195 * sc, wy0 = cy + 212 * sc;
      g.save();
      g.translate(wx0 - 40 * sc, wy0);
      g.rotate((toB - heading) * Math.PI / 180); // relative to the nose
      g.strokeStyle = GREEN; g.fillStyle = GREEN; g.lineWidth = 1.6 * sc;
      g.beginPath(); g.moveTo(0, 8 * sc); g.lineTo(0, -7 * sc); g.stroke();
      g.beginPath(); g.moveTo(-3.5 * sc, -3 * sc); g.lineTo(0, -9 * sc); g.lineTo(3.5 * sc, -3 * sc); g.closePath(); g.fill();
      g.restore();
      g.textAlign = 'left'; g.textBaseline = 'middle';
      g.font = `600 ${Math.round(10.5 * sc)}px ${FONT}`;
      g.fillStyle = GREEN;
      g.fillText(`WND ${String(Math.round(fromB)).padStart(3, '0')}° ${Math.round(wSpd * 1.94)}KT`, wx0 - 28 * sc, wy0);
    }

    /* ---------- radar altitude small ---------- */
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `600 ${Math.round(11 * sc)}px ${FONT}`;
    g.fillStyle = radarAlt < 250 ? AMBER : GREEN_D;
    g.fillText(`RAD ALT ${Math.round(radarAlt)}m`, cx + 195 * sc, cy + 96 * sc);

    /* ---------- warnings ---------- */
    this.drawWarnings(g, cx, cy, sc, radarAlt, pitch, mach, P);

    /* ---------- bottom panels ---------- */
    // G-meter peak hold: decays slowly, resets when the pilot relaxes
    this.peakG = Math.max(P.gLoad, this.peakG - dt * 0.4);
    if (P.gLoad < 1.1) this.peakG = Math.max(1, this.peakG - dt * 2.5);

    this.drawStatus(g, W, H, sc, mach, P);

    /* ---------- radar ---------- */
    this.drawRadar(g, 108 * sc + 8, H - 108 * sc - 12, 88 * sc, sc);

    /* ---------- score / wave ---------- */
    this.drawScore(g, W, sc);

    /* ---------- kill feed ---------- */
    this.drawFeed(g, W, sc, dt);

    /* ---------- hit marker ---------- */
    if (ctx.hitFlash > 0.01) {
      g.globalAlpha = ctx.hitFlash;
      g.strokeStyle = '#fff'; g.lineWidth = 2.4;
      const r = 14 * sc;
      g.beginPath();
      for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        g.moveTo(cx + dx * r, cy + dy * r);
        g.lineTo(cx + dx * (r + 7 * sc), cy + dy * (r + 7 * sc));
      }
      g.stroke();
      g.globalAlpha = 1;
    }

    /* ---------- cockpit frame ---------- */
    if (ctx.camMode === 'cockpit') this.drawCockpitFrame(g, W, H, sc);

    /* ---------- out-of-zone edge hint ---------- */
    if (ctx.zoneWarn) {
      g.strokeStyle = AMBER; g.globalAlpha = 0.4 + Math.sin(ctx.time * 6) * 0.3;
      g.lineWidth = 4;
      g.strokeRect(4, 4, W - 8, H - 8);
      g.globalAlpha = 1;
    }

    g.restore();
  }

  drawGlare(g, sc) {
    // project sun
    const sun = ctx.world.sunDir;
    const cam = ctx.camera;
    proj.copy(cam.position).addScaledVector(sun, 10000);
    proj.project(cam);
    if (proj.z > 1) return;
    const sx = (proj.x * 0.5 + 0.5) * this.w;
    const sy = (-proj.y * 0.5 + 0.5) * this.h;
    // strength: how close to center & in front
    const dx = (sx - this.w / 2) / this.w, dy = (sy - this.h / 2) / this.h;
    const d = Math.hypot(dx, dy);
    const front = proj.z < 1 && Math.abs(proj.x) < 1.4 && Math.abs(proj.y) < 1.4;
    if (!front || d > 0.75) return;
    const a = Math.max(0, 1 - d / 0.75) * 0.5;
    const R = Math.min(this.w, this.h) * 0.55;
    const grd = g.createRadialGradient(sx, sy, 0, sx, sy, R);
    grd.addColorStop(0, `rgba(255,244,214,${a})`);
    grd.addColorStop(0.25, `rgba(255,230,180,${a * 0.35})`);
    grd.addColorStop(1, 'rgba(255,230,180,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, this.w, this.h);

    /* --- anamorphic horizontal streak --- */
    const sw = R * 1.05;
    const st = g.createLinearGradient(sx - sw, sy, sx + sw, sy);
    st.addColorStop(0, 'rgba(130,180,255,0)');
    st.addColorStop(0.5, `rgba(170,205,255,${a * 0.55})`);
    st.addColorStop(1, 'rgba(130,180,255,0)');
    g.fillStyle = st;
    g.fillRect(sx - sw, sy - 1.6 * sc, sw * 2, 3.2 * sc);

    /* --- lens-flare ghosts along sun → center axis --- */
    const cx = this.w / 2, cy = this.h / 2;
    const ghosts = [
      [0.32, 0.052, [255, 176, 92]],
      [0.58, 0.030, [150, 255, 176]],
      [0.86, 0.075, [255, 122, 84]],
      [1.22, 0.044, [140, 190, 255]],
      [1.58, 0.095, [255, 224, 130]],
      [1.95, 0.055, [120, 255, 220]],
    ];
    const minWH = Math.min(this.w, this.h);
    for (const [t, rr, col] of ghosts) {
      const gx = cx + (sx - cx) * (1 - t);
      const gy = cy + (sy - cy) * (1 - t);
      if (gx < -minWH || gx > this.w + minWH || gy < -minWH || gy > this.h + minWH) continue;
      const rad = rr * minWH;
      const ga = a * clamp(0.62 - t * 0.2, 0.06, 0.62);
      const gg = g.createRadialGradient(gx, gy, 0, gx, gy, rad);
      gg.addColorStop(0, `rgba(${col[0]},${col[1]},${col[2]},${ga})`);
      gg.addColorStop(0.7, `rgba(${col[0]},${col[1]},${col[2]},${ga * 0.55})`);
      gg.addColorStop(1, `rgba(${col[0]},${col[1]},${col[2]},0)`);
      g.fillStyle = gg;
      g.beginPath();
      g.arc(gx, gy, rad, 0, Math.PI * 2);
      g.fill();
    }
  }

  /* radial airflow streaks — appear as speed builds (canopy wind effect) */
  drawWindStreaks(g, W, H, sc) {
    const P = ctx.player;
    const spd = P.speed;
    if (P.dead || spd < 230) return;
    const strength = clamp((spd - 230) / 320, 0, 1);
    const cx = W / 2, cy = H / 2;
    const t = ctx.time * (0.55 + spd / 320);
    const maxR = Math.hypot(W, H) * 0.56;
    g.save();
    g.lineCap = 'round';
    for (let i = 0; i < 18; i++) {
      const a = i * 2.39996; // golden angle → stable, even layout
      const ph = (t * (0.42 + (i % 5) * 0.11) + i * 0.6180339) % 1;
      const r0 = ph * maxR;
      const len = (16 + 52 * strength) * sc * (0.55 + 0.45 * Math.sin(i * 1.7));
      const fade = Math.sin(ph * Math.PI);
      const ca = Math.cos(a), sa = Math.sin(a);
      g.globalAlpha = fade * strength * 0.6;
      g.strokeStyle = 'rgba(232,246,255,0.9)';
      g.lineWidth = (0.9 + strength * 0.9) * sc;
      g.beginPath();
      g.moveTo(cx + ca * r0, cy + sa * r0);
      g.lineTo(cx + ca * (r0 + len), cy + sa * (r0 + len));
      g.stroke();
    }
    g.restore();
  }

  /* angle-of-attack indicator (stall awareness) */
  drawAoaGauge(g, x, y, r, sc, P) {
    const aoaDeg = P.aoa * 57.2958;
    const A0 = Math.PI * 0.75, A1 = -Math.PI * 0.75; // 0° at lower-left, sweeps 240°
    const toAng = v => A0 + (A1 - A0) * clamp(v / 20, 0, 1);
    g.save();
    g.translate(x, y);
    // face
    g.fillStyle = 'rgba(5,14,9,0.82)';
    g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(141,255,90,0.55)'; g.lineWidth = 1.4;
    g.stroke();
    // colour zones
    const zone = (v0, v1, col, w) => {
      g.strokeStyle = col; g.lineWidth = w;
      g.beginPath(); g.arc(0, 0, r * 0.86, -toAng(v0), -toAng(v1), true); g.stroke();
    };
    zone(0, 13, 'rgba(141,255,90,0.9)', 3.4 * sc);
    zone(13, 16, 'rgba(255,193,77,0.95)', 3.4 * sc);
    zone(16, 20, 'rgba(255,70,70,0.95)', 3.4 * sc);
    // ticks
    g.strokeStyle = GREEN_D; g.lineWidth = 1.2;
    g.font = `600 ${Math.round(8 * sc)}px ${FONT}`;
    g.fillStyle = 'rgba(141,255,90,0.8)';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const v of [0, 5, 10, 15, 20]) {
      const a = -toAng(v);
      g.beginPath();
      g.moveTo(Math.cos(a) * r * 0.7, Math.sin(a) * r * 0.7);
      g.lineTo(Math.cos(a) * r * 0.8, Math.sin(a) * r * 0.8);
      g.stroke();
      g.fillText(String(v), Math.cos(a) * r * 0.55, Math.sin(a) * r * 0.55);
    }
    // needle
    const na = -toAng(aoaDeg);
    const stall = P.stalled;
    g.strokeStyle = stall ? RED : '#eaffdf';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(-Math.cos(na) * r * 0.18, -Math.sin(na) * r * 0.18);
    g.lineTo(Math.cos(na) * r * 0.78, Math.sin(na) * r * 0.78);
    g.stroke();
    g.fillStyle = stall ? RED : '#eaffdf';
    g.beginPath(); g.arc(0, 0, 2.6 * sc, 0, Math.PI * 2); g.fill();
    // digital
    g.font = `700 ${Math.round(9.5 * sc)}px ${FONT}`;
    g.fillStyle = stall ? RED : GREEN;
    g.textAlign = 'center'; g.textBaseline = 'top';
    g.fillText(`AOA ${aoaDeg.toFixed(1)}°`, 0, r + 3 * sc);
    g.restore();
  }

  /* vertical speed indicator (fpm-style, shown in m/s) */
  drawVsiGauge(g, x, y, r, sc, P) {
    const v = P.fm.vel.y; // climb rate, world m/s
    const A0 = Math.PI * 0.75, A1 = -Math.PI * 0.75;
    const toAng = val => A0 + (A1 - A0) * clamp((val + 60) / 120, 0, 1);
    g.save();
    g.translate(x, y);
    g.fillStyle = 'rgba(5,14,9,0.82)';
    g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(141,255,90,0.55)'; g.lineWidth = 1.4;
    g.stroke();
    // zones: green ±20, amber 20-45, red 45+
    const zone = (v0, v1, col, w) => {
      g.strokeStyle = col; g.lineWidth = w;
      g.beginPath(); g.arc(0, 0, r * 0.86, -toAng(v0), -toAng(v1), true); g.stroke();
    };
    zone(-20, 20, 'rgba(141,255,90,0.9)', 3.4 * sc);
    zone(20, 45, 'rgba(255,193,77,0.95)', 3.4 * sc);
    zone(45, 60, 'rgba(255,70,70,0.95)', 3.4 * sc);
    zone(-60, -45, 'rgba(255,70,70,0.95)', 3.4 * sc);
    zone(-45, -20, 'rgba(255,193,77,0.95)', 3.4 * sc);
    // ticks
    g.strokeStyle = GREEN_D; g.lineWidth = 1.2;
    g.font = `600 ${Math.round(8 * sc)}px ${FONT}`;
    g.fillStyle = 'rgba(141,255,90,0.8)';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const val of [-60, -30, 0, 30, 60]) {
      const a = -toAng(val);
      g.beginPath();
      g.moveTo(Math.cos(a) * r * 0.7, Math.sin(a) * r * 0.7);
      g.lineTo(Math.cos(a) * r * 0.8, Math.sin(a) * r * 0.8);
      g.stroke();
      g.fillText(String(val), Math.cos(a) * r * 0.55, Math.sin(a) * r * 0.55);
    }
    // needle
    const na = -toAng(clamp(v, -60, 60));
    g.strokeStyle = '#eaffdf'; g.lineWidth = 2;
    g.beginPath();
    g.moveTo(-Math.cos(na) * r * 0.18, -Math.sin(na) * r * 0.18);
    g.lineTo(Math.cos(na) * r * 0.78, Math.sin(na) * r * 0.78);
    g.stroke();
    g.fillStyle = '#eaffdf';
    g.beginPath(); g.arc(0, 0, 2.6 * sc, 0, Math.PI * 2); g.fill();
    g.font = `700 ${Math.round(9.5 * sc)}px ${FONT}`;
    g.fillStyle = GREEN;
    g.textAlign = 'center'; g.textBaseline = 'top';
    g.fillText(`VSI ${v >= 0 ? '+' : ''}${v.toFixed(0)} m/s`, 0, r + 3 * sc);
    g.restore();
  }

  drawReticle(g, cx, cy, sc) {
    g.strokeStyle = GREEN; g.fillStyle = GREEN;
    g.lineWidth = 1.8;
    g.beginPath(); g.arc(cx, cy, 26 * sc, 0, Math.PI * 2); g.stroke();
    // gaps at 3 o'clock style: cross bars
    g.beginPath();
    g.moveTo(cx - 60 * sc, cy); g.lineTo(cx - 34 * sc, cy);
    g.moveTo(cx + 34 * sc, cy); g.lineTo(cx + 60 * sc, cy);
    g.moveTo(cx, cy - 34 * sc); g.lineTo(cx, cy - 44 * sc);
    g.moveTo(cx, cy + 34 * sc); g.lineTo(cx, cy + 44 * sc);
    g.stroke();
    g.beginPath(); g.arc(cx, cy, 2 * sc, 0, Math.PI * 2); g.fill();
  }

  drawTargets(g, sc, pxPerDeg) {
    const cam = ctx.camera;
    const P = ctx.player;
    const W = this.w, H = this.h;
    const lock = ctx.weapons.lockTarget;
    const lockProg = ctx.weapons.lockProg;
    const locked = ctx.weapons.locked;

    for (const e of ctx.enemies.list) {
      if (e.dead) continue;
      proj.copy(e.pos).project(cam);
      const dist = P.pos.distanceTo(e.pos);
      if (proj.z > 1 || Math.abs(proj.x) > 1.15 || Math.abs(proj.y) > 1.15) continue;
      const x = (proj.x * 0.5 + 0.5) * W, y = (-proj.y * 0.5 + 0.5) * H;
      const isLock = e === lock;
      const col = isLock ? (locked ? RED : AMBER) : GREEN;
      const r = (isLock ? 22 : 14) * sc;
      g.strokeStyle = col; g.lineWidth = isLock ? 2.2 : 1.5;
      g.font = `600 ${Math.round(10.5 * sc)}px ${FONT}`;
      g.textAlign = 'center'; g.textBaseline = 'top';

      if (isLock && !locked) {
        // closing brackets while locking
        const k = 1.6 - lockProg * 0.6;
        this._brackets(g, x, y, r * k, col);
        g.fillStyle = col;
        g.fillText('LOCKING', x, y + r * k + 4 * sc);
      } else if (isLock && locked) {
        // diamond
        g.beginPath();
        g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x, y + r); g.lineTo(x - r, y);
        g.closePath(); g.stroke();
        g.fillStyle = col;
        g.fillText(`LOCK ${(dist / 1000).toFixed(1)}km`, x, y + r + 4 * sc);
      } else {
        // corner box
        const c = r * 0.5;
        g.beginPath();
        g.moveTo(x - r, y - r + c); g.lineTo(x - r, y - r); g.lineTo(x - r + c, y - r);
        g.moveTo(x + r - c, y - r); g.lineTo(x + r, y - r); g.lineTo(x + r, y - r + c);
        g.moveTo(x + r, y + r - c); g.lineTo(x + r, y + r); g.lineTo(x + r - c, y + r);
        g.moveTo(x - r + c, y + r); g.lineTo(x - r, y + r); g.lineTo(x - r, y + r - c);
        g.stroke();
        g.fillStyle = GREEN;
        g.fillText(`${(dist / 1000).toFixed(1)}`, x, y + r + 3 * sc);
      }
      // lead pipper for guns
      if (dist < 1800 && ctx.camMode !== 'cockpit') {
        const t = dist / 860;
        proj.copy(e.pos).addScaledVector(e.fwd, e.speed * t).project(cam);
        if (proj.z < 1 && Math.abs(proj.x) < 1 && Math.abs(proj.y) < 1) {
          const lx = (proj.x * 0.5 + 0.5) * W, ly = (-proj.y * 0.5 + 0.5) * H;
          g.strokeStyle = 'rgba(141,255,90,0.6)'; g.lineWidth = 1.3;
          g.beginPath(); g.arc(lx, ly, 7 * sc, 0, Math.PI * 2); g.stroke();
          g.beginPath(); g.arc(lx, ly, 1.5 * sc, 0, Math.PI * 2); g.fill();
        }
      }
    }

    // inbound missile indicator
    for (const m of ctx.weapons.missiles) {
      if (m.fromPlayer || m.decoyed) continue;
      proj.copy(m.pos).project(cam);
      const x = (proj.x * 0.5 + 0.5) * W, y = (-proj.y * 0.5 + 0.5) * H;
      const on = proj.z < 1 && x > 0 && x < W && y > 0 && y < H;
      g.strokeStyle = RED; g.lineWidth = 2;
      if (on) {
        const r = 16 * sc + Math.sin(ctx.time * 12) * 3;
        g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
        g.fillStyle = RED; g.font = `700 ${Math.round(11 * sc)}px ${FONT}`;
        g.textAlign = 'center'; g.textBaseline = 'bottom';
        g.fillText('MSL', x, y - r - 3);
      } else {
        // edge arrow
        const dx = x - W / 2, dy = y - H / 2;
        const ang = Math.atan2(dy, dx);
        const ex = W / 2 + Math.cos(ang) * Math.min(W, H) * 0.42;
        const ey = H / 2 + Math.sin(ang) * Math.min(W, H) * 0.42;
        g.save();
        g.translate(ex, ey); g.rotate(ang);
        g.fillStyle = RED;
        g.beginPath();
        g.moveTo(14 * sc, 0); g.lineTo(-8 * sc, -9 * sc); g.lineTo(-8 * sc, 9 * sc);
        g.closePath(); g.fill();
        g.restore();
      }
    }
  }

  _brackets(g, x, y, r, col) {
    const c = r * 0.45;
    g.strokeStyle = col;
    g.beginPath();
    g.moveTo(x - r, y - r + c); g.lineTo(x - r, y - r); g.lineTo(x - r + c, y - r);
    g.moveTo(x + r - c, y - r); g.lineTo(x + r, y - r); g.lineTo(x + r, y - r + c);
    g.moveTo(x + r, y + r - c); g.lineTo(x + r, y + r); g.lineTo(x + r - c, y + r);
    g.moveTo(x - r + c, y + r); g.lineTo(x - r, y + r); g.lineTo(x - r, y + r - c);
    g.stroke();
  }

  drawHeadingTape(g, cx, y, w, heading, sc) {
    const step = 30; // px per 5°
    g.save();
    g.beginPath();
    g.rect(cx - w / 2, y - 10 * sc, w, 26 * sc);
    g.clip();
    g.strokeStyle = GREEN; g.fillStyle = GREEN;
    g.lineWidth = 1.4;
    g.font = `600 ${Math.round(11 * sc)}px ${FONT}`;
    g.textAlign = 'center'; g.textBaseline = 'top';
    const start = Math.floor((heading - 40) / 5) * 5;
    for (let hdg = start; hdg <= heading + 40; hdg += 5) {
      const x = cx + (hdg - heading) * (step / 5);
      const norm = ((hdg % 360) + 360) % 360;
      const major = norm % 30 === 0;
      g.globalAlpha = major ? 1 : 0.5;
      g.beginPath();
      g.moveTo(x, y); g.lineTo(x, y + (major ? 8 : 5) * sc);
      g.stroke();
      if (major) {
        const lbl = norm === 0 ? 'N' : norm === 90 ? 'E' : norm === 180 ? 'S' : norm === 270 ? 'W' : String(norm / 10 | 0).padStart(2, '0');
        g.fillText(lbl, x, y + 9 * sc);
      }
      g.globalAlpha = 1;
    }
    g.restore();
    // current heading box
    g.fillStyle = 'rgba(6,16,10,0.8)';
    g.strokeStyle = GREEN;
    const bw = 52 * sc, bh = 18 * sc;
    g.fillRect(cx - bw / 2, y - bh - 2 * sc, bw, bh);
    g.strokeRect(cx - bw / 2, y - bh - 2 * sc, bw, bh);
    g.fillStyle = GREEN;
    g.font = `700 ${Math.round(13 * sc)}px ${FONT}`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(String(Math.round(heading) % 360).padStart(3, '0'), cx, y - bh / 2 - 2 * sc);
    // caret
    g.beginPath();
    g.moveTo(cx, y - 1); g.lineTo(cx - 5 * sc, y - 7 * sc); g.lineTo(cx + 5 * sc, y - 7 * sc);
    g.closePath(); g.fill();
  }

  drawTape(g, x, cy, label, valueStr, unit, side, value, stepM, sc, color) {
    const h = 150 * sc;
    g.save();
    g.strokeStyle = color; g.fillStyle = color;
    g.lineWidth = 1.4;
    // box
    g.fillStyle = 'rgba(6,16,10,0.78)';
    g.fillRect(x - 44 * sc, cy - 15 * sc, 88 * sc, 30 * sc);
    g.strokeRect(x - 44 * sc, cy - 15 * sc, 88 * sc, 30 * sc);
    g.fillStyle = color;
    g.font = `700 ${Math.round(16 * sc)}px ${FONT}`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(valueStr, x, cy);
    g.font = `600 ${Math.round(9.5 * sc)}px ${FONT}`;
    g.fillText(unit, x, cy + 24 * sc);
    g.fillText(label, x, cy - 24 * sc);
    // moving scale ticks
    g.save();
    g.beginPath();
    g.rect(x - 44 * sc, cy - h / 2, 88 * sc, h);
    g.clip();
    g.textAlign = side < 0 ? 'right' : 'left';
    g.textBaseline = 'middle';
    g.font = `600 ${Math.round(10.5 * sc)}px ${FONT}`;
    const pxPerUnit = 60 * sc / stepM;
    const top = Math.ceil((value + stepM * 1.6) / stepM) * stepM;
    for (let v = top; v > value - stepM * 1.6; v -= stepM) {
      if (v < 0) continue;
      const y = cy - (v - value) * pxPerUnit;
      const tx = side < 0 ? x - 46 * sc : x + 46 * sc;
      g.beginPath();
      g.moveTo(tx, y);
      g.lineTo(tx + (side < 0 ? -7 : 7) * sc, y);
      g.stroke();
      g.fillText(Math.round(v).toLocaleString('en-US'), tx + (side < 0 ? -10 : 10) * sc, y);
    }
    g.restore();
    // trend arrow
    g.restore();
  }

  drawWarnings(g, cx, cy, sc, radarAlt, pitch, mach, P) {
    const blink = Math.sin(ctx.time * 8) > -0.2;
    const list = [];
    if (!P.dead && ctx.state === 'playing') {
      if (ctx.inbound) list.push(['MISSILE INBOUND — X চাপুন', RED, true]);
      else if (ctx.enemyLocking) list.push(['MSL LOCK', AMBER, true]);
      if (radarAlt < 220 && pitch < 0.12) list.push(['_PULL UP _', RED, true]);
      if (P.stalled || P.speed < 72) list.push(['STALL', AMBER, true]);
      if (P.fuelMax > 0 && P.fuel / P.fuelMax < 0.12) list.push(['FUEL LOW', AMBER, true]);
      if (!P.gearDown && radarAlt < 300 && P.speed < 150 && P.speed > 25 &&
          (P.throttle < 0.45 || P.fm.vel.y < -3)) {
        list.push(['GEAR UP — গিয়ার নামান', AMBER, true]);
      }
      if (P.speed > 680) list.push(['OVERSPEED', AMBER, false]);
      if (ctx.zoneWarn) list.push(['RETURN TO COMBAT ZONE', AMBER, false]);
      if (ctx.waveIdx >= 0 && ctx.waveIdx < TOTAL_WAVES && ctx.enemies && ctx.enemies.list.length === 0) {
        list.push(['স্ক্যান করা হচ্ছে…', GREEN_D, false]);
      }
    }

    let y = cy - 150 * sc;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const [txt, col, flash] of list) {
      if (flash && !blink) { y += 26 * sc; continue; }
      g.font = `800 ${Math.round(17 * sc)}px ${FONT}`;
      g.fillStyle = col;
      g.shadowColor = col; g.shadowBlur = 12;
      g.fillText(txt, cx, y);
      g.shadowBlur = 0;
      y += 26 * sc;
    }
    // inbound prompt
    if (ctx.inbound && blink) {
      g.font = `700 ${Math.round(12 * sc)}px ${FONT}`;
      g.fillStyle = RED;
      g.fillText('ফ্লেয়ার ছাড়ুন — [X]', cx, y);
    }
  }

  drawStatus(g, W, H, sc, mach, P) {
    const x = W / 2;
    const y = H - 46 * sc;
    g.textAlign = 'left'; g.textBaseline = 'middle';
    g.font = `600 ${Math.round(11 * sc)}px ${FONT}`;

    // hull bar
    const bw = 210 * sc, bh = 9 * sc;
    const bx = x - bw / 2, by = y;
    const hp = clamp(P.hull / P.maxHull, 0, 1);
    const hcol = hp > 0.55 ? '#8dff5a' : hp > 0.28 ? '#ffc14d' : '#ff4d4d';
    g.fillStyle = 'rgba(6,16,10,0.7)';
    g.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
    g.strokeStyle = 'rgba(141,255,90,0.5)'; g.lineWidth = 1;
    g.strokeRect(bx - 1, by - 1, bw + 2, bh + 2);
    g.fillStyle = hcol;
    g.fillRect(bx, by, bw * hp, bh);
    g.fillStyle = GREEN;
    g.textAlign = 'center';
    g.fillText(`HULL ${Math.max(0, Math.ceil(P.hull))}%`, x, by - 9 * sc);

    // throttle / AB (real engine state from the flight model)
    const thr = P.dead ? 0 : Math.round(P.throttle * 100);
    const abOn = !P.dead && P.fm.ab;
    g.textAlign = 'right';
    g.fillStyle = abOn ? RED : GREEN;
    g.fillText(`THR ${thr}%${abOn ? ' ▲AB' : ''}`, x + bw / 2 + 74 * sc, y + 4 * sc);
    // exhaust gas temperature (derived from throttle/AB — engine health cue)
    const egt = Math.round(340 + P.throttle * 430 + (abOn ? 170 : 0));
    g.fillStyle = egt > 880 ? AMBER : GREEN;
    g.fillText(`EGT ${egt}°`, x + bw / 2 + 74 * sc, y + 16 * sc);
    // G & Mach
    g.textAlign = 'left';
    const gLoad = P.gLoad;
    g.fillStyle = gLoad > 8.5 ? AMBER : GREEN;
    g.fillText(`G ${gLoad.toFixed(1)}`, x - bw / 2 - 74 * sc, y + 4 * sc);
    g.fillStyle = GREEN_D;
    g.fillText(`PK ${this.peakG.toFixed(1)}`, x - bw / 2 - 74 * sc, y + 16 * sc);
    g.fillStyle = GREEN;
    // mach small under hull
    g.textAlign = 'center';
    g.font = `600 ${Math.round(10.5 * sc)}px ${FONT}`;
    g.fillText(`M ${mach.toFixed(2)}   ·   ${(P.speed * 3.6 / 1.852).toFixed(0)} KTS TRUE`, x, y + 16 * sc);

    // fuel state (burns faster in AB; empty tanks = engine out)
    const fuelPct = P.fuelMax > 0 ? P.fuel / P.fuelMax : 1;
    g.fillStyle = fuelPct < 0.1 ? RED : fuelPct < 0.3 ? AMBER : GREEN;
    g.fillText(`FUEL ${Math.round(P.fuel)} KG`, x, y + 27 * sc);

    // weapons panel (right)
    const wx = W - 16 * sc;
    g.textAlign = 'right';
    g.font = `700 ${Math.round(13 * sc)}px ${FONT}`;
    const lock = ctx.weapons.lockTarget && ctx.weapons.locked;
    g.fillStyle = P.ammo > 60 ? GREEN : AMBER;
    g.fillText(`GUN ${String(P.ammo).padStart(3, '0')}`, wx, H - 74 * sc);
    g.fillStyle = P.missiles > 0 ? (lock ? RED : GREEN) : '#666';
    g.fillText(`MSL ${P.missiles}${lock ? ' ◆LOCK' : ''}`, wx, H - 54 * sc);
    g.fillStyle = P.flares > 0 ? GREEN : '#666';
    g.fillText(`FLR ${P.flares}`, wx, H - 34 * sc);
    // landing-gear lamps: three greens = down & locked (nose / left / right)
    if (P.gearVis > 0.03 || P.gearDown) {
      const gy = H - 16 * sc;
      g.textAlign = 'right';
      g.font = `700 ${Math.round(9.5 * sc)}px ${FONT}`;
      g.fillStyle = P.gearVis > 0.92 ? GREEN : AMBER;
      g.fillText('GEAR', wx, gy - 8 * sc);
      for (let i = 0; i < 3; i++) {
        g.fillStyle = P.gearVis > 0.92 ? '#8dff5a' : P.gearVis > 0.05 ? '#ffc14d' : 'rgba(80,90,80,0.5)';
        const lx = wx - (3 - i) * 14 * sc;
        g.fillRect(lx, gy, 10 * sc, 6 * sc);
        g.strokeStyle = 'rgba(4,10,6,0.85)'; g.lineWidth = 1;
        g.strokeRect(lx, gy, 10 * sc, 6 * sc);
      }
    }
  }

  drawRadar(g, cx, cy, r, sc) {
    // backdrop
    g.save();
    g.fillStyle = 'rgba(4,12,8,0.72)';
    g.beginPath(); g.arc(cx, cy, r + 8 * sc, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(141,255,90,0.55)'; g.lineWidth = 1.6;
    g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
    g.globalAlpha = 0.3;
    g.beginPath(); g.arc(cx, cy, r * 0.5, 0, Math.PI * 2); g.stroke();
    g.beginPath();
    g.moveTo(cx - r, cy); g.lineTo(cx + r, cy);
    g.moveTo(cx, cy - r); g.lineTo(cx, cy + r);
    g.stroke();
    g.globalAlpha = 1;

    // sweep
    const sweep = ctx.time * 2.4;
    g.save();
    g.beginPath(); g.moveTo(cx, cy);
    g.arc(cx, cy, r, sweep - 0.7, sweep);
    g.closePath();
    const lg = g.createRadialGradient(cx, cy, 0, cx, cy, r);
    lg.addColorStop(0, 'rgba(141,255,90,0.25)');
    lg.addColorStop(1, 'rgba(141,255,90,0.02)');
    g.fillStyle = lg;
    g.fill();
    g.restore();
    g.strokeStyle = 'rgba(141,255,90,0.8)';
    g.beginPath(); g.moveTo(cx, cy);
    g.lineTo(cx + Math.cos(sweep) * r, cy + Math.sin(sweep) * r);
    g.stroke();

    // player at center (heading-up)
    const P = ctx.player;
    const heading = Math.atan2(P.fwd.x, -P.fwd.z);
    const cos = Math.cos(heading), sin = Math.sin(heading);
    const range = 10000;
    const k = r / range;
    const toBlip = (px, pz) => {
      const dx = px - P.pos.x, dz = pz - P.pos.z;
      const rx = dx * cos + dz * sin;
      const rz = -dx * sin + dz * cos;
      return [cx + rx * k, cy + rz * k];
    };

    g.fillStyle = GREEN;
    // enemies
    for (const e of ctx.enemies.list) {
      if (e.dead) continue;
      let [bx, by] = toBlip(e.pos.x, e.pos.z);
      const d = Math.hypot(bx - cx, by - cy);
      if (d > r - 4) { // clamp to edge
        const a = Math.atan2(by - cy, bx - cx);
        bx = cx + Math.cos(a) * (r - 5); by = cy + Math.sin(a) * (r - 5);
        g.fillStyle = 'rgba(255,70,70,0.65)';
        g.beginPath(); g.arc(bx, by, 2.6 * sc, 0, Math.PI * 2); g.fill();
        g.fillStyle = GREEN;
        continue;
      }
      const locked = e === ctx.weapons.lockTarget;
      g.fillStyle = locked ? '#ff4d4d' : '#ff8080';
      g.beginPath();
      g.moveTo(bx, by - 4 * sc); g.lineTo(bx + 3.6 * sc, by + 3 * sc); g.lineTo(bx - 3.6 * sc, by + 3 * sc);
      g.closePath(); g.fill();
    }
    // missiles
    for (const m of ctx.weapons.missiles) {
      let [bx, by] = toBlip(m.pos.x, m.pos.z);
      const d = Math.hypot(bx - cx, by - cy);
      if (d > r - 4) {
        const a = Math.atan2(by - cy, bx - cx);
        bx = cx + Math.cos(a) * (r - 6); by = cy + Math.sin(a) * (r - 6);
      }
      g.fillStyle = m.fromPlayer ? '#ffd050' : (Math.sin(ctx.time * 14) > 0 ? '#ff4d4d' : '#8a1f1f');
      g.fillRect(bx - 2.4 * sc, by - 2.4 * sc, 4.8 * sc, 4.8 * sc);
    }
    // player triangle
    g.fillStyle = '#eaffdf';
    g.beginPath();
    g.moveTo(cx, cy - 6 * sc);
    g.lineTo(cx + 4.6 * sc, cy + 5 * sc);
    g.lineTo(cx - 4.6 * sc, cy + 5 * sc);
    g.closePath(); g.fill();

    // labels
    g.fillStyle = 'rgba(141,255,90,0.75)';
    g.font = `600 ${Math.round(9.5 * sc)}px ${FONT}`;
    g.textAlign = 'center'; g.textBaseline = 'bottom';
    g.fillText('RADAR 10km', cx, cy - r - 12 * sc);
    g.textAlign = 'center'; g.textBaseline = 'top';
    g.fillText('N-UP', cx, cy + r + 4 * sc);
    g.restore();
  }

  drawScore(g, W, sc) {
    const x = W - 16 * sc;
    g.textAlign = 'right'; g.textBaseline = 'top';
    g.font = `700 ${Math.round(15 * sc)}px ${FONT}`;
    g.fillStyle = GREEN;
    g.fillText(String(ctx.score).padStart(6, '0'), x, 16 * sc);
    g.font = `600 ${Math.round(11 * sc)}px ${FONT}`;
    g.fillStyle = 'rgba(141,255,90,0.75)';
    const wave = Math.min(ctx.waveIdx + 1, TOTAL_WAVES) || 1;
    g.fillText(`ওয়েভ ${wave}/${TOTAL_WAVES}  ·  ধ্বংস ${ctx.kills}`, x, 36 * sc);
    // accuracy
    const acc = ctx.shots > 0 ? Math.round(ctx.hits / ctx.shots * 100) : 0;
    g.fillText(`নিখুঁততা ${acc}%`, x, 52 * sc);
  }

  drawFeed(g, W, sc, dt) {
    g.textAlign = 'left'; g.textBaseline = 'top';
    g.font = `600 ${Math.round(12.5 * sc)}px ${FONT}`;
    let y = 16 * sc;
    for (const f of ctx.feed) {
      f.t += dt;
      const a = f.t > f.ttl - 0.6 ? clamp((f.ttl - f.t) / 0.6, 0, 1) : 1;
      if (a <= 0) continue;
      g.globalAlpha = a;
      g.fillStyle = f.text.startsWith('+') ? '#8dff5a' : '#ffc14d';
      g.fillText(f.text, 16 * sc, y);
      y += 18 * sc;
    }
    g.globalAlpha = 1;
    ctx.feed = ctx.feed.filter(f => f.t < f.ttl);
  }

  drawCockpitFrame(g, W, H, sc) {
    // dashboard
    const grad = g.createLinearGradient(0, H - 110 * sc, 0, H);
    grad.addColorStop(0, 'rgba(10,14,12,0)');
    grad.addColorStop(0.35, 'rgba(8,11,9,0.96)');
    grad.addColorStop(1, '#050706');
    g.fillStyle = grad;
    g.fillRect(0, H - 110 * sc, W, 110 * sc);
    // canopy rails (left / right)
    g.fillStyle = 'rgba(7,10,8,0.95)';
    const rw = 30 * sc;
    g.beginPath();
    g.moveTo(0, 0); g.lineTo(rw + 14 * sc, 0);
    g.lineTo(rw * 0.4, H); g.lineTo(0, H);
    g.closePath(); g.fill();
    g.beginPath();
    g.moveTo(W, 0); g.lineTo(W - rw - 14 * sc, 0);
    g.lineTo(W - rw * 0.4, H); g.lineTo(W, H);
    g.closePath(); g.fill();
    // top bow
    g.beginPath();
    g.moveTo(0, 0); g.lineTo(W, 0); g.lineTo(W, 26 * sc);
    g.quadraticCurveTo(W / 2, 52 * sc, 0, 26 * sc);
    g.closePath(); g.fill();
    // subtle glass tint
    const vg = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.max(W, H) * 0.75);
    vg.addColorStop(0, 'rgba(20,40,30,0)');
    vg.addColorStop(1, 'rgba(8,20,14,0.4)');
    g.fillStyle = vg;
    g.fillRect(0, 0, W, H);
    // rail highlight
    g.strokeStyle = 'rgba(141,255,90,0.25)';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(rw + 14 * sc, 0); g.lineTo(rw * 0.4, H);
    g.moveTo(W - rw - 14 * sc, 0); g.lineTo(W - rw * 0.4, H);
    g.stroke();
  }
}
