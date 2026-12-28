/* The word card in the real extension: a small window, a player that toggles
   playback on click, fullscreen, and the popup's saved-word list.

     node test/small-window-check.js
*/
'use strict';

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { chromium } = require(path.resolve('C:\\Users\\fatih\\ceviri-projesi\\node_modules\\playwright-core'));

const root = path.resolve(__dirname, '..');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 5347;
const shots = process.env.SHOTS || '';
let failures = 0;
function check(label, ok, detail) {
  if (!ok) failures += 1;
  console.log((ok ? 'ok    ' : 'FAIL  ') + label + (ok ? '' : '  (' + JSON.stringify(detail) + ')'));
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#111">
<div id="player" style="position:relative;width:100vw;height:100vh;background:#000">
<video id="v" muted playsinline preload="auto" style="width:100%;height:100%"><source src="/flower.webm" type="video/webm">
<track kind="subtitles" srclang="en" label="English" src="/s.vtt" default></video></div>
<script>
 window.playerClicks=0;const v=document.getElementById('v'),p=document.getElementById('player');
 p.addEventListener('click',()=>{playerClicks++;v.paused?v.play():v.pause()});
 p.addEventListener('dblclick',()=>{playerClicks+=100});
</script>`;
const VTT = 'WEBVTT\n\n1\n00:00:00.200 --> 00:00:01.500\nWait...what are you doing?\n\n' +
  '2\n00:00:01.700 --> 00:00:02.600\nI was reluctant to say anything.\n\n3\n00:00:03.400 --> 00:00:04.600\nNever mind the cars outside.\n';

function serve() {
  const server = http.createServer((req, res) => {
    const url = req.url.split('?')[0];
    if (url === '/') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE);
    if (url === '/s.vtt') return res.writeHead(200, { 'content-type': 'text/vtt; charset=utf-8' }).end(VTT);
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dualsub-small-'));
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {
      executablePath: EDGE, headless: true, viewport: { width: 640, height: 380 },
      args: ['--disable-extensions-except=' + root, '--load-extension=' + root, '--no-first-run', '--mute-audio',
        '--autoplay-policy=no-user-gesture-required']
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker', { timeout: 15000 });
    const id = new URL(worker.url()).host;
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('http://127.0.0.1:' + PORT + '/');
    const seek = (t) => page.evaluate((time) => new Promise((resolve) => {
      const v = document.getElementById('v'); v.pause();
      v.addEventListener('seeked', () => setTimeout(resolve, 60), { once: true }); v.currentTime = time;
    }), t);
    const word = (text) => page.locator('.dualsub-word', { hasText: new RegExp('^' + text + '$') }).first();
    const state = () => page.evaluate(() => {
      const card = document.querySelector('.dualsub-panel');
      const r = card.getBoundingClientRect();
      const v = document.getElementById('v');
      return { open: !card.classList.contains('is-hidden'), top: r.top, bottom: r.bottom, height: innerHeight,
        paused: v.paused, time: v.currentTime, clicks: window.playerClicks };
    });
    const waitCard = (open) => page.waitForFunction((want) =>
      !document.querySelector('.dualsub-panel').classList.contains('is-hidden') === want, open, { timeout: 5000 }).then(() => true, () => false);

    await page.waitForSelector('.dualsub-layer', { state: 'attached' });
    await seek(0.6);
    await word('what').waitFor({ timeout: 8000 });
    check('"Wait...what" iki ayrı kelime', await word('Wait').count() === 1 && await word('what').count() === 1);

    await seek(2);
    await word('reluctant').click();
    check('küçük pencerede kart açıldı', await waitCard(true));
    // The opening scales the card; from then on it must stay put.
    await page.evaluate(() => Promise.all(document.querySelector('.dualsub-panel').getAnimations().map((a) => a.finished)));
    const first = await state();
    let moved = 0;
    for (let i = 0; i < 25; i += 1) {
      await page.waitForTimeout(80);
      moved = Math.max(moved, Math.abs((await state()).top - first.top));
    }
    check('kart 2 sn boyunca yerinde durdu', moved <= 1, moved);
    check('kart pencerenin içinde', first.top >= 0 && first.bottom <= first.height, first);
    if (shots) await page.screenshot({ path: path.join(shots, 'gercek-kucuk.png') });

    await page.locator('.dualsub-panel .dualsub-panel-word').click();
    await page.locator('.dualsub-panel .dualsub-panel-word').dblclick();
    let now = await state();
    check('karta tıklamak oynatıcıya ulaşmadı', now.clicks === 0 && now.paused && now.open, now);

    await page.locator('.dualsub-us-btn').click();
    check('düğmeye tıklamak odağı kartta bırakmıyor', await page.evaluate(() =>
      !document.querySelector('.dualsub-panel').contains(document.activeElement)));
    await page.evaluate(() => document.getElementById('v').play());
    check('video oynayınca kart kapandı', await waitCard(false));

    await seek(3);
    await page.keyboard.press('a');
    await page.waitForTimeout(150);
    now = await state();
    check('sessizlikte A, az önceki cümleye döndü', Math.abs(now.time - 1.72) < 0.1, now.time);
    await page.keyboard.press('a');
    await page.waitForTimeout(150);
    now = await state();
    check('cümle içindeyken A, bir öncekine döndü', Math.abs(now.time - 0.22) < 0.1, now.time);

    await page.evaluate(() => { window.playerClicks = 0; });
    await seek(2);
    await page.evaluate(() => document.getElementById('player').requestFullscreen());
    await page.waitForFunction(() => document.fullscreenElement);
    await page.waitForTimeout(300);
    await word('reluctant').click();
    check('tam ekranda kart açıldı', await waitCard(true));
    await page.locator('.dualsub-panel .dualsub-panel-word').click();
    await page.locator('.dualsub-star-btn').focus();
    await page.waitForFunction(() => !document.querySelector('.dualsub-star-btn').disabled, null, { timeout: 12000 });
    await page.locator('.dualsub-star-btn').click();
    await page.waitForTimeout(400);
    now = await state();
    check('tam ekranda karta tıklamak videoyu oynatmadı', now.clicks === 0 && now.paused && now.open, now);
    await page.waitForFunction(() => document.querySelector('.dualsub-star-btn').classList.contains('is-starred') &&
      !document.querySelector('.dualsub-star-btn').disabled, null, { timeout: 15000 }).catch(() => {});

    const popup = await context.newPage();
    popup.on('pageerror', (error) => errors.push('popup: ' + error.message));
    await popup.setViewportSize({ width: 360, height: 560 });
    await popup.goto('chrome-extension://' + id + '/ui/popup.html');
    await popup.waitForFunction(() => document.getElementById('savedCount').textContent === '1', null, { timeout: 10000 }).catch(() => {});
    if (shots) await popup.screenshot({ path: path.join(shots, 'popup-ana.png'), fullPage: true });
    await popup.click('#savedButton');
    const list = await popup.innerText('#savedList');
    check('popup kaydedilen kelimeyi gösteriyor', /reluctant/.test(list) && /I was reluctant/.test(list), list);
    if (shots) await popup.screenshot({ path: path.join(shots, 'popup-liste.png') });
    await popup.keyboard.press('Escape');
    check('popup Esc ile ana ekrana dönüyor', await popup.locator('#home').isVisible());

    // The colours under the mouse: chosen in the popup, seen on the subtitle.
    await page.bringToFront();
    await page.evaluate(() => document.fullscreenElement && document.exitFullscreen());
    await page.locator('.dualsub-close-btn').click();
    await waitCard(false);
    await seek(2);
    const hovered = async () => {
      await page.mouse.move(2, 2);
      await word('reluctant').hover();
      await page.waitForTimeout(300);
      return word('reluctant').evaluate((el) => [getComputedStyle(el).color, getComputedStyle(el).backgroundColor].join(' | '));
    };
    const before = await hovered();
    check('varsayılan görünüm aynı kaldı', before === 'rgb(255, 255, 255) | rgba(255, 210, 63, 0.35)', before);
    // As in real use, the popup opens while the video's tab is the active one.
    await popup.reload();
    await popup.waitForTimeout(500);
    await popup.click('#styleButton');
    await popup.fill('#hoverTextColorInput', '#00ffcc');
    await popup.fill('#hoverColorInput', '#7a00ff');
    await popup.fill('#hoverOpacityRange', '80');
    await popup.waitForTimeout(500);
    const sample = await popup.locator('#sampleEn span').evaluate((el) => getComputedStyle(el).color);
    check('popup önizlemesi seçilen rengi gösteriyor', sample === 'rgb(0, 255, 204)', sample);
    if (shots) await popup.screenshot({ path: path.join(shots, 'popup-renk.png'), fullPage: true });
    await page.bringToFront();
    const chosen = await hovered();
    check('kelimenin yazı ve kutu rengi değişti', chosen === 'rgb(0, 255, 204) | rgba(122, 0, 255, 0.8)', chosen);
    if (shots) await page.screenshot({ path: path.join(shots, 'altyazi-renk.png') });
    await popup.fill('#hoverOpacityRange', '0');
    await popup.waitForTimeout(500);
    check('0 "Kutu yok" yazıyor', await popup.innerText('#hoverOpacityValue') === 'Kutu yok');
    await page.bringToFront();
    const none = await hovered();
    check('kutu tamamen kapanabiliyor', none === 'rgb(0, 255, 204) | rgba(122, 0, 255, 0)', none);
    await popup.reload();
    await popup.waitForTimeout(500);
    check('seçimler popup kapanıp açılınca duruyor', await popup.inputValue('#hoverTextColorInput') === '#00ffcc' &&
      await popup.inputValue('#hoverOpacityRange') === '0');
    await popup.click('#styleButton');
    await popup.click('#resetStyleButton');
    await popup.waitForTimeout(500);
    await page.bringToFront();
    const reset = await hovered();
    check('"Görünümü sıfırla" bunları da sıfırlıyor', reset === before, reset);
    check('sayfa hatası yok', !errors.length, errors);
  } finally {
    if (context) await context.close();
    server.close();
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  process.exitCode = failures ? 1 : 0;
})().catch((error) => { console.error(error); process.exitCode = 1; });
