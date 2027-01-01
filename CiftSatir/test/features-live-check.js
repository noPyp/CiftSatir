/* Real browser, real extension: pause at the end of a line, the transcript,
   turning a site off, and the saved-word list with its downloads.

     node test/features-live-check.js
*/
'use strict';

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 5349;
const shots = process.env.SHOTS || '';
let failures = 0;
function check(label, ok, detail) {
  if (!ok) failures += 1;
  console.log((ok ? 'ok    ' : 'FAIL  ') + label + (ok ? '' : '  (' + JSON.stringify(detail) + ')'));
}

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#111">
<video id="v" muted playsinline preload="auto" style="width:100vw;height:100vh"><source src="/flower.webm" type="video/webm">
<track kind="subtitles" srclang="en" label="English" src="/s.vtt" default></video>`;
const VTT = 'WEBVTT\n\n1\n00:00:00.200 --> 00:00:01.500\nWhat are you doing here today?\n\n' +
  '2\n00:00:01.700 --> 00:00:02.800\nI was reluctant to say anything.\n\n3\n00:00:03.400 --> 00:00:04.600\nNever mind the cars outside.\n';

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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (probe, ms = 8000) => {
  for (const stop = Date.now() + ms; Date.now() < stop; await sleep(100)) {
    const value = await probe();
    if (value) return value;
  }
  return null;
};

(async () => {
  const server = await serve();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dualsub-features-'));
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {
      executablePath: EDGE, headless: true, viewport: { width: 900, height: 560 }, acceptDownloads: true,
      args: ['--disable-extensions-except=' + root, '--load-extension=' + root, '--no-first-run', '--mute-audio',
        '--autoplay-policy=no-user-gesture-required']
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker', { timeout: 15000 });
    const id = new URL(worker.url()).host;
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('http://127.0.0.1:' + PORT + '/');
    await page.waitForSelector('.dualsub-layer', { state: 'attached' });

    const video = () => page.evaluate(() => {
      const v = document.getElementById('v');
      return { paused: v.paused, time: v.currentTime };
    });
    const playFrom = (time) => page.evaluate((t) => {
      const v = document.getElementById('v');
      if (t !== null) v.currentTime = t;
      return v.play();
    }, time);
    const settings = () => worker.evaluate(async () => (await chrome.storage.local.get('settings')).settings || {});
    await page.locator('.dualsub-word', { hasText: /^What$/ }).waitFor({ timeout: 8000 }).catch(() => {});

    // ---- pause at the end of a line ----
    await page.keyboard.press('p');
    check('P ayarı açar ve kaydeder', await until(async () => (await settings()).autoPause === true));
    await playFrom(0);
    await until(async () => (await video()).paused, 6000);
    let now = await video();
    check('ilk satırın sonunda duraklar', now.paused && now.time > 1.2 && now.time < 1.55, now);
    await playFrom(null);
    await until(async () => (await video()).paused && (await video()).time > 2, 6000);
    now = await video();
    check('devam edince ikinci satırın sonunda duraklar', now.paused && now.time > 2.5 && now.time < 2.85, now);
    await page.keyboard.press('p');
    check('P ayarı kapatır', await until(async () => (await settings()).autoPause === false));
    await playFrom(0);
    await sleep(2200);
    check('kapalıyken durmaz', !(await video()).paused, await video());
    await page.evaluate(() => document.getElementById('v').pause());

    // ---- transcript ----
    const list = page.locator('[data-dualsub-menu="transcript"]');
    await page.keyboard.press('v');
    check('V dökümü açar', await until(async () => await list.count() === 1));
    await sleep(600);
    if (shots) await page.screenshot({ path: path.join(shots, 'dokum.png') });
    const box = await list.boundingBox();
    // The list is in a closed shadow root: rows are clicked where they are drawn.
    await page.evaluate(() => { document.getElementById('v').currentTime = 0; });
    let jumped = false;
    for (let y = box.y + 45; y < box.y + box.height && !jumped; y += 20) {
      await page.mouse.click(box.x + box.width / 2, y);
      jumped = (await video()).time > 3.3;
    }
    check('dökümde satıra tıklayınca o ana gider', jumped, await video());
    await page.keyboard.press('v');
    check('V dökümü kapatır', await until(async () => await list.count() === 0));

    // ---- the menu on the player: transcript button and site switch ----
    const openMenu = async () => {
      await page.mouse.move(300, 300);
      await page.mouse.click(32, 32);
      return until(async () => {
        const frame = page.frames().find((item) => item.url().includes('ui/popup.html'));
        return frame && await frame.locator('#siteRow').isVisible().catch(() => false) ? frame : null;
      });
    };
    let menu = await openMenu();
    check('oynatıcı menüsünde site anahtarı görünür', Boolean(menu));
    if (shots) await page.screenshot({ path: path.join(shots, 'menu.png') });
    await menu.click('#transcriptButton');
    check('menüdeki düğme dökümü açar', await until(async () => await list.count() === 1));

    menu = await openMenu();
    await menu.click('label#siteRow');
    check('site kapatılınca altyazı katmanı kalkar',
      await until(async () => await page.locator('.dualsub-layer').count() === 0));
    check('site adı ayara yazılır', (await settings()).disabledSites?.includes('127.0.0.1'), await settings());
    check('döküm de kapanır', await list.count() === 0);
    check('genel anahtar açık kalır', (await settings()).enabled !== false);
    await page.reload();
    await sleep(2500);
    check('yenileyince kapalı kalır', await page.locator('.dualsub-layer').count() === 0);
    menu = await openMenu();
    check('kapalı sitede logo ve anahtar durur', Boolean(menu) && !(await menu.isChecked('#siteToggle')));
    await menu.click('label#siteRow');
    check('yeniden açınca katman geri gelir',
      await until(async () => await page.locator('.dualsub-layer').count() === 1));

    // ---- saved words ----
    await worker.evaluate(() => chrome.storage.local.set({ 'dualsub:library:v1': [
      { word: 'reluctant', meanings: ['isteksiz'], savedAt: 2, source: { sentence: 'I was reluctant.' } },
      { word: 'apple', meanings: ['elma'], savedAt: 1 }
    ] }));
    const popup = await context.newPage();
    popup.on('pageerror', (error) => errors.push(error.message));
    await popup.goto('chrome-extension://' + id + '/ui/popup.html');
    await popup.click('#savedButton');
    const rows = () => popup.locator('#savedList li strong').allTextContents();
    await until(async () => (await rows()).length === 2);
    await popup.selectOption('#savedSort', 'az');
    check('A-Z sıralama', (await rows()).join() === 'apple,reluctant', await rows());
    await popup.fill('#savedSearch', 'isteksiz');
    check('arama', (await rows()).join() === 'reluctant', await rows());
    await popup.fill('#savedSearch', '');
    // The rows slide in one by one; let them land before looking.
    await sleep(800);
    if (shots) await popup.screenshot({ path: path.join(shots, 'kelimeler.png'), fullPage: true });

    for (const [button, name] of [['#exportTsv', 'ciftsatir-kelimeler.tsv'], ['#exportJson', 'ciftsatir-kelimeler.json']]) {
      const [file] = await Promise.all([popup.waitForEvent('download'), popup.click(button)]);
      const text = fs.readFileSync(await file.path(), 'utf8');
      check(name + ' iner ve iki kelimeyi taşır',
        file.suggestedFilename() === name && text.includes('reluctant') && text.includes('apple'), text);
    }

    const remove = popup.getByRole('button', { name: 'apple kelimesini sil' });
    await remove.click();
    check('ilk basışta silmez, sorar', (await rows()).length === 2 && await remove.textContent() === 'Emin misin?');
    await remove.click();
    check('ikinci basışta siler', await until(async () => (await rows()).join() === 'reluctant'), await rows());
    check('depodan da silinir', await worker.evaluate(async () =>
      (await chrome.storage.local.get('dualsub:library:v1'))['dualsub:library:v1'].length === 1));

    check('sayfa hatası yok', !errors.length, errors);
  } finally {
    await context?.close();
    server.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
  process.exitCode = failures ? 1 : 0;
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
