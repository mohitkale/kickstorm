import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { preview } from 'vite';
import { launchChrome } from './chrome.js';

let server;
let url;

before(async () => {
  // the built game, as it is published: run `npm run build` first
  server = await preview({ preview: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  url = server.resolvedUrls.local[0];
});
after(() => server?.close());

// one at a time: without a graphics card, one Chrome already keeps the processor busy
describe('smoke', () => {
  for (const [name, view] of [
    ['laptop', { width: 1280, height: 720 }],
    ['phone', { width: 844, height: 390, touch: true }],
  ]) {
    test(`${name}: the game loads, a match starts and nothing is logged as an error`, async (t) => {
      // its own Chrome, so every run is a first visit
      const chrome = await launchChrome();
      t.after(chrome.close);
      const page = await chrome.newPage(view);
      await page.goto(`${url}?quality=low&seed=7`);
      await page.until('window.__kickstormReady === true', 60);

      // first visit: skip the training offer, kick off, close the controls card
      await page.click('#btn-offer-skip');
      await page.click('#btn-play');
      await page.until("!document.querySelector('#controls').classList.contains('hidden')");
      await page.click('#btn-controls-ok');
      await page.until('!__kickstorm.match.opts.demo');
      // fast-forward to the whistle, which takes minutes on a computer without a graphics card
      await page.evaluate("for (let i = 0; i < 300 && __kickstorm.match.state !== 'play'; i++) __kickstorm.simulate(0.1)");
      assert.equal(await page.evaluate('__kickstorm.match.state'), 'play');

      // take the kick-off and check that the match really moves on
      if (view.touch) await page.click('[data-btn="pass"]');
      else await page.key('KeyJ', 'j');
      await page.until('__kickstorm.match.time > 1', 60);
      assert.equal(await page.evaluate('__kickstorm.match.humans.length'), 1);
      assert.notEqual(await page.evaluate("document.querySelector('#clock').textContent"), '00:00');
      assert.ok((await page.evaluate('__kickstorm.rendererInfo().triangles')) > 10000, 'the pitch is drawn');
      assert.deepEqual(page.problems, []);
    });
  }
});
