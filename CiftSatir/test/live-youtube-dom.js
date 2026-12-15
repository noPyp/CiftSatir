/* YouTube DOM-caption integration test, without touching youtube.com.
 *
 * The real YouTube page cannot be driven from this environment: its caption
 * request returns an empty body to automated browsers (bot protection), so the
 * end-to-end path "open a real YouTube video with CC on" is not provable here.
 *
 * What *can* be proved is the part that used to be broken: when a page at the
 * YouTube origin paints captions into `.ytp-caption-window-container` and keeps
 * `video.textTracks` empty, the extension must read that DOM layer, and must
 * recover when the player swaps to another video on the same <video> element.
 * The document is served by request interception, so the extension sees a real
 * https://www.youtube.com page; no other YouTube request is made.
 *
 *   node test/live-youtube-dom.js
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require(path.resolve('C:\\Users\\fatih\\ceviri-projesi\\node_modules\\playwright-core'));

const root = path.resolve(__dirname, '..');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

let checks = 0;
let failures = 0;

function check(label, okValue, detail) {
  checks += 1;
  if (!okValue) {
    failures += 1;
    console.log('FAIL  ' + label + (detail !== undefined ? '  (' + detail + ')' : ''));
    return;
  }
  console.log('ok    ' + label);
}

const PAGE = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>YouTube</title>
    <style>
      body { margin: 0; background: #0f0f0f; }
      #movie_player { position: relative; width: 640px; height: 360px; }
      video { width: 640px; height: 360px; background: #000; }
      .ytp-caption-window-container { position: absolute; left: 0; right: 0; bottom: 40px; text-align: center; color: #fff; }
    </style>
  </head>
  <body>
    <div id="movie_player">
      <video id="v" playsinline preload="auto"></video>
      <div class="ytp-caption-window-container">
        <span class="caption-window">
          <span class="ytp-caption-segment">Hello from the YouTube caption window</span>
        </span>
      </div>
    </div>
  </body>
</html>`;

async function state(page) {
  return page.evaluate(() => {
    const layer = document.querySelector('.dualsub-layer');
    const en = document.querySelector('.dualsub-layer .dualsub-line.en');
    const style = layer ? getComputedStyle(layer) : null;
    return {
      layers: document.querySelectorAll('.dualsub-layer').length,
      layerVisible: Boolean(layer && style.display !== 'none' && layer.getBoundingClientRect().height > 0),
      enText: en ? en.textContent.trim() : '',
      words: document.querySelectorAll('.dualsub-layer .dualsub-word').length,
      nativeHidden: document.documentElement.classList.contains('dualsub-youtube-dom'),
      videos: document.querySelectorAll('video').length
    };
  });
}

async function waitForText(page, pattern, timeoutMs) {
  const deadline = Date.now() + (timeoutMs || 8000);
  let info = await state(page);
  while (Date.now() < deadline) {
    info = await state(page);
    if (pattern.test(info.enText)) {
      return info;
    }
    await page.waitForTimeout(200);
  }
  return info;
}

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dualsub-yt-'));
  let context;

  try {
    context = await chromium.launchPersistentContext(profile, {
      executablePath: EDGE,
      headless: true,
      args: [
        '--disable-extensions-except=' + root,
        '--load-extension=' + root,
        '--no-first-run',
        '--no-default-browser-check',
        '--autoplay-policy=no-user-gesture-required',
        '--mute-audio'
      ]
    });

    await context.route('https://www.youtube.com/**', (route) => {
      const url = route.request().url();
      if (url.includes('/api/timedtext?v=timing')) {
        const params = new URL(url).searchParams;
        if (params.get('lang') === 'tr') {
          return route.fulfill({ contentType: 'text/vtt', body:
            'WEBVTT\n\n00:00:00.250 --> 00:00:01.000\nMerhaba dünya.\n\n' +
            '00:00:02.100 --> 00:00:03.000\nTekrar hoş geldin.\n' });
        }
        if (params.get('fmt') === 'json3') {
          return route.fulfill({ contentType: 'application/json', body: JSON.stringify({
            events: [{ tStartMs: 200, dDurationMs: 4500, segs: [
              { utf8: 'Hello' }, { utf8: ' world', tOffsetMs: 350 },
              { utf8: 'Welcome', tOffsetMs: 1800 }, { utf8: ' back', tOffsetMs: 2150 }
            ] }]
          }) });
        }
        return route.fulfill({ contentType: 'text/vtt', body:
          'WEBVTT\n\n00:00:00.000 --> 00:00:04.500\nThis is a late rolling caption.\n' });
      }
      // The second-language harvester asks the player's own timedtext endpoint
      // for the English file. Serve a real VTT so the whole path (capture ->
      // bridge -> store -> overlay) runs, not just the fetch.
      if (url.indexOf('/api/timedtext') !== -1) {
        route.fulfill({
          status: 200,
          contentType: 'text/vtt; charset=utf-8',
          body: 'WEBVTT\n\n00:00:00.000 --> 00:10:00.000\nWhere were you last night?\n'
        });
        return;
      }
      route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: PAGE
      });
    });

    const page = await context.newPage();
    await page.setViewportSize({ width: 900, height: 700 });
    // A hover card is not a watch session, even with native captions on.
    // Moving over the text must stay within the card's hit area.
    await page.goto('https://www.youtube.com/');
    await page.evaluate((base64) => {
      const card = document.createElement('ytd-video-preview');
      card.style.cssText = 'display:block; width:400px; height:225px; position:relative';
      const player = document.querySelector('#movie_player');
      player.id = 'inline-preview-player';
      player.className = 'html5-video-player';
      const video = player.querySelector('video');
      video.style.cssText = 'width:400px; height:225px';
      video.muted = true;
      document.body.append(card);
      card.append(player);
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      video.src = URL.createObjectURL(new Blob([bytes], { type: 'video/webm' }));
      video.loop = true;
      card.addEventListener('mouseenter', () => video.play());
      card.addEventListener('mouseleave', () => {
        card.dataset.left = 'yes';
        video.pause();
      });
    }, fs.readFileSync(path.join(__dirname, 'vendor/flower.webm'), 'base64'));
    await page.mouse.move(30, 35);
    await page.waitForFunction(() => document.querySelector('#v').currentTime > 0, null, { timeout: 5000 });
    await page.waitForTimeout(700);
    const cardState = await state(page);
    check('hover card has no extension overlay or clickable words',
      cardState.layers === 0 && cardState.words === 0 && !cardState.nativeHidden, JSON.stringify(cardState));
    await page.mouse.move(197, 181, { steps: 12 });
    check('the mouse remains on the preview across the caption area', await page.evaluate(() => {
      const card = document.querySelector('ytd-video-preview');
      return !card.dataset.left && !card.querySelector('video').paused &&
        card.contains(document.elementFromPoint(197, 181)) &&
        getComputedStyle(card.querySelector('.ytp-caption-window-container')).opacity === '1';
    }));

    // A click can promote the very same muted, small video to the watch player.
    await page.evaluate(() => {
      const main = document.querySelector('#inline-preview-player');
      document.body.append(main);
      main.id = 'movie_player';
      main.querySelector('video').play();
      main.querySelector('.ytp-caption-segment').textContent = 'Welcome to the main video.';
      history.pushState({}, '', '/watch?v=clicked');
    });
    const clicked = await waitForText(page, /main video/, 2500);
    check('the same muted video gets subtitles when opened', clicked.layers === 1 && clicked.words > 0);
    await page.evaluate(() => {
      const card = document.querySelector('ytd-video-preview');
      card.style.position = 'absolute';
      card.style.left = '450px';
      card.style.top = '10px';
      card.innerHTML = '<div class="html5-video-player" id="inline-preview-player"><video muted></video>' +
        '<div class="ytp-caption-window-container">Suggested preview</div></div>';
    });
    await page.waitForTimeout(500);
    check('a suggested preview leaves the watch player and its own native captions alone',
      await page.evaluate(() => document.querySelectorAll('.dualsub-layer').length === 1 &&
        document.querySelector('.dualsub-layer .en').textContent.includes('main video') &&
        getComputedStyle(document.querySelector('#inline-preview-player .ytp-caption-window-container')).opacity === '1' &&
        getComputedStyle(document.querySelector('#movie_player .ytp-caption-window-container')).opacity === '0'));
    await page.locator('.dualsub-word').first().click({ timeout: 2500 });
    check('clicking a word still pauses the watch video and opens the panel',
      await page.locator('.dualsub-panel:not(.is-hidden)').count() === 1 &&
      await page.locator('#v').evaluate((video) => video.paused));

    await page.goto('https://www.youtube.com/watch?v=first', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.dualsub-layer', { state: 'attached', timeout: 15000 });

    let info = await waitForText(page, /Hello from the YouTube caption window/, 10000);
    check('youtube origin is served as a controlled page', true);
    check('DOM captions are read when textTracks is empty',
      /Hello from the YouTube caption window/.test(info.enText), JSON.stringify(info.enText));
    check('the captured line is clickable', info.words >= 4, String(info.words));
    check('exactly one overlay is created', info.layers === 1, String(info.layers));
    check('the player appears under the extension layer', info.videos === 1, String(info.videos));

    // The player's own caption box is hidden only after our line was captured.
    check('native caption box is hidden once capture works', info.nativeHidden, String(info.nativeHidden));

    await page.evaluate(() => {
      const video = document.querySelector('video');
      video.dispatchEvent(new Event('seeking'));
      video.dispatchEvent(new Event('seeked'));
    });
    await page.waitForTimeout(400);
    check('a seek cannot re-anchor a stale DOM line', !(await state(page)).layerVisible);

    // Next video on the same element: YouTube swaps the media and repaints the
    // caption. The old line must not survive.
    await page.evaluate(() => {
      const video = document.querySelector('video');
      const blob = new Blob([], { type: 'video/mp4' });
      video.src = URL.createObjectURL(blob);
      video.load();
      const segment = document.querySelector('.ytp-caption-segment');
      segment.textContent = 'This is the second video caption';
    });

    await page.waitForTimeout(1400);
    info = await waitForText(page, /This is the second video caption/, 10000);
    check('same <video>, next video: the new caption is shown',
      /This is the second video caption/.test(info.enText), JSON.stringify(info.enText));
    check('same <video>, next video: the previous line is gone',
      !/Hello from the YouTube caption window/.test(info.enText), JSON.stringify(info.enText));
    check('same <video>, next video: still one overlay', info.layers === 1, String(info.layers));

    // Captions turned off: the extension must clear its line, not keep the last
    // sentence on screen forever.
    await page.evaluate(() => {
      const container = document.querySelector('.ytp-caption-window-container');
      container.innerHTML = '';
    });
    await page.waitForTimeout(1200);
    info = await state(page);
    check('captions turned off: the last line is cleared',
      !info.layerVisible, JSON.stringify({ visible: info.layerVisible, text: info.enText }));

    // Captions back on: capture must resume on the same page.
    await page.evaluate(() => {
      const container = document.querySelector('.ytp-caption-window-container');
      container.innerHTML = '<span class="caption-window"><span class="ytp-caption-segment">Captions are back again</span></span>';
    });
    info = await waitForText(page, /Captions are back again/, 10000);
    check('captions turned back on: capture resumes',
      /Captions are back again/.test(info.enText) && info.layerVisible,
      JSON.stringify({ text: info.enText, visible: info.layerVisible }));

    // Same element, same blob URL, and the previous caption node still present.
    await page.evaluate(() => history.pushState({}, '', '/watch?v=second'));
    await page.waitForTimeout(750);
    info = await state(page);
    check('a URL-only video change clears the old DOM line', !info.enText && !info.nativeHidden, info.enText);
    await page.evaluate(() => {
      document.querySelector('.ytp-caption-segment').textContent = 'We are now on another video.';
    });
    info = await waitForText(page, /another video/, 2500);
    check('the reused DOM box accepts a fresh line', /another video/.test(info.enText), info.enText);

    await page.evaluate(() => {
      document.querySelector('video').classList.add('pending-visibility-check');
      history.pushState({}, '', '/shorts/clip?feature=share');
      window.dispatchEvent(new Event('yt-navigate-finish'));
    });
    await page.waitForTimeout(800);
    const shortsUi = () => page.evaluate(() => document.querySelectorAll(
      '.dualsub-layer, .dualsub-panel, .dualsub-dropzone, html.dualsub-youtube-dom, html.dualsub-own-captions'
    ).length);
    check('entering Shorts removes all UI and restores native captions', await shortsUi() === 0);
    await page.goto('https://www.youtube.com/shorts/direct');
    await page.waitForTimeout(800);
    check('a direct Shorts load does not start any overlay', await shortsUi() === 0);
    await page.evaluate(() => {
      history.pushState({}, '', '/watch?v=back');
      document.querySelector('.ytp-caption-segment').textContent = 'We are back on a normal video.';
    });
    info = await waitForText(page, /normal video/, 2500);
    check('normal playback resumes after Shorts', info.layers === 1 && /normal video/.test(info.enText));

    await page.evaluate(() => {
      const preview = document.createElement('ytd-reel-video-renderer');
      preview.append(document.createElement('video'));
      document.body.prepend(preview);
      document.querySelector('.ytp-caption-segment').textContent = '';
      const track = document.querySelector('#v').addTextTrack('subtitles', 'English', 'en');
      track.mode = 'showing';
      track.addCue(new VTTCue(0, 60, 'This is the first native track.'));
    });
    info = await waitForText(page, /first native track/, 3000);
    check('the watch player ignores an inline Shorts preview', info.layers === 1 && /first native track/.test(info.enText));
    await page.evaluate(() => history.replaceState({}, '', '/watch?v=other'));
    await page.waitForTimeout(600);
    info = await state(page);
    check('a reused TextTrack cannot carry old cues to a different video', !info.enText, info.enText);
    await page.evaluate(() => {
      const track = document.querySelector('#v').textTracks[0];
      track.removeCue(track.cues[0]);
      track.addCue(new VTTCue(0, 60, 'Here is the new native track.'));
      track.dispatchEvent(new Event('cuechange'));
    });
    info = await waitForText(page, /new native track/, 3000);
    check('the same TextTrack can receive new video cues', /new native track/.test(info.enText), info.enText);
    await page.evaluate(() => history.pushState({}, '', '/shorts/again'));
    await page.waitForTimeout(400);
    check('Shorts restores the native track mode', await shortsUi() === 0 &&
      await page.evaluate(() => document.querySelector('#v').textTracks[0].mode === 'showing'));

    /* ---------- second language on a one-language player ---------- */

    // Reported bug: with Turkish captions selected, YouTube exposes only the
    // Turkish track, so the English line was empty. The player's caption list
    // contains English; the MAIN-world harvester fetches it. Here the visible
    // (DOM) caption is Turkish and the fetched track is English, so a working
    // pipeline must show both lines at once.
    const harvestPage = await context.newPage();
    await harvestPage.setViewportSize({ width: 900, height: 700 });
    await harvestPage.goto('https://www.youtube.com/watch?v=harvest', { waitUntil: 'domcontentloaded' });

    await harvestPage.evaluate(() => {
      window.ytInitialPlayerResponse = {
        captions: {
          playerCaptionsTracklistRenderer: {
            captionTracks: [
              {
                languageCode: 'en',
                kind: 'asr',
                baseUrl: 'https://www.youtube.com/api/timedtext?v=harvest&lang=en&fmt=srv3',
                name: { simpleText: 'English (auto-generated)' }
              },
              {
                languageCode: 'tr',
                baseUrl: 'https://www.youtube.com/api/timedtext?v=harvest&lang=tr&fmt=srv3',
                name: { simpleText: 'Türkçe' }
              }
            ]
          }
        }
      };
      const segment = document.querySelector('.ytp-caption-segment');
      if (segment) {
        segment.textContent = 'Dün gece neredeydin?';
      }
    });

    const deadline = Date.now() + 12000;
    let both = await state(harvestPage);
    while (Date.now() < deadline) {
      const pair = await harvestPage.evaluate(() => {
        const en = document.querySelector('.dualsub-layer .dualsub-line.en');
        const tr = document.querySelector('.dualsub-layer .dualsub-line.tr');
        return {
          en: en ? en.textContent.trim() : '',
          tr: tr ? tr.textContent.trim() : ''
        };
      });
      both = Object.assign({}, both, pair);
      if (/Where were you last night\?/.test(pair.en) && /Dün gece/.test(pair.tr)) {
        break;
      }
      await harvestPage.waitForTimeout(250);
    }

    check('tek dilli oynatıcıda İngilizce parça indirildi ve gösterildi',
      /Where were you last night\?/.test(both.en), JSON.stringify(both.en));
    check('seçili Türkçe altyazı Türkçe satırda kaldı',
      /Dün gece neredeydin\?/.test(both.tr), JSON.stringify(both.tr));
    check('iki satır aynı anda görünüyor (EN üstte, TR altta)',
      /Where were you/.test(both.en) && /Dün gece/.test(both.tr),
      JSON.stringify(both));

    // The initial player response and a replay both still contain the first
    // video's timedtext. Neither is allowed to fill an uncaptioned video.
    await harvestPage.evaluate(() => {
      document.querySelector('.ytp-caption-segment').textContent = '';
      history.pushState({}, '', '/watch?v=uncaptioned');
      window.dispatchEvent(new Event('yt-navigate-finish'));
      window.postMessage({ source: 'dualsub-capture-replay' }, '*');
      fetch('/api/timedtext?v=harvest&lang=en');
    });
    await harvestPage.waitForTimeout(750);
    info = await state(harvestPage);
    check('old network captions stay gone on a video without subtitles',
      !info.enText && !info.layerVisible, JSON.stringify(info));
    await harvestPage.evaluate(() => fetch('/api/timedtext?v=uncaptioned&lang=en').then(() => true));
    info = await waitForText(harvestPage, /Where were you/, 2500);
    check('a matching timedtext response is accepted', /Where were you/.test(info.enText));

    await harvestPage.close();

    // Real video clock with a controlled bilingual caption track. A slower
    // rolling response must not change the more precise word boundaries.
    await page.goto('https://www.youtube.com/watch?v=timing');
    await page.evaluate(async (base64) => {
      document.querySelector('.ytp-caption-segment').textContent = '';
      const video = document.querySelector('video');
      video.muted = true;
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const ready = new Promise((resolve) => video.addEventListener('loadeddata', resolve, { once: true }));
      video.src = URL.createObjectURL(new Blob([bytes], { type: 'video/webm' }));
      await ready;
      for (const query of ['lang=tr', 'lang=en&kind=asr&fmt=json3', 'lang=en&kind=asr&fmt=vtt']) {
        await fetch('/api/timedtext?v=timing&' + query).then((r) => r.text());
      }
    }, fs.readFileSync(path.join(__dirname, 'vendor/flower.webm'), 'base64'));
    await page.waitForTimeout(350);
    const seek = (seconds) => page.evaluate(async (seconds) => {
      const video = document.querySelector('video');
      video.pause();
      const done = new Promise((resolve) => video.addEventListener('seeked', resolve, { once: true }));
      video.currentTime = seconds;
      await done;
    }, seconds);
    const lines = () => page.evaluate(() => {
      const layer = document.querySelector('.dualsub-layer:not(.is-hidden)');
      return layer ? [...layer.querySelectorAll('.dualsub-line')].map((el) => el.textContent.trim()).join('|') : '';
    });
    await seek(0.45);
    const firstPair = await lines();
    check('both lines follow word timing despite a later rolling track',
      firstPair === 'Hello world|Merhaba dünya.', firstPair);
    await seek(1.4);
    check('both lines disappear during the speech pause', await lines() === '');
    const nativeOpacity = await page.evaluate(() => {
      document.querySelector('.ytp-caption-segment').textContent = 'This is a stale rolling line.';
      return getComputedStyle(document.querySelector('.ytp-caption-window-container')).opacity;
    });
    check('the native rolling caption stays hidden in a timed gap', nativeOpacity === '0', nativeOpacity);
    await seek(2.3);
    const secondPair = await lines();
    check('a forward seek restores the second pair', secondPair === 'Welcome back|Tekrar hoş geldin.', secondPair);
    await seek(0.4);
    check('a backward seek restores the first pair', await lines() === firstPair && Boolean(firstPair));
    await page.evaluate(() => {
      const video = document.querySelector('video');
      video.playbackRate = 2;
      return video.play();
    });
    await page.waitForFunction(() => document.querySelector('video').currentTime >= 1.15, null, { timeout: 4000 });
    check('the gap stays clear during double speed playback', await lines() === '');
    await page.waitForFunction(() => document.querySelector('video').currentTime >= 2.15, null, { timeout: 4000 });
    await page.evaluate(() => document.querySelector('video').pause());
    await page.waitForTimeout(400);
    check('paused double speed video keeps both current lines', await lines() === secondPair && Boolean(secondPair));
    await page.close();
  } finally {
    if (context) {
      await context.close().catch(() => {});
    }
  }

  console.log('');
  console.log(checks + ' kontrol, ' + failures + ' başarısız.');
  if (failures) {
    process.exit(1);
  }
  console.log('YouTube DOM altyazı entegrasyonu geçti.');
})();
