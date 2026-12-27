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

const shown = (selector) => `(document.querySelector('${selector}')?.getClientRects().length || 0) > 0`;

describe('start-up', () => {
  test('site data blocked: the game loads and plays, and the controls card shows only once', async (t) => {
    // the "don't allow sites to save data on your device" setting: reading localStorage throws
    const chrome = await launchChrome({ preferences: { profile: { default_content_setting_values: { cookies: 2 } } } });
    t.after(chrome.close);
    const page = await chrome.newPage();
    await page.goto(`${url}?quality=low&seed=7`);
    await page.until("document.readyState === 'complete'");
    assert.equal(await page.evaluate('(() => { try { return typeof localStorage; } catch (e) { return e.name; } })()'), 'SecurityError', 'site data is blocked');
    await page.until('window.__kickstormReady === true', 60);

    await page.click('#btn-offer-skip');
    await page.click('#btn-play');
    await page.until(shown('#controls'));
    await page.click('#btn-controls-ok');
    await page.until('!__kickstorm.match.opts.demo');
    await page.evaluate('__kickstorm.startMatch()');
    assert.equal(await page.evaluate(shown('#controls')), false, 'the second match starts without the controls card');
    assert.deepEqual(page.problems, []);
  });

  test('no WebGL: a message says why the game cannot start', async (t) => {
    const chrome = await launchChrome({ args: ['--disable-3d-apis'] });
    t.after(chrome.close);
    const page = await chrome.newPage({ width: 844, height: 390, touch: true });
    await page.goto(`${url}?quality=low`);
    // until the stylesheet has loaded, everything hidden still counts as shown
    await page.until("document.querySelector('#no-webgl') && document.readyState === 'complete'");
    await page.until(shown('#no-webgl'));
    assert.match(await page.evaluate("document.querySelector('#no-webgl').innerText"), /WebGL/);
    assert.equal(await page.evaluate(shown('#loading .spinner')), false, 'nothing looks like it is still loading');
  });
});
