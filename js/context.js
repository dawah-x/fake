// FALCON STRIKE — shared context (leaf module, no dependencies)
export const ctx = {
  state: 'loading', // loading | menu | playing | paused | over
  scene: null, camera: null, renderer: null, composer: null,
  world: null, player: null, enemies: null, weapons: null, audio: null, hud: null,
  camMode: 'chase', // chase | cockpit
  score: 0, kills: 0, shots: 0, hits: 0,
  wave: 0, waveIdx: -1,
  time: 0,
  shake: 0,
  hitFlash: 0,
  zoneWarn: false,
  enemyLocking: false,
  feed: [],
  keys: new Set(),
  mouse: { x: 0, y: 0, down: false, rdown: false },
  stickX: 0, stickY: 0, // virtual-stick deflection (HUD indicator)
  muted: false,
  feedMsg(text) {
    this.feed.unshift({ text, t: 0, ttl: 3.2 });
    if (this.feed.length > 5) this.feed.pop();
  },
};
