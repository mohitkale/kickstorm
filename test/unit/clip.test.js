import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEAMS } from '../../src/core/constants.js';
import { VIDEO_TYPES, clipCaption, clipFileName, clipSeconds, clipSize, photoStep, pickVideoType, recordingType, replayStepAt } from '../../src/game/clip.js';

const goal = { home: TEAMS[0], away: TEAMS[1], team: TEAMS[0], score: [2, 1], number: 10, clock: "67'" };

test('MP4 is chosen over WebM, and WebM over nothing', () => {
  assert.match(pickVideoType(() => true), /^video\/mp4/);
  assert.match(pickVideoType((t) => t.startsWith('video/webm')), /^video\/webm/);
  assert.equal(pickVideoType(() => false), null);
  assert.ok(VIDEO_TYPES.length);
});

test('a browser with no MediaRecorder gets the picture', () => assert.equal(recordingType(), null));

test('a full six-second replay makes a clip of about nine seconds', () => {
  assert.ok(Math.abs(clipSeconds(180) - 9) < 0.1);
});

test('the clip starts at the first frame, never goes back, and ends on the last', () => {
  for (const n of [31, 60, 180]) {
    let prev = replayStepAt(0, n);
    assert.equal(prev, 0);
    for (let t = 0; t <= clipSeconds(n); t += 1 / 30) {
      const step = replayStepAt(t, n);
      assert.ok(step >= prev && step <= n - 1);
      prev = step;
    }
    assert.ok(Math.abs(prev - (n - 1)) < 1e-6, `${n} frames end on ${prev}`);
  }
});

test('the picture is taken just before the end, even of a short replay', () => {
  assert.equal(photoStep(180), 170);
  assert.equal(photoStep(5), 0);
});

test('the clip is upright on an upright phone and smaller on slow devices', () => {
  assert.deepEqual(clipSize(false, 'high'), { w: 1280, h: 720 });
  assert.deepEqual(clipSize(true, 'medium'), { w: 720, h: 1280 });
  assert.deepEqual(clipSize(false, 'low'), { w: 960, h: 540 });
});

test('file names carry the score and match the file type', () => {
  assert.equal(clipFileName(goal, 'video/mp4'), 'kickstorm-stc-2-1-vol.mp4');
  assert.equal(clipFileName(goal, 'video/webm'), 'kickstorm-stc-2-1-vol.webm');
  assert.equal(clipFileName(goal, 'image/jpeg'), 'kickstorm-stc-2-1-vol.jpg');
});

test('the caption names the scorer, or says it was an own goal', () => {
  assert.equal(clipCaption(goal), "#10 STORM CITY  67'");
  assert.equal(clipCaption({ ...goal, ownGoal: true }), "OWN GOAL  67'");
});
