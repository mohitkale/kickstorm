import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newMatch, runUntil } from './helpers.js';

const kicks = (s) => [...s].map((c) => c === 'x');
function winnerOf(home, away) {
  const m = newMatch({ mode: 'shootout' });
  m.shootout = { kicks: [kicks(home), kicks(away)], winner: -1 };
  return m.shootoutWinner();
}

// x = scored, o = missed
for (const [home, away, winner, why] of [
  ['', '', -1, 'nobody has kicked'],
  ['xxx', 'ooo', 0, '3-0 with two kicks left cannot be caught'],
  ['xxx', 'oo', -1, '3-0, but three kicks left could level it'],
  ['oo', 'xx', -1, 'two behind with three to come'],
  ['ooo', 'xxx', 1, 'away lead 3-0 with two left'],
  ['xxxxo', 'xxxo', -1, '4-3 with one kick left to level it'],
  ['xxxxo', 'xxxoo', 0, '4-3 after five each'],
  ['xxxxx', 'xxxxx', -1, 'level after five each'],
  ['xxxxxx', 'xxxxx', -1, 'sudden death waits for the reply'],
  ['xxxxxx', 'xxxxxo', 0, 'sudden death, home score and away miss'],
  ['xxxxxo', 'xxxxxx', 1, 'sudden death, away score and home miss'],
]) {
  test(`shootout ${home || '-'} v ${away || '-'}: ${why}`, () => assert.equal(winnerOf(home, away), winner));
}

test('a whole shootout plays to a winner, taking turns', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const m = newMatch({ mode: 'shootout', demo: true }, seed);
    runUntil(m, () => m.state === 'fulltime', 400);
    const [a, b] = m.shootout.kicks;
    assert.ok(Math.abs(a.length - b.length) <= 1, `seed ${seed}: ${a.length} v ${b.length} kicks`);
    assert.equal(m.winner(), m.shootout.winner);
    const scored = [a, b].map((k) => k.filter(Boolean).length);
    assert.equal(m.winner(), scored[0] > scored[1] ? 0 : 1);
    assert.deepEqual(m.score, [0, 0], 'penalties do not change the match score');
  }
});
