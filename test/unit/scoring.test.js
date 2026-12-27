import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inPlay, strike, runUntil, eventsOf } from './helpers.js';
import { PITCH } from '../../src/core/constants.js';

const { halfL, halfW } = PITCH;
const striker = (m, team) => m.teams[team].players.at(-1);

test('a shot into the right-hand goal counts for the home team', () => {
  const m = inPlay();
  strike(m, { from: [halfL - 3, 0], vel: [20, 1, 0], lastTouch: striker(m, 0) });
  assert.deepEqual(m.score, [1, 0]);
  assert.equal(m.state, 'goal');
  const [goal] = eventsOf(m, 'goal');
  assert.equal(goal.scorer, striker(m, 0));
  assert.equal(goal.ownGoal, false);
});

test('a shot into the left-hand goal counts for the away team', () => {
  const m = inPlay();
  strike(m, { from: [-halfL + 3, 0], vel: [-20, 1, 0], lastTouch: striker(m, 1) });
  assert.deepEqual(m.score, [0, 1]);
});

test('an own goal counts for the other team', () => {
  const m = inPlay();
  strike(m, { from: [-halfL + 3, 0], vel: [-20, 1, 0], lastTouch: striker(m, 0) });
  assert.deepEqual(m.score, [0, 1]);
  assert.equal(eventsOf(m, 'goal')[0].ownGoal, true);
});

test('over the bar is a goal kick, not a goal', () => {
  const m = inPlay();
  strike(m, { from: [halfL - 3, 0, 3.2], vel: [20, 3, 0], lastTouch: striker(m, 0) });
  assert.deepEqual(m.score, [0, 0]);
  assert.equal(m.restart.type, 'goalkick');
  assert.equal(m.restart.team, m.teams[1]);
});

test('wide of the post is a goal kick, or a corner if a defender touched it last', () => {
  const wide = { from: [halfL - 3, 8], vel: [20, 0, 0] };
  const attack = inPlay();
  strike(attack, { ...wide, lastTouch: striker(attack, 0) });
  assert.equal(attack.restart.type, 'goalkick');

  const deflected = inPlay();
  strike(deflected, { ...wide, lastTouch: striker(deflected, 1) });
  assert.equal(deflected.restart.type, 'corner');
  assert.equal(deflected.restart.team, deflected.teams[0]);
  assert.deepEqual(deflected.score, [0, 0]);
});

test('over the touchline is a throw-in to the other team', () => {
  const m = inPlay();
  strike(m, { from: [0, halfW - 1], vel: [0, 0, 12], lastTouch: striker(m, 0) });
  assert.equal(m.restart.type, 'throw');
  assert.equal(m.restart.team, m.teams[1]);
});

test('one goal is counted once, and the team that conceded kicks off', () => {
  const m = inPlay();
  strike(m, { from: [halfL - 3, 0], vel: [20, 1, 0], lastTouch: striker(m, 0) });
  runUntil(m, () => m.state === 'kickoff', 20);
  assert.deepEqual(m.score, [1, 0]);
  assert.equal(m.restart.type, 'kickoff');
  assert.equal(m.restart.team, m.teams[1]);
});

test('the build-up to a goal is replayed before the kick-off', () => {
  const m = inPlay();
  runUntil(m, () => m.replay.length > 60, 10);
  m.score = [0, 0];
  m.restart = null;
  m.toState('play');
  strike(m, { from: [halfL - 3, 0], vel: [20, 1, 0], lastTouch: striker(m, 0) });
  runUntil(m, () => m.state === 'replay', 10);
  assert.ok(m.replayFrozen.length > 30);
  assert.ok(m.replayFrozen.length <= 180, 'six seconds at 30 frames a second');
});
