/* Dragging the subtitle in the real extension: it goes where it is dropped,
   stays there after a reload, a resize and in fullscreen, and a plain click on
   a word still opens its card.

     node test/drag-check.js
*/
'use strict';

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 5351;
const shots = process.env.SHOTS || '';
let failures = 0;
function check(label, ok, detail) {
  if (!ok) failures += 1;
  console.log((ok ? 'ok    ' : 'FAIL  ') + label + (ok ? '' : '  (' + JSON.stringify(detail) + ')'));
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#111">
<div id="player" style="position:relative;width:100vw;height:100vh;background:#000">
<video id="v" muted playsinline preload="auto" style="width:100%;height:100%"><source src="/flower.webm" type="video/webm">
<track kind="subtitles" srclang="en" label="English" src="/en.vtt" default>
<track kind="subtitles" srclang="tr" label="Türkçe" src="/tr.vtt"></video></div>
<script>
 window.playerClicks=0;
 document.getElementById('player').addEventListener('click',()=>{playerClicks++});
</script>`;
const EN = 'WEBVTT\n\n00:00:00.200 --> 00:00:01.500\nTake the boat.\n\n00:00:01.700 --> 00:00:04.600\n' +
  'I was really reluctant to say anything about the old boat because everybody in the village already knew.\n';
const TR = 'WEBVTT\n\n00:00:00.200 --> 00:00:01.500\nTekneyi al.\n\n00:00:01.700 --> 00:00:04.600\n' +
  'Eski tekne hakkında bir şey söylemeye isteksizdim çünkü köydeki herkes zaten biliyordu.\n';

function serve() {
  const text = { '/': ['text/html', PAGE], '/en.vtt': ['text/vtt', EN], '/tr.vtt': ['text/vtt', TR] };
  const server = http.createServer((req, res) => {
    const url = req.url.split('?')[0];
    if (text[url]) return res.writeHead(200, { 'content-type': text[url][0] + '; charset=utf-8' }).end(text[url][1]);
    if (url !== '/flower.webm') return res.writeHead(404).end();
    const data = fs.readFileSync(path.join(root, 'test/vendor/flower.webm'));
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    const start = m ? Number(m[1]) : 0;
    const end = m && m[2] ? Math.min(Number(m[2]), data.length - 1) : data.length - 1;
    res.writeHead(m ? 206 : 200, Object.assign({ 'content-type': 'video/webm', 'accept-ranges': 'bytes', 'content-length': end - start + 1 },
      m ? { 'content-range': `bytes ${start}-${end}/${data.length}` } : {}));
    res.end(data.subarray(start, end + 1));
  });
  return new Promise((resolve) => server.listen(PORT, '127.0.0.1', () => resolve(server)));
}

(async () => {
  const server = await serve();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dualsub-drag-'));
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {
      executablePath: EDGE, headless: true, viewport: { width: 1000, height: 560 },
      args: ['--disable-extensions-except=' + root, '--load-extension=' + root, '--no-first-run', '--mute-audio']
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker', { timeout: 15000 });
    const id = new URL(worker.url()).host;
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    const seek = (t) => page.evaluate((time) => new Promise((resolve) => {
      const v = document.getElementById('v'); v.pause();
      v.addEventListener('seeked', () => setTimeout(resolve, 200), { once: true }); v.currentTime = time;
    }), t);
    const open = async () => {
      await page.goto('http://127.0.0.1:' + PORT + '/');
      await page.waitForSelector('.dualsub-layer', { state: 'attached' });
      await page.waitForFunction(() => document.getElementById('v').readyState >= 1);
      await page.waitForTimeout(500);
      await seek(0.6);
      await page.locator('.dualsub-word').first().waitFor({ timeout: 8000 });
    };
    const box = () => page.evaluate(() => {
      const r = document.querySelector('.dualsub-layer').getBoundingClientRect();
      return { x: (r.left + r.width / 2) / innerWidth, y: r.bottom / innerHeight, left: r.left, right: r.right, top: r.top,
        bottom: r.bottom, w: innerWidth, h: innerHeight };
    });
    const near = (a, b) => Math.abs(a.x - b.x) < 0.02 && Math.abs(a.y - b.y) < 0.02;
    const inside = (b) => b.left >= 0 && b.right <= b.w && b.top >= 0 && b.bottom <= b.h;
    const cardOpen = () => page.evaluate(() => !document.querySelector('.dualsub-panel').classList.contains('is-hidden'));
    const drag = async (selector, x, y) => {
      const from = await page.locator(selector).first().boundingBox();
      const sx = from.x + from.width / 2;
      const sy = from.y + from.height / 2;
      await page.mouse.move(sx, sy);
      await page.mouse.down();
      await page.mouse.move(sx + (x - sx) / 2, sy + (y - sy) / 2, { steps: 6 });
      await page.mouse.move(x, y, { steps: 6 });
      await page.mouse.up();
      await page.waitForTimeout(300);
    };

    await open();
    const start = await box();
    check('altyazı önce altta ve ortada', Math.abs(start.x - 0.5) < 0.01 && start.y > 0.7, start);

    await drag('.dualsub-line.tr', 250, 150);
    const dropped = await box();
    check('Türkçe satırdan tutup sol üste taşındı', Math.abs(dropped.x - 0.25) < 0.03 && dropped.y < 0.4, dropped);
    if (shots) await page.screenshot({ path: path.join(shots, 'surukle-sol-ust.png') });

    await seek(2);
    const long = await box();
    check('uzun satır videonun dışına taşmadı', inside(long), long);
    await seek(0.6);
    check('kısa satır seçilen yere döndü', near(await box(), dropped), await box());

    await page.setViewportSize({ width: 640, height: 380 });
    await page.waitForTimeout(400);
    const small = await box();
    check('pencere küçülünce oranı korudu', near(small, dropped) && inside(small), small);
    await page.setViewportSize({ width: 1000, height: 560 });

    await open();
    check('sayfa yenilenince yeri aynı', near(await box(), dropped), await box());

    await page.evaluate(() => document.getElementById('player').requestFullscreen());
    await page.waitForFunction(() => document.fullscreenElement);
    await page.waitForTimeout(400);
    check('tam ekranda yeri aynı', near(await box(), dropped), await box());

    await drag('.dualsub-word', 740, 300);
    const moved = await box();
    check('tam ekranda kelimeden tutup taşındı', moved.x > 0.6 && moved.y > 0.45, moved);
    check('taşımak kelime kartını açmadı', !(await cardOpen()));
    check('taşımak oynatıcıya tıklama göndermedi', await page.evaluate(() => window.playerClicks) === 0);
    await page.evaluate(() => document.exitFullscreen());
    await page.waitForTimeout(400);

    await page.locator('.dualsub-word').first().click();
    await page.waitForTimeout(300);
    check('kelimeye tıklamak hâlâ kartı açıyor', await cardOpen());
    await page.locator('.dualsub-close-btn').click();

    await drag('.dualsub-line.en', 5, 5);
    check('köşeye taşınca videonun içinde kaldı', inside(await box()), await box());

    const popup = await context.newPage();
    await popup.goto('chrome-extension://' + id + '/ui/popup.html');
    // As in real use, the menu loads while the video's tab is the active one.
    await page.bringToFront();
    await popup.reload();
    await popup.waitForTimeout(600);
    check('menüde sürükleme ipucu var', await popup.locator('.placement-hint').isVisible());
    check('elle taşınınca hazır konumlardan hiçbiri seçili değil', await popup.locator('[data-position][aria-pressed=true]').count() === 0);
    if (shots) {
      await popup.bringToFront();
      await popup.screenshot({ path: path.join(shots, 'surukle-menu.png') });
      await page.bringToFront();
    }
    await popup.click('[data-position=bottom]');
    await popup.waitForTimeout(500);
    await page.bringToFront();
    await page.waitForTimeout(300);
    check('menüdeki "Alt" eski yerine getirdi', near(await box(), start), await box());
    check('sayfa hatası yok', !errors.length, errors);
  } finally {
    if (context) await context.close();
    server.close();
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  process.exitCode = failures ? 1 : 0;
})().catch((error) => { console.error(error); process.exitCode = 1; });
