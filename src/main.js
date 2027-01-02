import * as THREE from 'three';
import { TEAMS, DT, PITCH, BALL } from './core/constants.js';
import { isTouchDevice, isLowEndDevice, fxPick as pick, fxRand as rand, seedRandom } from './core/util.js';
import { load, save } from './core/storage.js';
import { buildPitch } from './world/pitch.js';
import { Goal } from './world/goal.js';
import { Stadium } from './world/stadium.js';
import { Weather } from './world/weather.js';
import { Ball } from './actors/ball.js';
import { Effects } from './fx/effects.js';
import { Sound } from './audio/audio.js';
import { Input } from './game/input.js';
import { Match } from './game/match.js';
import { Cup } from './game/cup.js';
import { Training } from './game/training.js';
import { Progress, TROPHIES } from './game/progress.js';
import { CameraRig } from './game/camera.js';
import { Hud } from './ui/hud.js';
import { ShareCard } from './ui/share.js';
import { loadHumanAssets } from './actors/humanModel.js';

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
if (params.has('seed')) seedRandom(Number(params.get('seed')));
const touch = isTouchDevice();
document.body.classList.toggle('touch', touch);
const quality = params.get('quality') || (isLowEndDevice() ? 'low' : touch ? 'medium' : 'high');

// ---------- renderer & world ----------
const canvas = $('#game');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: quality !== 'low', powerPreference: 'high-performance' });
} catch (e) {
  // no WebGL: say so instead of loading forever, and let the error stop the rest of the start-up
  $('#loading .spinner').classList.add('hidden');
  $('#no-webgl').classList.remove('hidden');
  throw e;
}
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
const maxDpr = quality === 'high' ? 2 : quality === 'medium' ? 1.5 : 1;
let dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
renderer.setPixelRatio(dpr);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.3, 1200);
const rig = new CameraRig(camera);
const pitch = buildPitch(scene, renderer);
const goals = [new Goal(scene, -1), new Goal(scene, 1)];
const ball = new Ball(scene);
const fx = new Effects(scene, quality);
const sound = new Sound();
const hud = new Hud();
const input = new Input(document);
const BASE_ROLL = BALL.rollFriction;

const sel = { home: 0, away: 1, difficulty: 'normal', duration: 240, size: 7, mode: 'quick' };
const settings = { sky: 'random', weather: 'clear', assist: 'on', motion: 'full', colorblind: 'off', bigbuttons: 'off', lefty: 'off', volume: '1' };
try {
  Object.assign(sel, JSON.parse(load('kickstorm.sel') || '{}'));
  Object.assign(settings, JSON.parse(load('kickstorm.settings') || '{}'));
} catch (e) {
  /* ignore */
}
if (touch && sel.mode === 'versus') sel.mode = 'quick';
// a first-time player starts on Easy
if (!load('kickstorm.sel') && !load('kickstorm.record')) sel.difficulty = 'easy';
const stadium = new Stadium(scene, quality, TEAMS[sel.home], TEAMS[sel.away]);
const weather = new Weather(scene, renderer, stadium, quality);

let match = null;
let cup = null;
let training = null;
let lastEventTypes = [];
let saveCalloutTO = 0;
let paused = false;
let muted = false;
let simTime = 0;
let slowmo = 1;
let hitStop = 0;
let clipping = false; // a goal clip is being drawn: the renderer has the clip's size, not the window's
let replayGoal = null; // the goal the current replay shows
let myGoal = null; // the last goal a person scored in this match, offered again at full time
const colA = new THREE.Color();
const colB = new THREE.Color();
const reduced = () => settings.motion === 'reduced';

function resize() {
  if (clipping) return;
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  rig.resize(w / h);
  document.body.classList.toggle('portrait', h > w);
}
window.addEventListener('resize', resize);
// no pinch or double-tap zoom anywhere in the game (iOS ignores the viewport tag for this)
for (const ev of ['gesturestart', 'gesturechange', 'gestureend', 'dblclick']) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
document.addEventListener('touchmove', (e) => e.touches && e.touches.length > 1 && e.preventDefault(), { passive: false });
window.addEventListener('orientationchange', () => setTimeout(resize, 200));
if (window.visualViewport) window.visualViewport.addEventListener('resize', resize);
resize();

// ---------- settings ----------
function applySettings() {
  document.body.classList.toggle('big-buttons', settings.bigbuttons === 'on');
  document.body.classList.toggle('lefty', settings.lefty === 'on');
  document.body.classList.toggle('reduced-motion', reduced());
  if (!muted) sound.setVolume(Number(settings.volume));
  for (const seg of document.querySelectorAll('[data-set]')) {
    for (const b of seg.querySelectorAll('button')) b.classList.toggle('on', settings[seg.dataset.set] === b.dataset.v);
  }
  save('kickstorm.settings', JSON.stringify(settings));
}
for (const seg of document.querySelectorAll('[data-set]')) {
  seg.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    settings[seg.dataset.set] = b.dataset.v;
    applySettings();
    if (seg.dataset.set === 'sky' || seg.dataset.set === 'weather') applyWeather(true);
  });
}

function pickWeather() {
  const sky = settings.sky === 'random' ? pick(['day', 'dusk', 'night', 'night']) : settings.sky;
  const w = settings.weather === 'random' ? pick(['clear', 'clear', 'rain', 'snow']) : settings.weather;
  return { sky, weather: w };
}
function applyWeather(instant) {
  const w = pickWeather();
  weather.set(w, instant);
  BALL.rollFriction = BASE_ROLL * weather.ballFriction;
}

// Colour-blind friendly: if the two kits are too close in brightness, the away side wears white or black.
function kitsFor(home, away) {
  const lum = (c) => {
    const k = new THREE.Color(c);
    return 0.2126 * k.r + 0.7152 * k.g + 0.0722 * k.b;
  };
  if (settings.colorblind !== 'on') return [home, away];
  if (Math.abs(lum(home.kit) - lum(away.kit)) > 0.35) return [home, away];
  const dark = lum(home.kit) > 0.45;
  const alt = { ...away, kit: dark ? '#101010' : '#f4f4f4', kit2: dark ? '#f4f4f4' : '#101010', shorts: dark ? '#101010' : '#f4f4f4', socks: dark ? '#101010' : '#f4f4f4', pattern: 0 };
  return [home, alt];
}

// ---------- menu ----------
function drawPick(id, idx) {
  const t = TEAMS[idx];
  const el = $(id);
  el.querySelector('.shirt').style.background = `linear-gradient(90deg, ${t.kit} 0 42%, ${t.kit2} 42% 58%, ${t.kit} 58%)`;
  el.querySelector('.tname').textContent = t.name;
}
function refreshMenu() {
  if (sel.away === sel.home) sel.away = (sel.home + 1) % TEAMS.length;
  drawPick('#pick-home', sel.home);
  drawPick('#pick-away', sel.away);
  for (const seg of document.querySelectorAll('[data-opt]')) {
    const opt = seg.dataset.opt;
    for (const b of seg.querySelectorAll('button')) b.classList.toggle('on', String(sel[opt]) === b.dataset.v);
  }
  // in the cup the opponent is drawn for you; in 2 players the right side is player 2
  $('#pick-away').style.visibility = sel.mode === 'cup' ? 'hidden' : 'visible';
  $('#pick-away .tlabel').textContent = sel.mode === 'versus' ? 'PLAYER 2' : 'CPU';
  $('#pick-home .tlabel').textContent = sel.mode === 'versus' ? 'PLAYER 1' : 'YOU';
  $('[data-opt="duration"]').style.display = sel.mode === 'pens' ? 'none' : '';
  $('#btn-play').textContent = sel.mode === 'cup' ? 'START THE CUP' : sel.mode === 'pens' ? 'TAKE PENALTIES' : 'KICK OFF';
  stadium.recolor(TEAMS[sel.home], TEAMS[sel.away]);
  save('kickstorm.sel', JSON.stringify(sel));
  if (match && match.opts.demo && (match.opts.home !== TEAMS[sel.home] || match.opts.away !== TEAMS[sel.away] || match.size !== sel.size)) startDemo();
}
for (const [id, key] of [['#pick-home', 'home'], ['#pick-away', 'away']]) {
  for (const a of $(id).querySelectorAll('.arrow')) {
    a.addEventListener('click', () => {
      sound.init();
      const n = TEAMS.length;
      let v = (sel[key] + Number(a.dataset.dir) + n) % n;
      const other = key === 'home' ? sel.away : sel.home;
      if (v === other) v = (v + Number(a.dataset.dir) + n) % n;
      sel[key] = v;
      sound.whoosh(0.4);
      refreshMenu();
    });
  }
}
for (const seg of document.querySelectorAll('[data-opt]')) {
  seg.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const opt = seg.dataset.opt;
    sel[opt] = opt === 'difficulty' || opt === 'mode' ? b.dataset.v : Number(b.dataset.v);
    refreshMenu();
  });
}
$('#btn-play').addEventListener('click', () => {
  if (sel.mode === 'cup') {
    // show the draw first, so you know who you are playing
    cup = new Cup(sel.home);
    $('#menu').classList.add('hidden');
    showCup();
  } else {
    cup = null;
    startMatch();
  }
});
$('#btn-howto').addEventListener('click', () => $('#howto').classList.remove('hidden'));
$('#btn-trophies').addEventListener('click', () => showTrophies());
$('#btn-settings').addEventListener('click', () => $('#settings').classList.remove('hidden'));
for (const b of document.querySelectorAll('[data-close]')) b.addEventListener('click', () => $('#' + b.dataset.close).classList.add('hidden'));
$('#btn-pause').addEventListener('click', () => setPaused(true));
$('#btn-resume').addEventListener('click', () => setPaused(false));
$('#btn-quit').addEventListener('click', toMenu);
$('#btn-pause-controls').addEventListener('click', () => {
  $('#pausemenu').classList.add('hidden');
  showControls(false);
});
$('#btn-pause-sound').addEventListener('click', () => $('#btn-mute').click());
$('#btn-again').addEventListener('click', () => {
  if (cup && cup.stage === 'out') cup = new Cup(sel.home);
  startMatch();
});
$('#btn-menu').addEventListener('click', toMenu);
$('#btn-cup-next').addEventListener('click', () => {
  if (!cup || cup.stage === 'out' || cup.stage === 'won') cup = new Cup(sel.home);
  startMatch();
});
$('#btn-cup-menu').addEventListener('click', () => {
  cup = null;
  toMenu();
});
$('#btn-mute').addEventListener('click', () => {
  muted = !muted;
  sound.setMuted(muted);
  if (!muted) sound.setVolume(Number(settings.volume));
  $('#btn-mute').textContent = muted ? '🔇' : '🔊';
  $('#btn-pause-sound').textContent = muted ? 'Sound: off' : 'Sound: on';
});
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyV' && !share.open && match && match.state === 'replay') return shareGoal(replayGoal);
  if (e.code === 'Escape' || e.code === 'KeyP') {
    if (share.open) return e.code === 'Escape' && share.close();
    if (controlsOpen) return;
    if (match && !match.opts.demo && match.state !== 'fulltime') setPaused(!paused);
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && match && !match.opts.demo && match.state === 'play') setPaused(true);
});
document.addEventListener('pointerdown', () => sound.init(), { once: false });

// controls card: shown before the first kick-off, and any time from the ? button
let controlsOpen = false;
function showControls(beforeKickoff) {
  if (!match || match.opts.demo) return;
  document.body.classList.toggle('duo', match.humans.length === 2);
  document.body.classList.toggle('pens-mode', match.opts.mode === 'shootout');
  $('#btn-controls-ok').textContent = beforeKickoff ? 'Got it, kick off' : 'Back to the game';
  $('#controls').classList.remove('hidden');
  controlsOpen = true;
  paused = true;
}
let pendingTitle = null;
function hideControls() {
  $('#controls').classList.add('hidden');
  controlsOpen = false;
  paused = false;
  if (pendingTitle) {
    hud.callout(pendingTitle);
    pendingTitle = null;
  }
  save('kickstorm.controlsSeen', '1');
}
$('#btn-controls-ok').addEventListener('click', hideControls);
$('#btn-help').addEventListener('click', () => {
  if (controlsOpen) hideControls();
  else showControls(false);
});
window.addEventListener('keydown', (e) => {
  if (controlsOpen && (e.code === 'Enter' || e.code === 'Space' || e.code === 'Escape')) {
    e.preventDefault();
    hideControls();
  }
});

function setPaused(p) {
  paused = p;
  $('#pausemenu').classList.toggle('hidden', !p);
}

// ---------- share a goal ----------
let beforeClip = null;
const share = new ShareCard({
  quality,
  isPortrait: () => window.innerHeight > window.innerWidth,
  // borrow the match's players, ball and camera for the clip, and put them back afterwards
  begin(goal, w, h) {
    beforeClip = {
      players: match.teams.map((t) => t.players.map((p) => p.snapshot())),
      pos: ball.pos.clone(),
      turn: ball.mesh.quaternion.clone(),
      hot: ball.hot,
      frames: match.replayFrozen,
      step: match.replayStep,
      camera: rig.mode,
    };
    clipping = true;
    match.replayFrozen = goal.frames;
    fx.setMarker(null, '#fff', false);
    fx.setMarker2(null, '#fff', false);
    fx.setAim(null);
    fx.setTarget(null);
    rig.trauma = 0;
    rig.mode = 'replay';
    rig.modeT = 0;
    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    rig.resize(w / h);
  },
  draw(step, dt) {
    match.replayStep = step;
    match.applyReplayFrame();
    renderWorld(dt, 0);
    return canvas;
  },
  end() {
    const b = beforeClip;
    match.teams.forEach((t, i) => t.players.forEach((p, k) => p.applySnapshot(b.players[i][k])));
    ball.pos.copy(b.pos);
    ball.mesh.quaternion.copy(b.turn);
    ball.hot = b.hot;
    match.replayFrozen = b.frames;
    match.replayStep = b.step;
    rig.setMode(b.camera);
    rig.snap();
    clipping = false;
    renderer.setPixelRatio(dpr);
    resize();
  },
});
function shareGoal(goal) {
  if (!goal || share.open) return;
  paused = true;
  share.show(goal, () => {
    paused = false;
    // the clip was the replay, so go straight on to the kick-off
    if (match.state === 'replay') match.toState('post');
  });
}
$('#btn-share-goal').addEventListener('click', () => shareGoal(replayGoal));
// a tap anywhere on the pitch skips the celebration and the replay
for (const el of [$('#game'), $('#stick-zone'), $('#letterbox')]) {
  el.addEventListener('pointerdown', (e) => {
    if (e.target.closest && e.target.closest('#btn-share-goal')) return;
    if (match && !training && (match.state === 'goal' || match.state === 'replay')) match.skipRequested = true;
  });
}
$('#btn-share-last').addEventListener('click', () => shareGoal(myGoal));

// Full screen: the Fullscreen API where the browser has it (Android, desktop, iPad).
// iPhone Safari has none for a page, so there the game fills the visible area and
// suggests Add to Home Screen once, which opens it without the browser bars.
const fsEl = document.documentElement;
const fsAvailable = !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
const isFs = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
const standalone = window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: fullscreen)').matches || navigator.standalone;
const isIOS = /iP(hone|od|ad)/.test(navigator.platform) || (navigator.userAgent.includes('Mac') && 'ontouchend' in document);
function goFullscreen() {
  if (!fsAvailable || isFs() || params.has('manual')) return;
  const req = fsEl.requestFullscreen || fsEl.webkitRequestFullscreen;
  try {
    const r = req.call(fsEl, { navigationUI: 'hide' });
    if (r && r.catch) r.catch(() => {});
  } catch (e) {
    /* refused: keep playing in the page */
  }
}
function exitFullscreen() {
  const ex = document.exitFullscreen || document.webkitExitFullscreen;
  if (ex && isFs()) ex.call(document);
}
// iPhone (any browser) has no page full screen: the button explains Add to Home Screen instead
const fsHelp = !fsAvailable && isIOS && !standalone;
function syncFsButtons() {
  const on = isFs();
  for (const b of document.querySelectorAll('.fs-btn')) {
    b.classList.toggle('hidden', !fsAvailable && !fsHelp);
    b.classList.toggle('on', on);
    b.setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
    b.title = on ? 'Exit full screen' : 'Full screen';
  }
  setTimeout(resize, 120);
}
for (const b of document.querySelectorAll('.fs-btn'))
  b.addEventListener('click', () => {
    if (fsHelp) return $('#a2hs').classList.remove('hidden');
    return isFs() ? exitFullscreen() : goFullscreen();
  });
// on phones that can, go full screen from the very first tap
if (touch && fsAvailable) document.addEventListener('click', () => goFullscreen(), { once: true, capture: true });
document.addEventListener('fullscreenchange', syncFsButtons);
document.addEventListener('webkitfullscreenchange', syncFsButtons);
syncFsButtons();
if (fsHelp && !load('kickstorm.a2hs')) {
  // once, the first time: show how to get full screen on iPhone
  save('kickstorm.a2hs', '1');
  setTimeout(() => $('#a2hs').classList.remove('hidden'), 1200);
}

// In portrait we suggest turning the phone for a few seconds, but you can play either way.
let rotateShown = false;
function suggestLandscape() {
  if (rotateShown || !touch || window.innerHeight <= window.innerWidth) return;
  rotateShown = true;
  const el = $('#rotate');
  el.classList.remove('hidden');
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 3000);
  setTimeout(() => el.classList.add('hidden'), 3500);
}

const progress = new Progress();
progress.onUnlock = (t) => {
  const el = $('#trophy-pop');
  el.querySelector('b').textContent = t.name;
  el.querySelector('span').textContent = t.how;
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
  if (navigator.vibrate && touch) navigator.vibrate([20, 40, 20]);
  refreshRecord();
};

function refreshRecord() {
  const r = progress.record;
  const el = $('#menu-record');
  if (!el) return;
  el.classList.remove('hidden');
  el.querySelector('.rec').textContent = `${r.won}W ${r.drawn}D ${r.lost}L`;
  el.querySelector('.stars').textContent = r.stars;
  el.querySelector('.tro').textContent = `${progress.count} / ${TROPHIES.length}`;
}

function showTrophies() {
  $('#trophies .list').innerHTML = TROPHIES.map((t) => `<div class="tro ${progress.trophies.has(t.id) ? 'got' : ''}"><i></i><div><b>${t.name}</b><span>${t.how}</span></div></div>`).join('');
  $('#trophies .count').textContent = `${progress.count} of ${TROPHIES.length} unlocked`;
  $('#trophies').classList.remove('hidden');
}

function startMatch() {
  sound.init();
  training = null;
  document.body.classList.remove('training');
  $('#coach').classList.add('hidden');
  $('#train-done').classList.add('hidden');
  goFullscreen();
  replayGoal = myGoal = null;
  if (match) match.dispose();
  const homeIdx = sel.home;
  const awayIdx = cup ? cup.nextOpponent : sel.away;
  const [home, away] = kitsFor(TEAMS[homeIdx], TEAMS[awayIdx]);
  stadium.recolor(TEAMS[homeIdx], TEAMS[awayIdx]);
  colA.set(home.kit);
  colB.set(away.kit);
  const versus = sel.mode === 'versus' && !touch;
  input.setTwoPlayer(versus);
  applyWeather(true);
  match = new Match(
    { scene, ball, goals, sound, fx, stadium, hud, camera: rig },
    {
      home,
      away,
      difficulty: sel.difficulty,
      duration: sel.duration,
      size: sel.size,
      goldenGoal: false,
      penaltiesOnDraw: !!cup,
      mode: sel.mode === 'pens' ? 'shootout' : 'match',
      twoPlayer: versus,
      assist: settings.assist === 'on',
    },
  );
  match.teams[0].kitColor = home.kit;
  match.teams[1].kitColor = away.kit;
  progress.start(match, !versus);
  hud.setTeams(home, away);
  hud.show(true);
  hud.goalBanner(null);
  hud.replay(false);
  hud.shootout(null);
  hud.weather(weather.label.toUpperCase());
  $('#touch').classList.toggle('hidden', !touch);
  if (input.restStick) setTimeout(input.restStick, 0);
  for (const s of ['#menu', '#fulltime', '#pausemenu', '#cup']) $(s).classList.add('hidden');
  paused = false;
  rig.setMode('intro');
  suggestLandscape();
  stadium.cheer(0, 0.6);
  stadium.cheer(1, 0.6);
  sound.crowdSwell(1, 4);
  // first time, or new to two players: show the controls before kick-off
  const seen = load('kickstorm.controlsSeen');
  const seenDuo = load('kickstorm.duoSeen');
  const title = cup ? `${cup.stageName.toUpperCase()}` : sel.mode === 'pens' ? 'PENALTY SHOOTOUT' : `${home.short}  VS  ${away.short}`;
  if (!seen || (versus && !seenDuo)) {
    showControls(true);
    pendingTitle = title; // shown once the card is closed
  } else hud.callout(title);
  if (versus) save('kickstorm.duoSeen', '1');
  resize();
}

// ---------- training ----------
const coach = {
  el: $('#coach'),
  // a TV-style cut: the camera jumps, the screen dips for a moment and says what happened
  cut(label = '', team = null) {
    // one cut, one label: a kick-off set twice in a row only shows once
    const now = performance.now();
    if (label && label === this._lastCut && now - this._lastCutT < 1500) return;
    this._lastCut = label;
    this._lastCutT = now;
    if (label && team) label = `${label} · ${team.info.short}`;
    rig.snap();
    hud.clearCallouts();
    const f = $('#fade');
    f.querySelector('b').textContent = label;
    f.classList.remove('go');
    void f.offsetWidth;
    f.classList.add('go');
  },
  device() {
    if (touch) return 'touch';
    const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter((x) => x && x.connected) : [];
    return pads.length ? 'pad' : 'keys';
  },
  show(step, total, title, text) {
    hud.goalBanner(null);
    const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    this.el.querySelector('.c-step').textContent = `TRAINING  ${step} / ${total}`;
    this.el.querySelector('.c-title').textContent = title;
    this.el.querySelector('.c-text').innerHTML = esc(text).replace(/\[([^\]]+)\]/g, '<span class="cap">$1</span>');
    this.el.querySelector('.c-praise').textContent = '';
    this.el.querySelector('.c-next').classList.add('hidden');
    this.el.querySelector('.c-praise').classList.remove('hidden');
    this.el.classList.remove('success');
    this.el.classList.remove('hidden');
  },
  praise(text, success) {
    this.el.classList.toggle('success', !!success);
    if (success) {
      stadium.cheer(0, 0.8);
      if (training && training.match.teams[0].active) fx.confetti(training.match.teams[0].active.pos.x, training.match.teams[0].active.pos.z, ['#7dff8a', '#ffffff', '#ffd23f'], 50);
    }
    this.el.querySelector('.c-praise').textContent = (success ? '✓ ' : '') + text;
    this.el.classList.remove('pulse');
    void this.el.offsetWidth;
    this.el.classList.add('pulse');
    sound.crowdSwell(0.5, 1.2);
  },
  countdown(nextTitle, n) {
    const row = this.el.querySelector('.c-next');
    row.classList.remove('hidden');
    this.el.querySelector('.c-praise').classList.add('hidden');
    row.querySelector('span').textContent = `✓ Next: ${nextTitle} in ${n}`;
  },
  done() {
    progress.unlock('trained');
    save('kickstorm.trained', '1');
    save('kickstorm.controlsSeen', '1');
    save('kickstorm.learnt', '1');
    learnt = true;
    this.el.classList.add('hidden');
    $('#touch').classList.add('hidden');
    $('#train-done').classList.remove('hidden');
    paused = true;
  },
};

function startTraining() {
  sound.init();
  goFullscreen();
  if (match) match.dispose();
  cup = null;
  for (const s2 of ['#menu', '#fulltime', '#pausemenu', '#cup', '#train-offer', '#train-done', '#controls']) $(s2).classList.add('hidden');
  const home = TEAMS[sel.home];
  const away = TEAMS[sel.away];
  stadium.recolor(home, away);
  colA.set(home.kit);
  colB.set(away.kit);
  input.setTwoPlayer(false);
  weather.set({ sky: 'day', weather: 'clear' }, true);
  BALL.rollFriction = BASE_ROLL;
  match = new Match({ scene, ball, goals, sound, fx, stadium, hud, camera: rig }, { home, away, difficulty: 'easy', duration: 1e9, size: 5, training: true, assist: false });
  match.teams[0].kitColor = home.kit;
  match.teams[1].kitColor = away.kit;
  hud.setTeams(home, away);
  hud.show(true);
  hud.goalBanner(null);
  hud.replay(false);
  hud.shootout(null);
  hud.weather('');
  $("#touch").classList.toggle("hidden", !touch);
  if (input.restStick) setTimeout(input.restStick, 0);
  paused = false;
  match.toState('play');
  rig.setMode('play');
  training = new Training(match, coach);
  document.body.classList.add('training');
  suggestLandscape();
  resize();
}
$('#btn-train').addEventListener('click', startTraining);
$('#btn-offer-train').addEventListener('click', startTraining);
$('#btn-offer-skip').addEventListener('click', () => {
  save('kickstorm.trained', 'skipped');
  $('#train-offer').classList.add('hidden');
});
$('#btn-coach-skip').addEventListener('click', () => training && training.skip());
$('#btn-coach-next').addEventListener('click', () => training && training.advance());
$('#btn-done-play').addEventListener('click', () => {
  training = null;
  sel.mode = 'quick';
  refreshMenu();
  startMatch();
});
$('#btn-done-menu').addEventListener('click', () => {
  training = null;
  toMenu();
});

function toMenu() {
  paused = false;
  training = null;
  document.body.classList.remove('training');
  $('#coach').classList.add('hidden');
  $('#train-done').classList.add('hidden');
  controlsOpen = false;
  $('#controls').classList.add('hidden');
  hud.show(false);
  input.setTwoPlayer(false);
  for (const s of ['#fulltime', '#pausemenu', '#cup']) $(s).classList.add('hidden');
  $('#menu').classList.remove('hidden');
  startDemo();
  resize();
}

// CPU vs CPU match that plays behind the menu.
function startDemo() {
  if (match) match.dispose();
  const home = TEAMS[sel.home];
  const away = TEAMS[sel.away];
  colA.set(home.kit);
  colB.set(away.kit);
  BALL.rollFriction = BASE_ROLL;
  match = new Match({ scene, ball, goals, sound, fx, stadium, hud, camera: rig }, { home, away, difficulty: 'normal', duration: 1e9, size: sel.size, demo: true });
  match.toState('kickoff');
  rig.setMode('play');
}

// ---------- match events -> sound, effects, HUD ----------
const lines = {
  long: ['WHAT A STRIKE!', 'FROM DISTANCE!', 'ROCKET!', 'UNSTOPPABLE!'],
  header: ['THUNDERING HEADER!', 'HEADED HOME!'],
  normal: ['CLINICAL!', 'BACK OF THE NET!', 'WHAT A FINISH!', 'BURIED IT!'],
  save: ['WHAT A SAVE!', 'DENIED!', 'FINGERTIPS!', 'BRILLIANT STOP!'],
  miss: ['SO CLOSE!', 'JUST WIDE!', 'OFF THE TARGET!'],
  post: ['OFF THE WOODWORK!', 'RATTLES THE POST!'],
  pen: ['SCORES!', 'COOL AS YOU LIKE!', 'NO MISTAKE!'],
  penMiss: ['SAVED!', 'MISSED!', 'DENIED!'],
};
const isHuman = (ti) => match && match.teams[ti] && match.teams[ti].human;
const shake = (v) => !reduced() && rig.shake(v);

// a short buzz on phones that support it for the moments you feel in your hands
function haptic(e) {
  if (!touch || !navigator.vibrate || settings.motion === 'reduced' || match.opts.demo) return;
  const mine = (p) => p && p.team && match.humans.includes(p.team.index);
  let pat = 0;
  if (e.type === 'goal') pat = match.humans.includes(e.team) ? [40, 40, 110] : 60;
  else if (e.type === 'kick' && mine(e.player) && e.kind === 'shoot') pat = 10 + Math.round(e.power * 18);
  else if (e.type === 'tackle' && mine(e.player)) pat = 18;
  else if (e.type === 'dodge' && mine(e.player)) pat = [12, 30, 12];
  else if (e.type === 'foul' && mine(e.player)) pat = 35;
  if (pat) {
    try {
      navigator.vibrate(pat);
    } catch {
      /* some browsers refuse vibration */
    }
  }
}

function handleEvents() {
  if (!match) return;
  const evs = match.events;
  if (training) for (const e of evs) training.onEvent(e);
  lastEventTypes = evs.map((e) => e.type);
  if (!training) for (const e of evs) progress.event(e);
  for (const e of evs) haptic(e);
  for (const e of evs) {
    switch (e.type) {
      case 'kick':
        sound.kick(e.power);
        if (e.power > 0.7) {
          shake(0.18 + (e.power - 0.7));
          fx.turf(e.player.pos.x, e.player.pos.z, e.player.dir.x, e.player.dir.z, e.power);
          if (!reduced()) hitStop = 0.05;
        }
        break;
      case 'shot':
        stadium.cheer(e.team, 0.45);
        sound.crowdSwell(0.5 + e.power * 0.4, 1.8);
        break;
      case 'ball_bounce':
        sound.bounce(e.power);
        break;
      case 'ball_post':
        sound.post(e.power);
        shake(0.3);
        fx.sparks(ball.pos.x, ball.pos.y, ball.pos.z, '#ffffff', 24);
        if (match.state !== 'shootout') hud.callout(pick(lines.post));
        break;
      case 'ball_net':
        sound.net(e.power);
        break;
      case 'whistle':
        sound.whistle(e.kind);
        break;
      case 'goal': {
        clearTimeout(saveCalloutTO);
        hud.clearCallouts();
        const team = match.teams[e.team];
        const t = team.info;
        hud.setScore(match.score[0], match.score[1], e.team);
        replayGoal = {
          home: match.teams[0].info,
          away: match.teams[1].info,
          score: match.score.slice(),
          team: t,
          teamIndex: e.team,
          number: e.scorer.number,
          ownGoal: e.ownGoal,
          clock: match.goldenGoal ? 'GOLDEN GOAL' : `${Math.min(90, Math.floor((match.time / match.duration) * 90) + 1)}'`,
          frames: [],
        };
        const big = e.from > 22 ? 'long' : e.header ? 'header' : 'normal';
        // a goal against you against the computer is told plainly, not celebrated like your own
        const against = match.humans.length === 1 && !isHuman(e.team);
        document.body.classList.toggle('conceded', against);
        if (!training) {
          const who = e.scorer && !e.ownGoal ? `${(e.scorer.name || '').toUpperCase()} #${e.scorer.number}  ·  ` : '';
          if (against) hud.goalBanner(e.ownGoal ? 'OWN GOAL' : `${t.short} SCORE`, `${who}${t.name.toUpperCase()}`);
          else hud.goalBanner(e.ownGoal ? 'OWN GOAL!' : 'GOAL!', `${e.ownGoal ? '' : pick(lines[big]) + '   '}${who}${t.name.toUpperCase()}`);
        }
        sound.goalRoar();
        sound.whistle('short');
        stadium.cheer(e.team, 1);
        shake(against ? 0.25 : 0.7);
        if (!reduced()) slowmo = 0.3;
        if (!against) celebrate(t);
        else fx.confettiStands([t.kit, t.kit2], 220);
        rig.setMode('goal');
        stadium.drawScreen(match.teams[0].info, match.teams[1].info, match.score[0], match.score[1], '', 'GOAL!');
        break;
      }
      case 'save':
        stadium.cheer(e.team, 0.7);
        sound.crowdSwell(0.9, 2.2);
        if (match.state !== 'shootout') {
          clearTimeout(saveCalloutTO);
          const line = pick(lines.save);
          saveCalloutTO = setTimeout(() => match && match.state === 'play' && hud.callout(line), 650);
        }
        shake(0.25);
        break;
      case 'miss':
        if (e.near) {
          sound.crowdSwell(0.9, 2.4);
          hud.callout(pick(lines.miss));
        }
        break;
      case 'skill':
        if (isHuman(e.player.team.index)) hud.toast(e.name + '!', 6000);
        sound.whoosh(0.6);
        break;
      case 'dodge':
        if (isHuman(e.player.team.index)) hud.toast('NUTMEGGED!', 20000);
        stadium.cheer(e.player.team.index, 0.5);
        sound.crowdSwell(0.5, 1.4);
        break;
      case 'tackle':
        sound.kick(0.25);
        if (isHuman(e.player.team.index)) hud.toast(e.slide ? 'SLIDE TACKLE!' : 'WON IT!');
        if (e.slide) fx.turf(e.player.pos.x, e.player.pos.z, e.player.dir.x, e.player.dir.z, 1);
        break;
      case 'foul':
        sound.crowdSwell(0.8, 2);
        stadium.cheer(e.team, 0.5);
        hud.callout(e.penalty ? 'PENALTY!' : 'FOUL!', 2);
        if (e.card) setTimeout(() => hud.toast(`YELLOW CARD  ${e.player.team.info.short} #${e.player.number}`), 1600);
        break;
      case 'slide':
        sound.whoosh(0.5);
        break;
      case 'restart':
        // a throw-in, corner, goal kick or free kick: cut to it like a TV director would
        if (!match.opts.demo && !training) coach.cut({ throw: 'THROW-IN', corner: 'CORNER', goalkick: 'GOAL KICK', freekick: 'FREE KICK', kickoff: 'KICK-OFF' }[e.kind] || '', match.teams[e.team]);
        break;
      case 'kickoffSet':
        if (!match.opts.demo && !training) coach.cut('KICK-OFF', match.restart && match.restart.team);
        break;
      case 'out':
        sound.whistle('short');
        break;
      case 'dive':
        sound.whoosh(0.7);
        break;
      case 'guess':
        if (isHuman(e.team)) hud.toast(e.side === 0 ? 'STAYING CENTRAL' : 'GUESS LOCKED IN');
        break;
      case 'penaltySet':
        rig.setMode('penalty');
        coach.cut(match.state === 'shootout' ? '' : 'PENALTY');
        if (isHuman(e.team)) hud.hint(touch ? 'Aim with the stick, hold SHOOT for power. Corners are riskier' : 'Aim with A / D, hold K for power. Corners are riskier');
        else if (isHuman(1 - e.team)) hud.hint(touch ? 'Point the stick left or right, then tap DIVE' : 'Hold A or D, then press K to dive');
        break;
      case 'shootoutStart':
        hud.shootout(match.shootout.kicks, [match.teams[0].info, match.teams[1].info]);
        hud.callout('PENALTIES!');
        rig.setMode('penalty');
        break;
      case 'shootoutUpdate':
        hud.shootout(match.shootout.kicks, [match.teams[0].info, match.teams[1].info]);
        // in the penalties mode the shootout is the score
        if (match.opts.mode === 'shootout') hud.setScore(match.shootout.kicks[0].filter(Boolean).length, match.shootout.kicks[1].filter(Boolean).length, match.shootout.kicks[0].length > match.shootout.kicks[1].length ? 0 : 1);
        break;
      case 'penResult': {
        const t = match.teams[e.team].info;
        hud.hint(null);
        if (e.scored) {
          hud.callout(pick(lines.pen));
          sound.goalRoar();
          stadium.cheer(e.team, 1);
          fx.confetti(ball.pos.x, ball.pos.z, [t.kit, t.kit2], 120);
        } else {
          hud.callout(pick(lines.penMiss));
          sound.crowdSwell(1, 2.5);
          stadium.cheer(1 - e.team, 1);
        }
        break;
      }
      case 'replayStart':
        replayGoal.frames = match.replayFrozen;
        if (isHuman(replayGoal.teamIndex) && !replayGoal.ownGoal) myGoal = replayGoal;
        $('#btn-share-goal').classList.toggle('hidden', !!match.opts.demo || !replayGoal || (match.humans.length === 1 && !isHuman(replayGoal.teamIndex)));
        coach.cut('REPLAY');
        hud.goalBanner(null);
        hud.replay(true);
        rig.setMode('replay');
        slowmo = 1;
        break;
      case 'replayEnd':
        hud.replay(false);
        rig.setMode('play');
        break;
      case 'golden':
        hud.callout('GOLDEN GOAL!');
        break;
      case 'fulltime': {
        if (match.opts.demo) break;
        hud.hint(null);
        setTimeout(showFullTime, 2600);
        rig.setMode('fulltime');
        const w = match.winner();
        if (w >= 0) {
          stadium.cheer(w, 1);
          sound.goalRoar();
          celebrate(match.teams[w].info, true);
        }
        hud.callout('FULL TIME');
        break;
      }
    }
  }
  evs.length = 0;
}

function celebrate(t, big) {
  fx.confetti(ball.pos.x, ball.pos.z, [t.kit, t.kit2, '#ffffff']);
  fx.confettiStands([t.kit, t.kit2, '#ffd23f'], big ? 800 : 500);
  if (reduced()) return;
  for (let i = 0; i < (big ? 10 : 6); i++)
    setTimeout(() => fx.firework(rand(-45, 45), rand(30, 42), rand(-45, 45) * (Math.random() < 0.5 ? 1 : -1), pick([t.kit, t.kit2, '#ffd23f', '#ffffff'])), 200 + i * 380);
}

function penText(m) {
  if (!m.shootout || m.shootout.winner < 0) return '';
  const k = m.shootout.kicks;
  return `${k[0].filter(Boolean).length} - ${k[1].filter(Boolean).length} on penalties`;
}

function showFullTime() {
  if (!match) return;
  const [h, a] = match.score;
  const ht = match.teams[0].info;
  const at = match.teams[1].info;
  const w = match.winner();
  const pens = penText(match);
  const report = progress.finish();
  if (cup) {
    const pensArr = match.shootout && match.shootout.winner >= 0 ? match.shootout.kicks.map((k) => k.filter(Boolean).length) : null;
    cup.record([h, a], pensArr);
    if (cup.stage === 'won') progress.unlock('cup');
    showCup();
    hud.show(false);
    return;
  }
  $('#fulltime .h').textContent = ht.name;
  $('#fulltime .a').textContent = at.name;
  $('#fulltime .ft-score b').textContent = match.opts.mode === 'shootout' ? pens.replace(' on penalties', '') : `${h} - ${a}`;
  $('#fulltime .ft-pens').textContent = match.opts.mode === 'shootout' ? 'Penalty shootout' : pens;
  const versus = match.humans.length === 2;
  $('#fulltime .ft-result').textContent = versus
    ? w < 0
      ? 'A draw. Rematch?'
      : `${(w === 0 ? ht : at).name} win! Player ${w + 1} takes the bragging rights.`
    : w === 0
      ? 'You win! The stadium is bouncing.'
      : w === 1
        ? 'Defeat. Run it back?'
        : 'A draw. Settle it with a rematch.';
  const s = match.stats;
  const tp = s[0].poss + s[1].poss || 1;
  const rows =
    match.opts.mode === 'shootout'
      ? []
      : [
          ['Possession', Math.round((s[0].poss / tp) * 100) + '%', Math.round((s[1].poss / tp) * 100) + '%'],
          ['Shots', s[0].shots, s[1].shots],
          ['On target', s[0].onTarget, s[1].onTarget],
          ['Passes', s[0].passes, s[1].passes],
          ['Tackles won', s[0].tackles, s[1].tackles],
          ['Fouls', match.fouls[0], match.fouls[1]],
        ];
  $('#fulltime .ft-stats').innerHTML = rows.map((r) => `<tr><td>${r[1]}</td><td>${r[0]}</td><td>${r[2]}</td></tr>`).join('');
  showReport(report);
  $('#btn-share-last').classList.toggle('hidden', !myGoal);
  $('#fulltime').classList.remove('hidden');
  hud.show(false);
}

// stars, player of the match, scorers and new trophies on the full-time card
function showReport(rep) {
  const starsEl = $('#fulltime .ft-stars');
  const potmEl = $('#fulltime .ft-potm');
  const scEl = $('#fulltime .ft-scorers');
  const newEl = $('#fulltime .ft-new');
  for (const el of [starsEl, potmEl, scEl, newEl]) el.innerHTML = '';
  if (!rep) return;
  starsEl.innerHTML = rep.stars.map((st, i) => `<div class="star ${st.lit ? 'lit' : ''}" style="animation-delay:${0.25 + i * 0.35}s"><i></i><span>${st.text}</span></div>`).join('');
  if (rep.starsWon && navigator.vibrate && touch) setTimeout(() => navigator.vibrate(rep.starsWon === 3 ? [30, 60, 30, 60, 80] : [30, 60, 30]), 400);
  if (rep.potm) potmEl.innerHTML = `<em>Player of the match</em><b>${rep.potm.player.name || ''} <small>#${rep.potm.player.number} ${match.teams[match.userTeam].info.short}</small></b><span>${rep.potm.why}</span>`;
  // each scorer once, with the minutes of their goals: "Reyes 20' 26' 38'"
  const bySide = [new Map(), new Map()];
  for (const g of rep.scorers) {
    const who = g.own ? 'Own goal' : g.player.name || '#' + g.player.number;
    const minute = `${Math.min(90, (parseInt(g.min, 10) || 0) + 1)}'`;
    const m = bySide[g.team];
    m.set(who, (m.get(who) || []).concat(minute));
  }
  const side = (m) => [...m].map(([who, mins]) => `${who} <span>${mins.join(' ')}</span>`).join('<br>') || '&nbsp;';
  if (rep.scorers.length) scEl.innerHTML = `<div>${side(bySide[0])}</div><div>${side(bySide[1])}</div>`;
  if (rep.newTrophies.length) newEl.innerHTML = `<em>New trophies</em>` + rep.newTrophies.map((t) => `<span>${t.name}</span>`).join('');
  refreshRecord();
}

function showCup() {
  const T = (i) => TEAMS[i];
  const line = (tie, side) => {
    const idx = side === 'a' ? tie.a : tie.b;
    if (idx === null) return `<div class="line"><span>To be decided</span></div>`;
    const sc = tie.score ? tie.score[side === 'a' ? 0 : 1] : '';
    const pe = tie.pens ? ` (${tie.pens[side === 'a' ? 0 : 1]})` : '';
    return `<div class="line ${tie.winner === idx ? 'win' : ''} ${idx === cup.user ? 'you' : ''}"><span>${T(idx).name}</span><b>${sc}${pe}</b></div>`;
  };
  const tie = (t, name, cls = '') => `<div class="tie ${cls}"><h4>${name}</h4>${line(t, 'a')}${line(t, 'b')}</div>`;
  $('#cup .bracket').innerHTML = tie(cup.semis[0], 'SEMI-FINAL 1') + tie(cup.semis[1], 'SEMI-FINAL 2') + tie(cup.final, 'FINAL', 'final');
  const title = { final: 'Into the final!', out: 'Knocked out', won: 'CHAMPIONS!' }[cup.stage] || 'The draw';
  $('#cup .cup-title').textContent = title;
  $('#cup .cup-msg').textContent =
    cup.stage === 'semi' ? `Win two matches to lift the cup. First up: ${T(cup.semis[0].b).name}. A draw goes to penalties.` : cup.stage === 'final' ? `${T(cup.final.b).name} are waiting in the final.` : cup.stage === 'won' ? 'You lifted the Kickstorm Cup. The crowd is still singing.' : cup.stage === 'out' ? 'So close. Go again?' : '';
  $('#btn-cup-next').textContent = cup.stage === 'final' ? 'Play the final' : cup.stage === 'semi' ? 'Play the semi-final' : 'New cup';
  $('#cup').classList.remove('hidden');
  if (cup.stage === 'won') {
    const t = T(cup.user);
    celebrate(t, true);
    sound.goalRoar();
  }
}

// ---------- main loop ----------
let last = performance.now();
let acc = 0;
let frameTimes = [];
let screenTimer = 0;

const manual = params.has('manual'); // frame-by-frame stepping for capture tools

function frame(now) {
  if (manual) return;
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  tick(dt);
}

function tick(dt) {
  simTime += dt;
  input.update(dt);

  if (share.job) {
    share.update();
    input.endFrame();
    return;
  }
  if (match && !paused) {
    // time scale: goal slow-mo eases back to normal, tiny hit-stop on power shots
    if (match.state === 'goal') slowmo = Math.min(1, slowmo + dt * 0.45);
    else slowmo = Math.min(1, slowmo + dt * 2);
    let scale = slowmo;
    if (hitStop > 0) {
      hitStop -= dt;
      scale *= 0.15;
    }
    acc += dt * scale;
    let steps = 0;
    while (acc >= DT && steps < 4) {
      match.update(DT, input);
      if (steps === 0) input.endFrame();
      acc -= DT;
      steps++;
    }
    if (steps === 0) input.endFrame();
    handleEvents();
    if (training) training.update(dt * scale);
    if (match.state === 'replay') match.applyReplayFrame();
    const penaltyCam = match.state === 'shootout' || (match.state === 'play' && match.restart && match.restart.type === 'penalty');
    if (penaltyCam) {
      if (rig.mode !== 'penalty') rig.setMode('penalty');
    } else if (match.state === 'play' && rig.mode !== 'play') rig.setMode('play');
    if (match.state === 'kickoff' && rig.mode === 'intro') rig.setMode('play');

    if (match.userTeam >= 0) updateHud(dt);
    else {
      fx.setMarker(null, '#fff', false);
      youArrow.classList.add('hidden');
      fx.setMarker2(null, '#fff', false);
      fx.setAim(null);
      fx.setTarget(null);
    }
    fx.ballTrail(ball, ball.lastTouch ? (ball.lastTouch.team.info.kit2 === '#ffffff' ? '#ffd23f' : ball.lastTouch.team.info.kit) : '#ffffff');
    // crowd noise follows the danger: ball near a goal + excitement
    const danger = Math.max(0, (Math.abs(ball.pos.x) - PITCH.halfL * 0.4) / (PITCH.halfL * 0.6));
    const ex = Math.max(stadium.excite[0], stadium.excite[1]);
    sound.update(dt, Math.min(1, 0.18 + danger * 0.35 + ex * 0.7) * (match.opts.demo ? 0.6 : 1));
    if (danger > 0.5 && ball.owner) stadium.cheer(ball.owner.team.index, 0.2 + danger * 0.25);
  } else {
    if (!match) sound.update(dt, 0.2);
    input.endFrame();
  }
  renderFrame(dt);
}

function updateHud(dt) {
  document.body.classList.toggle('celebrating', match.state === 'goal' || match.state === 'replay' || match.state === 'fulltime');
  document.body.classList.toggle('in-shootout', match.state === 'shootout');
  playerTags();
  const user = match.teams[match.userTeam];
  const hasBall = ball.owner && ball.owner.team === user;
  const r = match.restart;
  const facingPen = r && r.type === 'penalty' && r.team !== user;
  const so0 = match.state === 'shootout' && match.shootout;
  if (so0) hud.setMode(so0.turn === match.userTeam || match.humans.length > 1 ? 'penalty' : 'keeper');
  else if (match.state === 'play') hud.setMode(facingPen ? 'keeper' : r && r.type === 'penalty' && r.team === user ? 'penalty' : hasBall || (r && r.team === user) ? 'attack' : 'defend');
  hud.power(match.state === 'play' || match.state === 'shootout' ? match.userCharge || 0 : 0);
  hud.setClock(training ? 'TRAINING' : match.state === 'shootout' ? 'PENALTIES' : match.clockText());
  hud.stamina(user.active && !user.active.isKeeper && match.state !== 'shootout' ? user.active.stamina : null);
  if (match.state === 'play' && r && r.team === user && r.taker === user.active && r.type !== 'penalty') {
    const what = { kickoff: 'kick off', corner: 'cross it in', throw: 'throw it in', freekick: 'pass, or hold SHOOT to go for goal', goalkick: 'restart' }[r.type] || 'restart';
    const run = r.type === 'kickoff' ? ' or just run' : '';
    hud.hint(r.type === 'freekick' ? (touch ? `Free kick: tap PASS to ${what}` : `Free kick: J to ${what.replace('SHOOT', 'K')}`) : touch ? `Tap PASS to ${what}${run}` : `Press J to ${what}${run}`);
  } else if (!(r && r.type === 'penalty') && match.state !== 'shootout') hud.hint(match.state === 'play' && !r ? coachHint(user, hasBall) : null);
  const showMarker = match.state === 'play' || match.state === 'kickoff' || match.state === 'shootout' || match.state === 'stoppage';
  fx.setMarker(user.active, '#ffffff', showMarker);
  const p2 = match.humans.length === 2 ? match.teams[1] : null;
  if (training && training.focus && training.doneT < 0 && training.focus.team) fx.setMarker2(training.focus, '#ffd23f', true);
  else fx.setMarker2(p2 && p2.active, '#ff4d8d', showMarker && !!p2);
  fx.setAim(match.userChargeKind === 'shoot' && ball.owner === user.active ? user.active : null, user.active.dir.x, user.active.dir.z, match.userCharge || 0);
  fx.setTarget(training && training.focus && training.focus.team && training.doneT < 0 ? training.focus : match.state === 'play' && user.receiver && !ball.owner ? user.receiver : null);
  const so = match.state === 'shootout';
  $('#minimap').style.visibility = so ? 'hidden' : '';
  if (!so) hud.minimap(match);
  pointAtYou(user.active, showMarker);
  if (so && match.shootout && match.shootout.phase !== 'aim') hud.hint(null);
  screenTimer -= dt;
  if (screenTimer <= 0 && match.state === 'play') {
    screenTimer = 1;
    stadium.drawScreen(match.teams[0].info, match.teams[1].info, match.score[0], match.score[1], match.clockText());
  }
}

// an arrow at the screen edge when your player is out of shot
const youArrow = $('#you-arrow');
const youV = new THREE.Vector3();
// two players on one keyboard: a P1 / P2 tag over each player's man
const pTags = [0, 1].map((i) => {
  const el = document.createElement('div');
  el.className = `ptag p${i + 1} hidden`;
  el.textContent = `P${i + 1}`;
  $('#hud').appendChild(el);
  return el;
});
const tagV = new THREE.Vector3();
function playerTags() {
  const on = match && match.humans.length === 2 && (match.state === 'play' || match.state === 'kickoff' || match.state === 'stoppage');
  for (let i = 0; i < 2; i++) {
    const p = on && match.teams[i].active;
    if (!p) {
      pTags[i].classList.add('hidden');
      continue;
    }
    tagV.set(p.pos.x, 2.9 * (p.height || 1), p.pos.z).project(camera);
    if (tagV.z > 1) {
      pTags[i].classList.add('hidden');
      continue;
    }
    pTags[i].classList.remove('hidden');
    // P1 leans left and P2 right of the head, so the tags never sit on top of each other
    pTags[i].style.transform = `translate(${((tagV.x + 1) / 2) * window.innerWidth}px, ${((1 - tagV.y) / 2) * window.innerHeight}px) translate(${i ? '15%' : '-115%'}, -100%)`;
  }
}

function pointAtYou(p, show) {
  if (!p || !show) return youArrow.classList.add('hidden');
  camera.updateMatrixWorld();
  youV.set(p.pos.x, 1, p.pos.z).project(camera);
  let { x, y } = youV;
  if (youV.z > 1) {
    x = -x;
    y = -y;
  }
  const inside = youV.z <= 1 && Math.abs(x) < 0.97 && Math.abs(y) < 0.97;
  youArrow.classList.toggle('hidden', inside);
  if (inside) return;
  const m = Math.max(Math.abs(x), Math.abs(y)) || 1;
  const ex = x / m;
  const ey = y / m;
  const W = window.innerWidth;
  const H = window.innerHeight;
  const px = ((ex * 0.92 + 1) / 2) * W;
  const py = ((1 - ey * 0.88) / 2) * H;
  youArrow.style.transform = `translate(${px}px, ${py}px) rotate(${Math.atan2(-ey * H, ex * W)}rad)`;
}

// Short reminders of the buttons while you play, until you have passed and shot a few times.
let learnt = load('kickstorm.learnt') === '1';
function coachHint(user, hasBall) {
  if (match.humans.length !== 1 || training) return null;
  const s = match.stats[match.userTeam];
  if (!learnt && s.passes >= 3 && s.shots >= 2) {
    learnt = true;
    save('kickstorm.learnt', '1');
  }
  // the reminders stop after the opening minutes of a match, sooner once you know the buttons
  if (match.time > (learnt ? 25 : 45)) return null;
  // each reminder goes once you have used those buttons in this match
  if (hasBall && s.passes >= 2 && s.shots >= 1) return null;
  if (!hasBall && s.tackles >= 1) return null;
  if (touch) return hasBall ? 'Tap PASS  ·  hold SHOOT, let go to shoot  ·  SKILL to dodge' : 'TACKLE near the ball  ·  SLIDE to slide in  ·  SWITCH to change player';
  return hasBall ? '[J] pass   [K] hold to shoot   [L] skill   [Shift] sprint' : '[K] tackle   [L] slide   [Q] switch player   [Shift] sprint';
}

// The camera keeps the action inside the part of the screen that no HUD covers.
function updateSafeArea() {
  const H = window.innerHeight;
  let top = 64;
  const c = $('#coach');
  if (training && !c.classList.contains('hidden')) top = Math.max(top, c.getBoundingClientRect().bottom + 8);
  const bottom = touch ? Math.max(150, H * 0.34) : 110;
  rig.safe = { top: 1 - (2 * top) / H, bottom: -1 + (2 * bottom) / H };
}

function renderWorld(dt, ballDt) {
  if (match) {
    for (const t of match.teams) for (const p of t.players) p.render();
  }
  ball.render(ballDt);
  fx.update(dt * (match ? slowmo : 1));
  pitch.update(simTime);
  stadium.update(dt, simTime, colA, colB);
  weather.update(dt, camera);
  rig.update(dt, match, ball);
  if (!window.__kickstorm || !window.__kickstorm.noRender) renderer.render(scene, camera);
}

function renderFrame(dt) {
  updateSafeArea();
  renderWorld(dt, match && match.state === 'replay' ? 0 : dt);

  // adaptive resolution keeps phones smooth
  if (manual) return;
  frameTimes.push(dt);
  if (frameTimes.length > 90) {
    const avg = frameTimes.reduce((a, b) => a + b, 0) / frameTimes.length;
    frameTimes = [];
    if (avg > 0.024 && dpr > 0.7) {
      dpr = Math.max(0.7, dpr - 0.2);
      renderer.setPixelRatio(dpr);
      resize();
    } else if (avg < 0.0145 && dpr < Math.min(window.devicePixelRatio || 1, maxDpr)) {
      dpr = Math.min(maxDpr, dpr + 0.1);
      renderer.setPixelRatio(dpr);
      resize();
    }
  }
}

// load the footballer body, then start; fall back to the simple model if it can't load
applySettings();
loadHumanAssets(quality === 'low' ? 'low' : quality === 'medium' ? 'high' : 'full')
  .catch((e) => console.warn('Footballer model unavailable, using simple players', e))
  .finally(() => {
    refreshMenu();
    refreshRecord();
    weather.set({ sky: 'dusk', weather: 'clear' }, true);
    startDemo();
    requestAnimationFrame((t) => {
      last = t;
      frame(t);
      $('#loading').classList.add('done');
      setTimeout(() => $('#loading').classList.add('hidden'), 600);
      window.__kickstormReady = true;
      if (!load('kickstorm.trained') && !params.has('manual')) $('#train-offer').classList.remove('hidden');
    });
  });

// test hook for automated checks (no effect on play)
window.__kickstorm = {
  get match() {
    return match;
  },
  get cup() {
    return cup;
  },
  startMatch,
  startTraining,
  get training() {
    return training;
  },
  get lastEvents() {
    return lastEventTypes;
  },
  newCup() {
    cup = new Cup(sel.home);
  },
  sel,
  settings,
  input,
  ball,
  rig,
  weather,
  applySettings,
  share,
  rendererInfo() {
    const r = renderer.info.render;
    return { calls: r.calls, triangles: r.triangles, crowd: stadium.crowdCount, dpr: renderer.getPixelRatio(), quality };
  },
  renderOnly() {
    renderer.render(scene, camera);
  },
  step(dt, n = 1) {
    for (let i = 0; i < n; i++) tick(dt);
  },
  // fast-forward the simulation without rendering (used by the automated play tests)
  simulate(seconds) {
    const n = Math.round(seconds / DT);
    const goalsSeen = [];
    const counts = {};
    for (let i = 0; i < n; i++) {
      input.update(DT);
      match.update(DT, input);
      input.endFrame();
      if (match.state === 'replay') match.applyReplayFrame();
      for (const e of match.events) {
        counts[e.type] = (counts[e.type] || 0) + 1;
        if (e.type === 'goal') goalsSeen.push({ t: match.time.toFixed(0), team: e.team });
      }
      handleEvents();
    }
    return { state: match.state, time: match.time.toFixed(0), score: match.score, stats: match.stats, goals: goalsSeen, counts, shootout: match.shootout && match.shootout.kicks };
  },
};
