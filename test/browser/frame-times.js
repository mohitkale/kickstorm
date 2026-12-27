// Prints frame times with and without a clip being recorded: `npm run build`, then
//   node test/browser/frame-times.js [low|medium|high] [phone]
// `phone` is a phone-sized touch screen with the processor slowed down four times.
// Run it on an otherwise idle computer. It uses the graphics card, unlike the tests.
import { preview } from 'vite';
import { launchChrome, sleep } from './chrome.js';

const phone = process.argv.includes('phone');
const quality = ['low', 'medium', 'high'].find((q) => process.argv.includes(q)) || 'medium';
const server = await preview({ preview: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
const gpu = { darwin: ['--use-angle=metal'], win32: ['--use-angle=d3d11'] }[process.platform] || ['--use-angle=gl'];
const chrome = await launchChrome({ args: gpu });
try {
  const page = await chrome.newPage(phone ? { width: 844, height: 390, touch: true, scale: 2 } : { width: 1280, height: 720 });
  await page.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      localStorage.setItem('kickstorm.trained', '1');
      localStorage.setItem('kickstorm.controlsSeen', '1');
      // log the time since the last frame and the script time inside this one
      const raf = window.requestAnimationFrame.bind(window);
      let last = 0;
      window.frames_ = [];
      window.requestAnimationFrame = (f) => raf((t) => {
        const a = performance.now();
        f(t);
        window.frames_.push([t - last, performance.now() - a]);
        last = t;
      });`,
  });
  await page.goto(`${server.resolvedUrls.local[0]}?quality=${quality}&seed=7`);
  await page.until('window.__kickstormReady === true', 60);
  console.log(await page.evaluate(`(() => {
    const gl = document.querySelector('#game').getContext('webgl2');
    return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
  })()`));

  if (phone) await page.send('Emulation.setCPUThrottlingRate', { rate: 4 });

  const rows = {};
  const measure = async (name, wait) => {
    await page.evaluate('frames_.length = 0');
    await wait();
    const frames = await page.evaluate('frames_');
    const at = (i, q) => frames.map((f) => f[i]).sort((a, b) => a - b)[Math.floor((frames.length - 1) * q)];
    const r = (n) => Number(n.toFixed(1));
    rows[name] = {
      fps: r((frames.length * 1000) / frames.reduce((a, f) => a + f[0], 0)),
      'frame p50 ms': r(at(0, 0.5)),
      'frame p95 ms': r(at(0, 0.95)),
      'script p50 ms': r(at(1, 0.5)),
      'script p95 ms': r(at(1, 0.95)),
      resolution: r(await page.evaluate('__kickstorm.rendererInfo().dpr')),
    };
  };
  const score = async () => {
    await page.until("__kickstorm.match.state === 'play'", 30);
    await page.evaluate(`(() => {
      const k = __kickstorm;
      k.simulate(6.5);
      const m = k.match;
      m.toState('play');
      m.restart = null;
      m.teams[1].keeper.pos.set(20, 0, 20);
      k.ball.place(42, 0);
      k.ball.kick(20, 1, 0, 0, m.teams[0].players.at(-1));
    })()`);
    await page.until("__kickstorm.match.state === 'replay'");
  };

  await page.evaluate("__kickstorm.settings.sky = 'day'; __kickstorm.startMatch(); __kickstorm.simulate(6)");
  await sleep(4000); // let the adaptive resolution settle
  await measure('open play', () => sleep(6000));
  await score();
  await measure('replay, not recording', () => sleep(8000));
  await page.until("__kickstorm.match.state !== 'replay'", 20);
  await score();
  await page.click('#btn-share-goal');
  await measure('replay, recording', () => page.until('!__kickstorm.share.job', 30));
  await page.until('!!__kickstorm.share.file');
  await page.until("document.querySelector('#share-video').readyState > 0");
  const clip = await page.evaluate("({ type: __kickstorm.share.file.type, kB: Math.round(__kickstorm.share.file.size / 1000), seconds: document.querySelector('#share-video').duration })");
  await page.click('#btn-share-close');
  await page.until("__kickstorm.match.state === 'play'");
  await measure('open play, after a clip', () => sleep(6000));
  console.table(rows);
  console.log('clip', clip);
} finally {
  await chrome.close();
  await server.close();
}
