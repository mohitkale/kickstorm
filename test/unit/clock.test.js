import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newMatch, inPlay, run, runUntil, eventsOf } from './helpers.js';
import { DT } from '../../src/core/constants.js';

test('the clock shows 90 minutes whatever the real length of the match', () => {
  for (const duration of [120, 240, 360]) {
    const m = newMatch({ duration });
    assert.equal(m.clockText(), '00:00');
    m.time = duration / 2;
    assert.equal(m.clockText(), '45:00');
    m.time = duration;
    assert.equal(m.clockText(), '90:00');
    m.time = duration + 30;
    assert.equal(m.clockText(), '90:00');
  }
});

test('the clock waits for the kick-off', () => {
  const m = newMatch();
  run(m, 2);
  assert.equal(m.state, 'intro');
  assert.equal(m.time, 0);
  runUntil(m, () => m.state === 'play', 5);
  assert.equal(m.time, 0);
  // it keeps waiting until the kick-off is actually taken, then runs
  runUntil(m, () => !m.restart, 12);
  assert.ok(m.time <= DT);
  run(m, 1);
  assert.ok(Math.abs(m.time - 1) < 2 * DT);
});

test('the clock stops while a goal is celebrated', () => {
  const m = inPlay();
  m.time = 30;
  m.goalScored(m.teams[0]);
  run(m, 1);
  assert.equal(m.state, 'goal');
  assert.equal(m.time, 30);
});

test('full time is called once, when the time is up', () => {
  const m = inPlay();
  m.score = [2, 1];
  m.time = m.duration - DT / 2;
  run(m, 1);
  assert.equal(m.state, 'fulltime');
  assert.equal(eventsOf(m, 'fulltime').length, 1);
  assert.equal(m.winner(), 0);
});

test('a level match is a draw unless something has to decide it', () => {
  const end = (opts) => {
    const m = inPlay(opts);
    m.time = m.duration;
    run(m, DT);
    return m;
  };
  const draw = end({});
  assert.equal(draw.state, 'fulltime');
  assert.equal(draw.winner(), -1);
  assert.equal(end({ penaltiesOnDraw: true }).state, 'shootout');
  const golden = end({ goldenGoal: true });
  assert.equal(golden.state, 'play');
  assert.equal(golden.clockText(), 'GOLDEN GOAL');
});
