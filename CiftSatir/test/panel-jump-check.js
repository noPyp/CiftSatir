/* The word card must not move while the user is reading it.

   Opens the real card over videos of several sizes, delivers the meaning, the
   Turkish line and the five sentences late, and samples the card on every
   animation frame. Any movement, or any part outside the window, is a failure.

     node test/panel-jump-check.js [extension-folder]
*/
'use strict';

const fs = require('fs');
const path = require('path');
const { chromium } = require(path.resolve('C:\\Users\\fatih\\ceviri-projesi\\node_modules\\playwright-core'));

const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const shots = process.env.SHOTS || '';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const SCRIPTS = ['shared/constants.js', 'shared/stemmer.js', 'shared/messaging.js',
  'content/words.js', 'content/motion.js', 'content/panel.js', 'content/overlay.js'];

let failures = 0;
function check(label, ok, detail) {
  if (!ok) failures += 1;
  console.log((ok ? 'ok    ' : 'FAIL  ') + label + (ok ? '' : '  (' + detail + ')'));
}

const CASES = [
  // name, window, video box (left, top, width, height)
  ['büyük pencere', [1280, 720], [0, 0, 1280, 720]],
  ['küçük pencere', [640, 400], [0, 0, 640, 400]],
  ['çok küçük pencere', [420, 260], [0, 0, 420, 260]],
  ['gömülü mini oynatıcı', [320, 180], [0, 0, 320, 180]],
  ['sayfanın üstünde küçük video', [1280, 720], [20, 0, 480, 270]],
  ['sağ altta küçük video', [1280, 720], [860, 480, 400, 225]]
];

async function run(browser, [name, [width, height], box]) {
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setContent('<!doctype html><body style="margin:0;background:#345"><video id="v" style="position:absolute;' +
    `left:${box[0]}px;top:${box[1]}px;width:${box[2]}px;height:${box[3]}px;background:#000"></video>`);
  await page.addStyleTag({ path: path.join(root, 'styles.css') });
  for (const file of SCRIPTS.filter((name) => fs.existsSync(path.join(root, name)))) await page.addScriptTag({ path: path.join(root, file) });

  const result = await page.evaluate(async () => {
    const DS = window.DualSub;
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const video = document.getElementById('v');
    const overlay = DS.overlay.createOverlay();
    const sentences = Array.from({ length: 5 }, (_, i) => ({
      en: 'She was reluctant to leave the house before the storm had passed, number ' + i + '.',
      tr: 'Fırtına geçmeden evden ayrılmaya isteksizdi, bu da örnek cümle ' + i + '.', level: 'B1'
    }));
    const panel = DS.overlay.attachPanelToOverlay(overlay, {
      lookup: () => wait(620).then(() => ({ meanings: ['isteksiz', 'gönülsüz'], partOfSpeech: 'sıfat', ipa: '/rɪˈlʌktənt/' })),
      refine: () => wait(920).then(() => ({ meanings: ['isteksiz', 'pek yanaşmayan', 'gönülsüz davranan'] })),
      sentences: () => wait(760).then(() => ({ sentences }))
    });
    document.documentElement.append(overlay, panel.el);

    let turkish = null;
    const en = { id: 1, start: 0, end: 9, text: 'I was reluctant to say anything about it.' };
    const store = { has: () => true, pairAt: () => ({ en, tr: turkish }) };
    const settings = { enabled: true, fontSize: 100 };
    let clicked = null;
    const draw = () => DS.overlay.updateOverlay(overlay, video, store, settings, (event, span) => { clicked = span; });
    draw();
    [...overlay.querySelectorAll('.dualsub-word')].find((el) => /reluctant/.test(el.textContent)).click();
    panel.show(clicked.textContent.trim(), overlay.getBoundingClientRect(), { sentence: en.text, trSentence: '' });

    // The opening (0.4 s) scales the card; the content above arrives after it.
    await Promise.all(panel.el.getAnimations().map((animation) => animation.finished));
    const samples = [];
    const read = () => {
      const card = panel.el.getBoundingClientRect();
      const word = panel.el.querySelector('.dualsub-panel-word').getBoundingClientRect();
      return { top: card.top, left: card.left, right: card.right, bottom: card.bottom, word: word.top };
    };
    const until = performance.now() + 900;
    setTimeout(() => { turkish = { id: 2, text: 'Bu konuda bir şey söylemeye isteksizdim.' }; draw(); }, 200);
    while (performance.now() < until) {
      samples.push(read());
      await new Promise(requestAnimationFrame);
    }
    const moved = Math.max(...['top', 'left', 'bottom', 'word'].map((key) =>
      Math.max(...samples.map((s) => s[key])) - Math.min(...samples.map((s) => s[key]))));
    const last = samples[samples.length - 1];

    // Scrolling the sentences keeps the word and the play button reachable.
    panel.el.scrollTop = 9999;
    await new Promise(requestAnimationFrame);
    const box = panel.el.getBoundingClientRect();
    const inside = (selector) => {
      const r = panel.el.querySelector(selector).getBoundingClientRect();
      return r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
    };
    return {
      moved, last, count: panel.el.querySelectorAll('.dualsub-sentence').length,
      reachable: inside('.dualsub-close-btn') && 
        (inside('.dualsub-panel-foot .dualsub-play-btn') || inside('.dualsub-play-mini')),
      width: innerWidth, height: innerHeight
    };
  });

  check(name + ': 5 cümle geldi', result.count === 5, result.count);
  check(name + ': kart yerinden oynamadı', result.moved <= 1, Math.round(result.moved) + ' px oynadı');
  const l = result.last;
  check(name + ': kart pencerenin içinde', l.top >= 0 && l.left >= 0 && l.right <= result.width && l.bottom <= result.height,
    JSON.stringify(l));
  check(name + ': kaydırınca kapat ve sürdür görünüyor', result.reachable, 'görünmüyor');
  check(name + ': sayfa hatası yok', !errors.length, errors.join(' | '));
  if (shots) {
    await page.evaluate(() => { document.querySelector('.dualsub-panel').scrollTop = 0; });
    await page.screenshot({ path: path.join(shots, 'kart-' + width + 'x' + height + '-' + box[2] + '.png') });
  }
  await page.close();
}

(async () => {
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  try {
    await Promise.all(CASES.map((item) => run(browser, item)));
  } finally {
    await browser.close();
  }
  console.log(failures ? '\n' + failures + ' hata' : '\nKart sabit duruyor.');
  process.exitCode = failures ? 1 : 0;
})().catch((error) => { console.error(error); process.exitCode = 1; });
