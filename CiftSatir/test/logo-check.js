/* Where the logo appears: the rules on their own, then the real extension on
   pages served under the real site names (nothing is fetched from those sites).

     node test/logo-check.js
*/
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '..');
globalThis.self = globalThis;
require(path.join(root, 'content/logo-rules.js'));
const { siteKind, wantsLogo } = globalThis.DualSub.logoRules;

const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
let failures = 0;
function check(label, ok, detail) {
  if (!ok) failures += 1;
  console.log((ok ? 'ok    ' : 'FAIL  ') + label + (ok ? '' : '  (' + JSON.stringify(detail) + ')'));
}

const kinds = {
  clip: ['www.instagram.com', 'www.tiktok.com', 'www.threads.com', 'tr.pinterest.com', 'www.pinterest.co.uk', 'www.snapchat.com'],
  feed: ['x.com', 'twitter.com', 'www.facebook.com', 'old.reddit.com', 'web.whatsapp.com', 'www.twitch.tv', 'meet.google.com'],
  '': ['www.netflix.com', 'www.youtube.com', 'www.ted.com', 'netflix.com', 'box.com', 'notinstagram.com', 'instagram.com.example.org', '']
};
for (const [kind, hosts] of Object.entries(kinds)) {
  const wrong = hosts.filter((host) => siteKind(host) !== kind);
  check('site türü: ' + (kind || 'normal'), !wrong.length, wrong);
}

const film = { width: 1920, height: 1080, duration: 5400 };
const facts = (extra) => Object.assign({}, film, extra);
check('film: logo var', wantsLogo('', film));
check('süresi bilinmeyen video: logo var', wantsLogo('', { width: 0, height: 0, duration: NaN }));
check('canlı yayın: logo var', wantsLogo('', facts({ duration: Infinity })));
check('dikey video: logo yok', !wantsLogo('', facts({ width: 1080, height: 1920 })));
check('kısa video: logo yok', !wantsLogo('', facts({ duration: 25 })));
check('kamera görüntüsü: logo yok', !wantsLogo('', facts({ stream: true, duration: Infinity })));
check('altyazılı kısa video: logo var', wantsLogo('', facts({ duration: 25, subtitles: true })));
check('akış sitesinde altyazısız: logo yok', !wantsLogo('feed', film));
check('akış sitesinde yalnızca Türkçe: logo yok', !wantsLogo('feed', facts({ subtitles: true })));
check('akış sitesinde İngilizce altyazılı: logo var', wantsLogo('feed', facts({ english: true, subtitles: true })));
check('kapatılan akış sitesinde logo geri gelir', wantsLogo('feed', facts({ siteOff: true })));
check('kısa video sitesinde altyazılı da olsa logo yok', !wantsLogo('clip', facts({ english: true, subtitles: true })));

const TRACK = '<track kind="subtitles" srclang="en" label="English" src="/s.vtt" default>';
const page = (track) => '<!doctype html><meta charset="utf-8"><body style="margin:0;background:#111">' +
  '<video id="v" muted playsinline preload="auto" style="width:100vw;height:100vh" src="/flower.webm">' + (track ? TRACK : '') + '</video>';
const VTT = 'WEBVTT\n\n1\n00:00:00.000 --> 00:00:04.800\nWhat are you doing here today?\n';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dualsub-logo-'));
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {
      executablePath: EDGE, headless: true, viewport: { width: 900, height: 560 },
      args: ['--disable-extensions-except=' + root, '--load-extension=' + root, '--no-first-run', '--mute-audio']
    });
    await context.route(/^https:\/\//, (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/s.vtt') return route.fulfill({ contentType: 'text/vtt; charset=utf-8', body: VTT });
      if (url.pathname === '/flower.webm') return route.fulfill({ contentType: 'video/webm', path: path.join(root, 'test/vendor/flower.webm') });
      if (route.request().resourceType() !== 'document') return route.abort();
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: page(url.pathname === '/altyazili') });
    });
    if (!context.serviceWorkers().length) await context.waitForEvent('serviceworker', { timeout: 15000 });

    await Promise.all([
      ['instagram: logo ve altyazı katmanı yok', 'https://www.instagram.com/altyazili', 0, 0],
      ['tiktok: logo ve altyazı katmanı yok', 'https://www.tiktok.com/altyazili', 0, 0],
      ['x, altyazısız: logo yok', 'https://x.com/sade', 0, null],
      ['x, İngilizce altyazılı: logo var', 'https://x.com/altyazili', 1, 1],
      ['başka site, kısa ve altyazısız: logo yok', 'https://film.example/sade', 0, null],
      ['başka site, altyazılı: logo var', 'https://film.example/altyazili', 1, 1]
    ].map(async ([label, url, logos, layers]) => {
      const tab = await context.newPage();
      await tab.goto(url);
      await tab.waitForFunction(() => document.getElementById('v').readyState >= 1);
      const count = async () => [await tab.locator('[data-dualsub-menu="floating"]').count(), await tab.locator('.dualsub-layer').count()];
      const fits = (now) => now[0] === logos && (layers === null || now[1] === layers);
      let now = [];
      if (logos) {
        for (const stop = Date.now() + 10000; Date.now() < stop && !fits(now); await sleep(200)) now = await count();
      } else {
        // Absence needs time: the scripts load late and look twice a second.
        await sleep(4000);
        now = await count();
      }
      check(label, fits(now), now);
    }));
  } finally {
    await context?.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
  process.exitCode = failures ? 1 : 0;
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
