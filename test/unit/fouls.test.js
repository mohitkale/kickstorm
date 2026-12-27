import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inPlay, run, runUntil, eventsOf } from './helpers.js';
import { PITCH } from '../../src/core/constants.js';

// Put a defender's tackle on an attacker of team 0 at the given spot.
function foulAt(m, x, z, hard = false) {
  const victim = m.teams[0].players.at(-1);
  const offender = m.teams[1].players[1];
  victim.pos.set(x, 0, z);
  m.ball.owner = victim;
  m.foul(offender, victim, hard);
  return { victim, offender };
}

test('a foul in midfield stops play and gives a free kick where it happened', () => {
  const m = inPlay();
  foulAt(m, 5, 3);
  assert.equal(m.state, 'stoppage');
  assert.deepEqual(m.fouls, [0, 1]);
  const before = m.time;
  runUntil(m, () => m.state === 'play', 3);
  assert.equal(m.time, before, 'the clock is stopped');
  assert.equal(m.restart.type, 'freekick');
  assert.equal(m.restart.team, m.teams[0]);
  // the ball is placed on the spot, then settles at the taker's feet
  assert.ok(Math.hypot(m.ball.pos.x - 5, m.ball.pos.z - 3) < 1);
});

test('a foul in the box is a penalty; just outside it is not', () => {
  const edge = PITCH.halfL - PITCH.boxDepth;
  const inside = inPlay();
  foulAt(inside, edge + 0.5, 0);
  assert.equal(eventsOf(inside, 'foul')[0].penalty, true);
  runUntil(inside, () => inside.state === 'play', 3);
  assert.equal(inside.restart.type, 'penalty');
  assert.equal(inside.restart.team, inside.teams[0]);
  assert.equal(eventsOf(inside, 'penaltySet').length, 1);

  const outside = inPlay();
  foulAt(outside, edge - 0.5, 0);
  assert.equal(eventsOf(outside, 'foul')[0].penalty, false);
});

test('a hard foul is a yellow card, and the next one is a second yellow', () => {
  const m = inPlay();
  foulAt(m, 0, 0, true);
  assert.equal(eventsOf(m, 'foul')[0].card, 'yellow');
  m.toState('play');
  foulAt(m, 0, 0, true);
  assert.equal(eventsOf(m, 'foul')[1].card, 'second');
});

test('a slide from behind is a foul; a slide against a skill move misses', () => {
  const slideFromBehind = (skillT) => {
    const m = inPlay();
    const carrier = m.teams[0].players.at(-1);
    const slider = m.teams[1].players[1];
    carrier.pos.set(0, 0, 0);
    carrier.heading = Math.PI / 2; // facing +x
    carrier.skillT = skillT;
    slider.pos.set(-0.8, 0, 0);
    slider.setState('slide', 0.55);
    m.ball.place(0.6, 0);
    m.ball.owner = carrier;
    m.resolveSlides();
    return m;
  };
  assert.equal(slideFromBehind(0).state, 'stoppage');
  const dodged = slideFromBehind(0.5);
  assert.equal(dodged.state, 'play');
  assert.equal(eventsOf(dodged, 'dodge').length, 1);
});

test('defenders stand back from a free kick', () => {
  const m = inPlay();
  const { offender } = foulAt(m, 20, 0);
  offender.pos.set(21, 0, 0);
  runUntil(m, () => m.state === 'play', 3);
  for (const p of m.teams[1].players) {
    const d = Math.hypot(p.pos.x - m.ball.pos.x, p.pos.z - m.ball.pos.z);
    assert.ok(d > 9, `defender ${p.index} is ${d.toFixed(1)} m away`);
  }
});

test('training has no fouls', () => {
  const m = inPlay({ training: true });
  foulAt(m, 0, 0, true);
  run(m, 0.1);
  assert.deepEqual(m.fouls, [0, 0]);
  assert.equal(m.state, 'play');
});
