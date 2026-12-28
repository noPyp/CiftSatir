/* The card's motion: the word lands exactly on the title, nothing is left
   behind, closing really hides the card, and "reduce motion" switches it off.

     node test/motion-check.js        (SHOTS=folder saves frames of the opening)
*/
'use strict';

const fs = require('fs');
const path = require('path');
const { chromium } = require(path.resolve('C:\\Users\\fatih\\ceviri-projesi\\node_modules\\playwright-core'));

const root = path.join(__dirname, '..');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const SCRIPTS = ['shared/constants.js', 'shared/stemmer.js', 'shared/messaging.js',
  'content/words.js', 'content/motion.js', 'content/panel.js', 'content/overlay.js'];
let failures = 0;
function check(label, ok, detail) {
  if (!ok) failures += 1;
  console.log((ok ? 'ok    ' : 'FAIL  ') + label + (ok ? '' : '  (' + JSON.stringify(detail) + ')'));
}

async function open(browser, size, reducedMotion) {
  const page = await browser.newPage({ viewport: size, reducedMotion });
  page.errors = [];
  page.on('pageerror', (error) => page.errors.push(error.message));
  await page.setContent('<!doctype html><body style="margin:0;background:linear-gradient(120deg,#26415c,#7a4b3a)">' +
    '<video id="v" style="position:absolute;inset:0;width:100vw;height:100vh"></video>');
  await page.addStyleTag({ path: path.join(root, 'styles.css') });
  for (const file of SCRIPTS) await page.addScriptTag({ path: path.join(root, file) });
  await page.evaluate(() => {
    const DS = window.DualSub;
    const later = (ms, value) => new Promise((resolve) => setTimeout(() => resolve(value), ms));
    const sentences = ['He was reluctant to answer.', 'She gave a reluctant smile.', 'They were reluctant to leave.',
      'I am reluctant to agree.', 'A reluctant hero saved us.'].map((en) => ({ en, tr: 'Örnek cümlenin Türkçesi.', level: 'B1' }));
    window.overlay = DS.overlay.createOverlay();
    window.panel = DS.overlay.attachPanelToOverlay(overlay, {
      lookup: () => later(650, { meanings: ['isteksiz', 'gönülsüz'], partOfSpeech: 'sıfat', ipa: '/rɪˈlʌktənt/' }),
      sentences: () => later(800, { sentences }),
      isStarred: () => later(10, { starred: false, owner: null }),
      setStarred: () => later(10, true),
      onHide: () => { window.hidden = true; }
    });
    document.documentElement.append(overlay, panel.el);
    window.cue = { id: 1, start: 0, end: 9, text: 'I was reluctant to say anything.' };
    window.draw = () => DS.overlay.updateOverlay(overlay, document.getElementById('v'),
      { has: () => true, pairAt: () => ({ en: cue, tr: { id: 2, text: 'Bir şey söylemeye isteksizdim.' } }) },
      { enabled: true, fontSize: 100 }, (event, span) => {
        panel.show(span.textContent, overlay.getBoundingClientRect(), { sentence: cue.text, trSentence: '' },
          span.getBoundingClientRect());
      });
    draw();
  });
  return page;
}

const clickWord = (page) => page.evaluate(() => {
  window.span = [...document.querySelectorAll('.dualsub-word')].find((el) => /reluctant/.test(el.textContent));
  span.click();
});

async function normal(browser, size) {
  const name = size.width + 'x' + size.height + ': ';
  const page = await open(browser, size, 'no-preference');
  await page.waitForTimeout(300);
  await clickWord(page);

  // Freeze every running animation at fixed moments, so the frames are exact.
  const at = async (time) => {
    const boxes = await page.evaluate((t) => {
      for (const a of document.getAnimations()) { a.pause(); a.currentTime = t; }
      const box = (el) => { const r = el && el.getBoundingClientRect(); return r && { x: r.left, w: r.width, mid: r.top + r.height / 2 }; };
      return { clone: box(document.querySelector('.dualsub-flying-word')), title: box(document.querySelector('.dualsub-panel-word')), word: box(span) };
    }, time);
    if (process.env.SHOTS && size.width === 640) {
      await page.screenshot({ path: path.join(process.env.SHOTS, 'acilis-' + String(time).padStart(3, '0') + '.png') });
    }
    return boxes;
  };
  const near = (a, b) => a && b && ['x', 'w', 'mid'].every((key) => Math.abs(a[key] - b[key]) < 1.5);
  const start = await at(0);
  check(name + 'uçuş tıklanan kelimeden başlıyor', near(start.clone, start.word), start);
  await at(60);
  await at(140);
  const end = await at(379);
  check(name + 'uçuş kartın başlığına iniyor', near(end.clone, end.title), end);
  await page.evaluate(() => document.getAnimations().forEach((a) => a.play()));

  await page.waitForFunction(() => document.querySelectorAll('.dualsub-sentence').length === 5);
  if (process.env.SHOTS && size.width === 640) {
    await page.waitForTimeout(110);
    await page.screenshot({ path: path.join(process.env.SHOTS, 'cumleler.png') });
  }
  await page.waitForFunction(() => !document.getAnimations().length, null, { timeout: 6000 }).catch(() => {});
  const settled = await page.evaluate(() => ({
    clones: document.querySelectorAll('.dualsub-flying-word').length,
    running: document.getAnimations().length,
    title: getComputedStyle(document.querySelector('.dualsub-panel-word')).opacity,
    dim: [...document.querySelectorAll('.dualsub-sentence, .dualsub-panel')].filter((el) => getComputedStyle(el).opacity !== '1').length
  }));
  check(name + 'her şey yerine oturdu, artık kalmadı', !settled.clones && !settled.running && settled.title === '1' && !settled.dim, settled);

  await page.click('.dualsub-star-btn');
  const sparks = await page.locator('.dualsub-spark').count();
  if (process.env.SHOTS && size.width === 640) {
    await page.waitForTimeout(130);
    await page.screenshot({ path: path.join(process.env.SHOTS, 'yildiz.png') });
  }
  await page.waitForTimeout(800);
  check(name + 'yıldız parıltısı gelip temizleniyor', sparks === 8 && await page.locator('.dualsub-spark').count() === 0 &&
    await page.locator('.dualsub-star-btn').innerText() === '★', sparks);

  await page.click('.dualsub-close-btn');
  await page.waitForTimeout(260);
  const closed = await page.evaluate(() => [getComputedStyle(document.querySelector('.dualsub-panel')).display, window.hidden, panel.isOpen()]);
  check(name + 'kart kapanınca gerçekten gizleniyor', closed[0] === 'none' && closed[1] === true && !closed[2], closed);

  // A rolling caption that grows by a word must not flicker; a new line eases in.
  await page.waitForTimeout(300);
  const moving = await page.evaluate(async () => {
    const line = document.querySelector('.dualsub-line.en');
    const count = () => line.getAnimations().length;
    cue = { id: 3, text: 'I was reluctant to say anything. Then' }; draw(); const rolling = count();
    await new Promise((resolve) => setTimeout(resolve, 500));
    cue = { id: 4, text: 'He smiled.' }; draw();
    return [rolling, count()];
  });
  check(name + 'yeni satır yumuşak geliyor, uzayan satır titremiyor', moving[0] === 0 && moving[1] === 1, moving);
  check(name + 'sayfa hatası yok', !page.errors.length, page.errors);
  await page.close();
}

async function still(browser) {
  const page = await open(browser, { width: 640, height: 400 }, 'reduce');
  await clickWord(page);
  const count = await page.evaluate(() => [document.getAnimations().length, document.querySelectorAll('.dualsub-flying-word').length]);
  await page.waitForFunction(() => document.querySelectorAll('.dualsub-sentence').length === 5);
  const later = await page.evaluate(() => document.getAnimations().length);
  await page.click('.dualsub-star-btn');
  const star = await page.evaluate(() => document.getAnimations().length + document.querySelectorAll('.dualsub-spark').length);
  check('hareketi azalt açıkken hiçbir animasyon yok', !count[0] && !count[1] && !later && !star, [count, later, star]);
  check('hareketi azalt: sayfa hatası yok', !page.errors.length, page.errors);
  await page.close();
}

(async () => {
  if (process.env.SHOTS) fs.mkdirSync(process.env.SHOTS, { recursive: true });
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  try {
    await Promise.all([normal(browser, { width: 640, height: 400 }), normal(browser, { width: 1280, height: 720 }), still(browser)]);
  } finally {
    await browser.close();
  }
  process.exitCode = failures ? 1 : 0;
})().catch((error) => { console.error(error); process.exitCode = 1; });
