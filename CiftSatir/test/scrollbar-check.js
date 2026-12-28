/* The card's scrollbar is the slim themed one, never the system's white bar,
   even when the host page styles scrollbars itself.

     node test/scrollbar-check.js     (SHOTS=folder saves a picture)
*/
'use strict';

const fs = require('fs');
const path = require('path');
const { chromium } = require(path.resolve('C:\\Users\\fatih\\ceviri-projesi\\node_modules\\playwright-core'));

const root = path.join(__dirname, '..');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
let failures = 0;
function check(label, ok, detail) {
  if (!ok) failures += 1;
  console.log((ok ? 'ok    ' : 'FAIL  ') + label + (ok ? '' : '  (' + JSON.stringify(detail) + ')'));
}

(async () => {
  // Headless browsers hide scrollbars unless this default flag is dropped.
  const browser = await chromium.launch({ executablePath: EDGE, headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
  try {
    for (const [name, host] of [['sade sayfa', ''], ['kendi çubuğu olan sayfa', 'html{scrollbar-color:red blue;scrollbar-width:auto}::-webkit-scrollbar{width:22px}']]) {
      const page = await browser.newPage({ viewport: { width: 640, height: 400 } });
      await page.setContent('<!doctype html><style>' + host + '</style><body style="margin:0;background:#345">');
      await page.addStyleTag({ path: path.join(root, 'styles.css') });
      for (const file of ['shared/constants.js', 'shared/stemmer.js', 'shared/messaging.js', 'content/motion.js', 'content/panel.js']) {
        await page.addScriptTag({ path: path.join(root, file) });
      }
      const size = await page.evaluate(async () => {
        const DS = window.DualSub;
        const sentences = Array.from({ length: 5 }, () => ({ en: 'She can row the boat across the lake easily.', tr: 'Tekneyle gölü kolayca geçebilir.', level: 'A2' }));
        const view = DS.panel.createPanel();
        const panel = DS.panel.attachPanel(view, {
          lookup: async () => ({ meanings: ['kürek çekmek', 'sıra'], ipa: '/rəʊ/' }),
          sentences: () => new Promise((resolve) => setTimeout(() => resolve({ sentences }), 300))
        });
        document.documentElement.append(panel.el);
        panel.show('row', { left: 80, top: 360, width: 480, height: 30 }, { sentence: 'Row the boat.', trSentence: '' });
        const el = panel.el;
        const read = () => ({ bar: el.offsetWidth - el.clientWidth - 2, text: el.querySelector('.dualsub-panel-meaning').offsetWidth });
        await new Promise((resolve) => setTimeout(resolve, 100));
        const before = read();
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const head = el.querySelector('.dualsub-panel-head');
        el.scrollTop = 90;
        return { before, after: read(), scrolls: el.scrollHeight > el.clientHeight, sideways: el.scrollWidth > el.clientWidth,
          head: head.offsetLeft + head.offsetWidth - el.clientWidth };
      });
      check(name + ': kaydırma çalışıyor, çubuk ince', size.scrolls && size.after.bar === 8, size);
      check(name + ': cümleler gelince yazı yana kaymıyor', size.before.text === size.after.text, size);
      check(name + ': yana taşma yok, başlık tam genişlikte', !size.sideways && size.head === 0, size);
      if (process.env.SHOTS && host) {
        fs.mkdirSync(process.env.SHOTS, { recursive: true });
        await page.screenshot({ path: path.join(process.env.SHOTS, 'cubuk.png') });
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
  process.exitCode = failures ? 1 : 0;
})().catch((error) => { console.error(error); process.exitCode = 1; });
