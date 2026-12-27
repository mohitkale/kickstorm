import './dom-stub.js';
import * as THREE from 'three';
import { Ball } from '../../src/actors/ball.js';
import { Goal } from '../../src/world/goal.js';
import { Match } from '../../src/game/match.js';
import { TEAMS, DT } from '../../src/core/constants.js';
import { seedRandom } from '../../src/core/util.js';

const button = () => ({ down: false, pressed: false, released: false, held: 0, heldAtRelease: 0 });
export const idleInput = () => ({
  stick: { x: 0, y: 0 },
  btn: { pass: button(), shoot: button(), skill: button(), sprint: button(), switch: button() },
  anyPressed: false,
});

// A real match with real ball physics and goals, and no renderer. Same seed, same match.
export function newMatch(opts = {}, seed = 1) {
  seedRandom(seed);
  const scene = new THREE.Scene();
  const ctx = {
    scene,
    ball: new Ball(scene),
    goals: [new Goal(scene, -1), new Goal(scene, 1)],
    camera: { mode: 'play', portrait: false, flip: false },
  };
  return new Match(ctx, { home: TEAMS[0], away: TEAMS[1], difficulty: 'normal', duration: 120, size: 5, ...opts });
}

export function inPlay(opts, seed) {
  const m = newMatch(opts, seed);
  m.toState('play');
  m.restart = null;
  m.ball.owner = null;
  m.events.length = 0;
  return m;
}

// Advance the match until `done(m)` is true; fails loudly instead of looping for ever.
export function runUntil(m, done, maxSeconds) {
  const input = idleInput();
  for (let i = 0; i < maxSeconds / DT; i++) {
    if (done(m)) return;
    m.update(DT, input);
  }
  if (!done(m)) throw new Error(`still in state "${m.state}" after ${maxSeconds} s`);
}

export function run(m, seconds) {
  const input = idleInput();
  for (let i = 0; i < Math.round(seconds / DT); i++) m.update(DT, input);
}

// Send a loose ball on its way with nobody near it, applying only the ball physics and the
// boundary rules, until a goal or a restart is given.
export function strike(m, { from, vel, lastTouch }) {
  const { ball } = m;
  ball.place(from[0], from[1]);
  if (from[2]) ball.pos.y = from[2];
  ball.kick(...vel, 0, lastTouch);
  for (let i = 0; i < 5 / DT; i++) {
    ball.step(DT, m.ctx.goals);
    m.checkBounds();
    if (m.state !== 'play' || m.restart) return;
  }
  throw new Error('the ball never left play');
}

export const eventsOf = (m, type) => m.events.filter((e) => e.type === type);
