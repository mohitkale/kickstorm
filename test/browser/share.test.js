import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { preview } from 'vite';
import { launchChrome } from './chrome.js';

let server;
let url;

before(async () => {
  server = await preview({ preview: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  url = server.resolvedUrls.local[0];
});
after(() => server?.close());

// Start a match, play a few seconds and tap the ball into an empty net.
async function scoreGoal(t, view, setup = '') {
  const chrome = await launchChrome();
  t.after(chrome.close);
  const page = await chrome.newPage(view);
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('kickstorm.trained', '1'); localStorage.setItem('kickstorm.controlsSeen', '1'); ${setup}` });
  await page.goto(`${url}?quality=low&seed=7`);
  await page.until('window.__kickstormReady === true', 60);
  await page.click('#btn-play');
  await page.evaluate(`(() => {
    const k = __kickstorm;
    k.simulate(8);
    const m = k.match;
    const striker = m.teams[0].players.at(-1);
    m.toState('play');
    m.restart = null;
    m.teams[1].keeper.pos.set(20, 0, 20);
    k.ball.place(42, 0);
    k.ball.kick(20, 1, 0, 0, striker);
    // fast-forward through the celebration, without drawing it
    for (let i = 0; i < 200 && m.state !== 'replay'; i++) k.simulate(0.1);
  })()`);
  assert.equal(await page.evaluate('__kickstorm.match.state'), 'replay');
  // the button appears with the replay
  await page.until("document.querySelector('#btn-share-goal').getBoundingClientRect().width > 0");
  return page;
}

const shared = (name) => `(({ name, type, size }) => ({ name, type, size }))(__kickstorm.share.${name})`;

// two at a time: without a graphics card each Chrome keeps several processor cores busy
describe('share a goal', { concurrency: 2 }, () => {
  test('laptop: the replay becomes a video, then the match goes on', async (t) => {
    const page = await scoreGoal(t, { width: 1280, height: 720 });
    await page.click('#btn-share-goal');
    await page.until('!!__kickstorm.share.file', 60);
    const file = await page.evaluate(shared('file'));
    assert.match(file.type, /^video\/(mp4|webm)$/);
    assert.match(file.name, /^kickstorm-.+-1-0-.+\.(mp4|webm)$/);
    assert.ok(file.size > 50_000, `${file.size} bytes`);
    assert.equal(await page.evaluate(`${shared('photo')}.type`), 'image/jpeg');
    // it plays, at the clip's size
    await page.until("document.querySelector('#share-video').currentTime > 0.2");
    assert.deepEqual(await page.evaluate("(({ videoWidth: w, videoHeight: h }) => [w, h])(document.querySelector('#share-video'))"), [960, 540]);
    await page.click('#btn-share-close');
    await page.until("['kickoff', 'play'].includes(__kickstorm.match.state)");
    assert.deepEqual(await page.evaluate('__kickstorm.match.score'), [1, 0]);
    assert.deepEqual(page.problems, []);
  });

  test('upright phone: no recording in this browser, so it offers a picture', async (t) => {
    const page = await scoreGoal(t, { width: 390, height: 844, touch: true }, 'delete window.MediaRecorder;');
    await page.click('#btn-share-goal');
    await page.until('!!__kickstorm.share.file');
    const file = await page.evaluate(shared('file'));
    assert.equal(file.type, 'image/jpeg');
    assert.ok(file.size > 20_000, `${file.size} bytes`);
    assert.deepEqual(await page.evaluate("(({ width: w, height: h }) => [w, h])(document.querySelector('#share-canvas'))"), [540, 960]);
    assert.match(await page.evaluate("document.querySelector('#share-status').textContent"), /cannot record/);
    assert.deepEqual(page.problems, []);
  });

  test('an MP4 encoder that does not work is replaced by WebM', async (t) => {
    const broken = `
      const start = MediaRecorder.prototype.start;
      MediaRecorder.prototype.start = function () {
        if (this.mimeType.startsWith('video/mp4')) setTimeout(() => this.onerror({ error: new Error('encoder is busy') }), 200);
        else start.call(this);
      };
      const supported = MediaRecorder.isTypeSupported.bind(MediaRecorder);
      MediaRecorder.isTypeSupported = (type) => type === 'video/mp4' || supported(type);
      const Real = MediaRecorder;
      window.MediaRecorder = class extends Real {
        constructor(stream, options) {
          super(stream, options.mimeType === 'video/mp4' ? {} : options);
          if (options.mimeType === 'video/mp4') Object.defineProperty(this, 'mimeType', { value: 'video/mp4' });
        }
      };`;
    const page = await scoreGoal(t, { width: 844, height: 390, touch: true }, broken);
    await page.click('#btn-share-goal');
    await page.until('!!__kickstorm.share.file', 60);
    assert.equal(await page.evaluate(`${shared('file')}.type`), 'video/webm');
    assert.deepEqual(page.problems, []);
  });

  test('closing the card half way drops the clip and plays on', async (t) => {
    const page = await scoreGoal(t, { width: 844, height: 390, touch: true });
    await page.click('#btn-share-goal');
    await page.until("parseInt(document.querySelector('#share-progress').style.width) > 10");
    await page.click('#btn-share-close');
    await page.until("__kickstorm.match.state === 'play'");
    assert.equal(await page.evaluate('__kickstorm.share.job'), null);
    assert.equal(await page.evaluate('__kickstorm.share.file'), null);
    // the renderer is back to the size of the window
    assert.equal(await page.evaluate("Math.round((document.querySelector('#game').width / document.querySelector('#game').height) * 100)"), Math.round((844 / 390) * 100));
    assert.deepEqual(page.problems, []);
  });
});
