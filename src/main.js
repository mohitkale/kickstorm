import * as THREE from 'three';
import { TEAMS, DT, PITCH } from './core/constants.js';
import { isTouchDevice, isLowEndDevice, fxPick as pick, fxRand as rand, seedRandom } from './core/util.js';
import { buildPitch } from './world/pitch.js';
import { Goal } from './world/goal.js';
import { Stadium } from './world/stadium.js';
import { Ball } from './actors/ball.js';
import { Effects } from './fx/effects.js';
import { Sound } from './audio/audio.js';
import { Input } from './game/input.js';
import { Match } from './game/match.js';
import { CameraRig } from './game/camera.js';
import { Hud } from './ui/hud.js';
import { loadHumanAssets } from './actors/humanModel.js';

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
if (params.has('seed')) seedRandom(Number(params.get('seed')));
const touch = isTouchDevice();
const quality = params.get('quality') || (isLowEndDevice() ? 'low' : touch ? 'medium' : 'high');

// ---------- renderer & world ----------
const canvas = $('#game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: quality !== 'low', powerPreference: 'high-performance' });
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

const sel = { home: 0, away: 1, difficulty: 'normal', duration: 240, size: 7 };
try {
  Object.assign(sel, JSON.parse(localStorage.getItem('kickstorm.sel') || '{}'));
} catch (e) {
  /* ignore */
}
const stadium = new Stadium(scene, quality, TEAMS[sel.home], TEAMS[sel.away]);

let match = null;
let paused = false;
let muted = false;
let simTime = 0;
let slowmo = 1;
let hitStop = 0;
const colA = new THREE.Color();
const colB = new THREE.Color();

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  rig.resize(w / h);
  $('#rotate').classList.toggle('hidden', !(touch && h > w && match && !match.opts.demo));
}
window.addEventListener('resize', resize);
resize();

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
  for (const seg of document.querySelectorAll('.seg')) {
    const opt = seg.dataset.opt;
    for (const b of seg.querySelectorAll('button')) b.classList.toggle('on', String(sel[opt]) === b.dataset.v);
  }
  stadium.recolor(TEAMS[sel.home], TEAMS[sel.away]);
  localStorage.setItem('kickstorm.sel', JSON.stringify(sel));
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
for (const seg of document.querySelectorAll('.seg')) {
  seg.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const opt = seg.dataset.opt;
    sel[opt] = opt === 'difficulty' ? b.dataset.v : Number(b.dataset.v);
    refreshMenu();
  });
}
$('#btn-play').addEventListener('click', startMatch);
$('#btn-howto').addEventListener('click', () => $('#howto').classList.remove('hidden'));
for (const b of document.querySelectorAll('[data-close]')) b.addEventListener('click', () => $('#' + b.dataset.close).classList.add('hidden'));
$('#btn-pause').addEventListener('click', () => setPaused(true));
$('#btn-resume').addEventListener('click', () => setPaused(false));
$('#btn-quit').addEventListener('click', toMenu);
$('#btn-again').addEventListener('click', startMatch);
$('#btn-menu').addEventListener('click', toMenu);
$('#btn-mute').addEventListener('click', () => {
  muted = !muted;
  sound.setMuted(muted);
  $('#btn-mute').textContent = muted ? '🔇' : '🔊';
});
window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' || e.code === 'KeyP') {
    if (match && match.state !== 'fulltime') setPaused(!paused);
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && match && match.state === 'play') setPaused(true);
});
document.addEventListener('pointerdown', () => sound.init(), { once: false });

function setPaused(p) {
  paused = p;
  $('#pausemenu').classList.toggle('hidden', !p);
}

function goFullscreen() {
  const el = document.documentElement;
  if (!touch || document.fullscreenElement) return;
  const req = el.requestFullscreen || el.webkitRequestFullscreen;
  if (req) {
    Promise.resolve(req.call(el, { navigationUI: 'hide' }))
      .then(() => screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape').catch(() => {}))
      .catch(() => {});
  }
}

function startMatch() {
  sound.init();
  goFullscreen();
  if (match) match.dispose();
  const home = TEAMS[sel.home];
  const away = TEAMS[sel.away];
  stadium.recolor(home, away);
  colA.set(home.kit);
  colB.set(away.kit);
  match = new Match(
    { scene, ball, goals, sound, fx, stadium, hud, camera: rig },
    { home, away, difficulty: sel.difficulty, duration: sel.duration, size: sel.size, goldenGoal: false },
  );
  hud.setTeams(home, away);
  hud.show(true);
  hud.goalBanner(null);
  hud.replay(false);
  $('#touch').classList.toggle('hidden', !touch);
  for (const s of ['#menu', '#fulltime', '#pausemenu']) $(s).classList.add('hidden');
  paused = false;
  rig.setMode('intro');
  stadium.cheer(0, 0.6);
  stadium.cheer(1, 0.6);
  sound.crowdSwell(1, 4);
  hud.callout(`${home.short}  VS  ${away.short}`);
  resize();
}

function toMenu() {
  paused = false;
  hud.show(false);
  for (const s of ['#fulltime', '#pausemenu']) $(s).classList.add('hidden');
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
};

function handleEvents() {
  if (!match) return;
  const evs = match.events;
  for (const e of evs) {
    switch (e.type) {
      case 'kick':
        sound.kick(e.power);
        if (e.power > 0.7) {
          rig.shake(0.18 + (e.power - 0.7));
          fx.turf(e.player.pos.x, e.player.pos.z, e.player.dir.x, e.player.dir.z, e.power);
          hitStop = 0.05;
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
        rig.shake(0.3);
        fx.sparks(ball.pos.x, ball.pos.y, ball.pos.z, '#ffffff', 24);
        hud.callout(pick(lines.post));
        break;
      case 'ball_net':
        sound.net(e.power);
        break;
      case 'whistle':
        sound.whistle(e.kind);
        break;
      case 'goal': {
        const team = match.teams[e.team];
        const t = team.info;
        hud.setScore(match.score[0], match.score[1], e.team);
        const big = e.from > 22 ? 'long' : e.header ? 'header' : 'normal';
        hud.goalBanner(e.ownGoal ? 'OWN GOAL!' : 'GOAL!', `${e.ownGoal ? '' : pick(lines[big]) + '   '}${e.scorer ? '#' + e.scorer.number + ' ' : ''}${t.name.toUpperCase()}`);
        sound.goalRoar();
        sound.whistle('short');
        stadium.cheer(e.team, 1);
        rig.shake(0.7);
        slowmo = 0.3;
        fx.confetti(ball.pos.x, ball.pos.z, [t.kit, t.kit2, '#ffffff']);
        fx.confettiStands([t.kit, t.kit2, '#ffd23f']);
        for (let i = 0; i < 6; i++)
          setTimeout(() => fx.firework(rand(-45, 45), rand(30, 42), rand(-45, 45) * (Math.random() < 0.5 ? 1 : -1), pick([t.kit, t.kit2, '#ffd23f', '#ffffff'])), 200 + i * 380);
        rig.setMode('goal');
        stadium.drawScreen(match.teams[0].info, match.teams[1].info, match.score[0], match.score[1], '', 'GOAL!');
        if (navigator.vibrate && e.team === match.userTeam) navigator.vibrate([40, 40, 80]);
        break;
      }
      case 'save':
        stadium.cheer(e.team, 0.7);
        sound.crowdSwell(0.9, 2.2);
        hud.callout(pick(lines.save));
        rig.shake(0.25);
        break;
      case 'miss':
        if (e.near) {
          sound.crowdSwell(0.9, 2.4);
          hud.callout(pick(lines.miss));
        }
        break;
      case 'skill':
        if (e.player.team.index === match.userTeam) hud.toast(e.name + '!');
        sound.whoosh(0.6);
        break;
      case 'dodge':
        hud.toast('NUTMEGGED!');
        stadium.cheer(e.player.team.index, 0.5);
        sound.crowdSwell(0.5, 1.4);
        break;
      case 'tackle':
        sound.kick(0.25);
        if (e.player.team.index === match.userTeam) hud.toast(e.slide ? 'SLIDE TACKLE!' : 'WON IT!');
        if (e.slide) fx.turf(e.player.pos.x, e.player.pos.z, e.player.dir.x, e.player.dir.z, 1);
        break;
      case 'slide':
        sound.whoosh(0.5);
        break;
      case 'out':
        sound.whistle('short');
        if (e.kind === 'corner') hud.toast('CORNER');
        break;
      case 'dive':
        sound.whoosh(0.7);
        break;
      case 'replayStart':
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
      case 'fulltime':
        if (match.opts.demo) break;
        setTimeout(showFullTime, 2600);
        rig.setMode('fulltime');
        const w = match.score[0] > match.score[1] ? 0 : match.score[1] > match.score[0] ? 1 : -1;
        if (w >= 0) {
          stadium.cheer(w, 1);
          sound.goalRoar();
          const t = match.teams[w].info;
          fx.confettiStands([t.kit, t.kit2]);
        }
        hud.callout('FULL TIME');
        break;
    }
  }
  evs.length = 0;
}

function showFullTime() {
  if (!match) return;
  const [h, a] = match.score;
  const ht = match.teams[0].info;
  const at = match.teams[1].info;
  $('#fulltime .h').textContent = ht.name;
  $('#fulltime .a').textContent = at.name;
  $('#fulltime .ft-score b').textContent = `${h} - ${a}`;
  $('#fulltime .ft-result').textContent = h > a ? 'You win! The stadium is bouncing.' : h < a ? 'Defeat. Run it back?' : 'A draw. Settle it with a rematch.';
  const s = match.stats;
  const tp = s[0].poss + s[1].poss || 1;
  const rows = [
    ['Possession', Math.round((s[0].poss / tp) * 100) + '%', Math.round((s[1].poss / tp) * 100) + '%'],
    ['Shots', s[0].shots, s[1].shots],
    ['On target', s[0].onTarget, s[1].onTarget],
    ['Passes', s[0].passes, s[1].passes],
    ['Tackles won', s[0].tackles, s[1].tackles],
  ];
  $('#fulltime .ft-stats').innerHTML = rows.map((r) => `<tr><td>${r[1]}</td><td>${r[0]}</td><td>${r[2]}</td></tr>`).join('');
  $('#fulltime').classList.remove('hidden');
  hud.show(false);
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
    if (match.state === 'replay') match.applyReplayFrame();
    if (match.state === 'play' && rig.mode !== 'play') rig.setMode('play');
    if (match.state === 'kickoff' && rig.mode === 'intro') rig.setMode('play');

    if (match.userTeam >= 0) updateHud(dt);
    else {
      fx.setMarker(null, '#fff', false);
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
    const user = match.teams[match.userTeam];
    const hasBall = ball.owner && ball.owner.team === user;
    hud.setMode(hasBall || (match.restart && match.restart.team === user) ? 'attack' : 'defend');
    hud.power(match.userCharge || 0);
    hud.setClock(match.clockText());
    const r = match.restart;
    if (match.state === 'play' && r && r.team === user && r.taker === user.active) {
      const what = r.type === 'kickoff' ? 'kick off' : r.type === 'corner' ? 'cross it in' : r.type === 'throw' ? 'throw it in' : 'restart';
      const run = r.type === 'kickoff' ? (touch ? ' or just run' : ' or just run') : '';
      hud.hint(touch ? `Tap PASS to ${what}${run}` : `Press J to ${what}${run}`);
    } else hud.hint(null);
    const showMarker = match.state === 'play' || match.state === 'kickoff';
    fx.setMarker(user.active, '#ffffff', showMarker);
    fx.setAim(match.userChargeKind === 'shoot' && ball.owner === user.active ? user.active : null, user.active.dir.x, user.active.dir.z, match.userCharge || 0);
    fx.setTarget(match.state === 'play' && user.receiver && !ball.owner ? user.receiver : null);
    hud.minimap(match);
    screenTimer -= dt;
    if (screenTimer <= 0 && match.state === 'play') {
      screenTimer = 1;
      stadium.drawScreen(match.teams[0].info, match.teams[1].info, match.score[0], match.score[1], match.clockText());
    }
}

function renderFrame(dt) {
  // render state
  if (match) {
    for (const t of match.teams) for (const p of t.players) p.render();
  }
  ball.render(match && match.state === 'replay' ? 0 : dt);
  fx.update(dt * (match ? slowmo : 1));
  pitch.update(simTime);
  stadium.update(dt, simTime, colA, colB);
  rig.update(dt, match, ball);
  if (!window.__kickstorm || !window.__kickstorm.noRender) renderer.render(scene, camera);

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
loadHumanAssets(quality === 'low' ? 'low' : quality === 'medium' ? 'high' : 'full')
  .catch((e) => console.warn('Footballer model unavailable, using simple players', e))
  .finally(() => {
    refreshMenu();
    startDemo();
    requestAnimationFrame((t) => {
      last = t;
      frame(t);
      $('#loading').classList.add('done');
      setTimeout(() => $('#loading').classList.add('hidden'), 600);
      window.__kickstormReady = true;
    });
  });

// test hook for automated checks (no effect on play)
window.__kickstorm = {
  get match() {
    return match;
  },
  startMatch,
  sel,
  input,
  ball,
  rig,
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
      match.update(DT, input);
      input.endFrame();
      if (match.state === 'replay') match.applyReplayFrame();
      for (const e of match.events) {
        counts[e.type] = (counts[e.type] || 0) + 1;
        if (e.type === 'dive') {
          counts[e.save ? 'diveSave' : 'diveMiss'] = (counts[e.save ? 'diveSave' : 'diveMiss'] || 0) + 1;
          (counts.dives = counts.dives || []).push(match.lastDiveDebug);
        }
        if (e.type === 'goal') goalsSeen.push({ t: match.time.toFixed(0), team: e.team, from: e.from && e.from.toFixed(0) });
      }
      handleEvents();
    }
    return { state: match.state, time: match.time.toFixed(0), score: match.score, stats: match.stats, goals: goalsSeen, counts };
  },
};
