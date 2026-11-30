// Regression tests for the v1.6.0 roadmap fixes & features:
//   - site-bridge origin isolation (blocks untrusted websites & sandboxed frames)
//   - library lemma deduplication & concurrent write lock
//   - TTML/DFXP & ASS/SSA subtitle parsers
//   - windows-1254 Turkish SRT encoding fallback
//   - dom-caption foreign language rejection
//   - network-capture YouTube SPA priority & Blob size/type guard
//   - util.fetchWithTimeout AbortController cancellation
//   - cache.clear & separate cues store
//
//   node test/roadmap-check.js

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
let checks = 0;
let failures = 0;

function check(label, actual, expected) {
  checks += 1;
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {
    failures += 1;
    console.log('FAIL  ' + label);
    console.log('      expected: ' + JSON.stringify(expected));
    console.log('      actual:   ' + JSON.stringify(actual));
    return;
  }
  console.log('ok    ' + label);
}

function checkTrue(label, okValue, detail) {
  checks += 1;
  if (!okValue) {
    failures += 1;
    console.log('FAIL  ' + label + (detail ? ' (' + detail + ')' : ''));
    return;
  }
  console.log('ok    ' + label);
}

function loadFiles(files, extraGlobals) {
  const sandbox = Object.assign({
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URL,
    TextDecoder,
    AbortController
  }, extraGlobals || {});
  sandbox.self = sandbox;
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  for (const file of files) {
    const code = fs.readFileSync(path.join(root, file), 'utf8');
    vm.runInContext(code, context, { filename: file });
  }
  return sandbox;
}

function makeChromeStorage(initial) {
  const storage = Object.assign({}, initial || {});
  const listeners = [];
  return {
    storage,
    chrome: {
      storage: {
        local: {
          get(key) {
            if (typeof key === 'string') {
              return Promise.resolve(Object.prototype.hasOwnProperty.call(storage, key) ? { [key]: storage[key] } : {});
            }
            return Promise.resolve(Object.assign({}, storage));
          },
          set(values) {
            const changes = {};
            for (const [k, v] of Object.entries(values || {})) {
              changes[k] = { oldValue: storage[k], newValue: v };
              storage[k] = v;
            }
            listeners.forEach((fn) => fn(changes, 'local'));
            return Promise.resolve();
          },
          remove(key) {
            delete storage[key];
            return Promise.resolve();
          }
        },
        onChanged: {
          addListener(fn) { listeners.push(fn); },
          removeListener(fn) {
            const idx = listeners.indexOf(fn);
            if (idx >= 0) listeners.splice(idx, 1);
          }
        }
      }
    }
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  /* ---- 1. site-bridge origin isolation ---- */
  {
    const { chrome, storage } = makeChromeStorage({
      'dualsub:library:v1': [{ word: 'secret', meanings: ['gizli'], savedAt: 1 }]
    });
    const posted = [];
    const listeners = [];
    const sb = loadFiles(
      ['shared/constants.js', 'shared/stemmer.js', 'shared/cache.js', 'shared/library.js', 'content/site-bridge.js'],
      {
        chrome,
        location: { origin: 'https://evil.example', protocol: 'https:' },
        addEventListener(type, fn) { if (type === 'message') listeners.push(fn); },
        postMessage(msg, target) { posted.push({ msg, target }); }
      }
    );

    check('evil site gets no hello greeting', posted.length, 0);
    check('evil site bridge is not allowed', sb.DualSub.siteBridge.isAllowed(), false);

    listeners.forEach((fn) => fn({ source: sb, origin: 'https://evil.example', data: { source: 'ck-site', type: 'ready' } }));
    listeners.forEach((fn) => fn({ source: sb, origin: 'https://evil.example', data: { source: 'ck-site', type: 'unstar', word: 'secret' } }));
    await sleep(30);

    check('evil site cannot read library via ready', posted.length, 0);
    check('evil site cannot delete library via unstar', storage['dualsub:library:v1'].length, 1);

    // Sandboxed https iframe with opaque origin "null" must also be blocked.
    const sb2 = loadFiles(
      ['shared/constants.js', 'shared/stemmer.js', 'shared/cache.js', 'shared/library.js', 'content/site-bridge.js'],
      {
        chrome,
        location: { origin: 'null', protocol: 'https:' },
        addEventListener() {},
        postMessage() {}
      }
    );
    check('sandboxed https iframe with null origin is blocked', sb2.DualSub.siteBridge.isAllowed(), false);

    // Custom configured siteUrl origin is allowed asynchronously.
    const customMock = makeChromeStorage({
      settings: { siteUrl: 'https://my-english.example/app/' }
    });
    const customPosted = [];
    const sb3 = loadFiles(
      ['shared/constants.js', 'shared/stemmer.js', 'shared/cache.js', 'shared/library.js', 'content/site-bridge.js'],
      {
        chrome: customMock.chrome,
        location: { origin: 'https://my-english.example', protocol: 'https:' },
        addEventListener() {},
        postMessage(msg) { customPosted.push(msg); }
      }
    );
    await sleep(30);
    check('configured custom siteUrl origin activates bridge', sb3.DualSub.siteBridge.isAllowed(), true);
    checkTrue('configured custom siteUrl receives hello', customPosted.some((m) => m.type === 'hello'));
  }

  /* ---- 2. library lemma deduplication & concurrent write lock ---- */
  {
    const { chrome } = makeChromeStorage();
    const sb = loadFiles(
      ['shared/constants.js', 'shared/stemmer.js', 'shared/cache.js', 'shared/library.js'],
      { chrome }
    );
    const lib = sb.DualSub.library;

    check('lemmaOf("running") -> "run"', lib.lemmaOf('running'), 'run');
    check('lemmaOf("studies") -> "study"', lib.lemmaOf('studies'), 'study');

    await lib.save({ word: 'running', meanings: ['koşmak'] });
    check('isStarred("run") matches saved "running" via lemma', await lib.isStarred('run'), true);
    await lib.save({ word: 'run', meanings: ['koşmak', 'çalıştırmak'] });
    check('saving base form merges with inflected form (no duplicate)', await lib.count(), 1);

    await lib.save({ word: 'movies', meanings: ['filmler'] });
    check('isStarred("movie") matches saved "movies" via stem candidates', await lib.isStarred('movie'), true);
    await lib.save({ word: 'movie', meanings: ['film'] });
    check('saving "movie" merges with "movies" (no duplicate)', await lib.count(), 2);

    // Concurrent saves must not overwrite each other.
    await Promise.all([
      lib.save({ word: 'alpha', meanings: ['bir'] }),
      lib.save({ word: 'beta', meanings: ['iki'] }),
      lib.save({ word: 'gamma', meanings: ['üç'] })
    ]);
    check('concurrent saves preserve all entries', await lib.count(), 5);
  }

  /* ---- 3. TTML/DFXP & ASS/SSA parsers ---- */
  {
    const sb = loadFiles(['shared/constants.js', 'shared/sentence-builder.js', 'shared/parsers.js']);
    const P = sb.DualSub.parsers;

    const ttml = [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<tt xmlns="http://www.w3.org/ns/ttml" ttp:tickRate="10000000">',
      '  <body><div>',
      '    <p begin="00:00:01.500" end="00:00:04.000">Hello<br/>world!</p>',
      '    <p begin="50000000t" end="85000000t">Netflix tick format.</p>',
      '    <p begin="10s" dur="2500ms">Offset with dur.</p>',
      '  </div></body>',
      '</tt>'
    ].join('\n');

    check('detectFormat identifies TTML', P.detectFormat(ttml, 'https://cdn.example/sub?id=9'), 'ttml');
    const ttmlCues = P.parse(ttml);
    check('TTML cue count', ttmlCues.length, 3);
    check('TTML line 1 text (<br/> joined)', ttmlCues[0].text, 'Hello world!');
    check('TTML line 2 tick start', ttmlCues[1].start, 5);
    check('TTML line 2 tick end', ttmlCues[1].end, 8.5);
    check('TTML line 3 dur end', ttmlCues[2].end, 12.5);

    const ass = [
      '[Script Info]',
      'Title: Sample Anime',
      '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
      'Dialogue: 0,0:00:01.20,0:00:03.70,Default,,0,0,0,,{\\i1}Wait, really?\\NNo way!{\\i0}',
      'Dialogue: 0,0:00:04.00,0:00:06.50,Default,,0,0,0,,Second line, with comma.'
    ].join('\n');

    check('detectFormat identifies ASS', P.detectFormat(ass, ''), 'ass');
    const assCues = P.parse(ass);
    check('ASS cue count', assCues.length, 2);
    check('ASS strips overrides & joins \\N', assCues[0].text, 'Wait, really? No way!');
    check('ASS preserves commas in text', assCues[1].text, 'Second line, with comma.');
    check('ASS centisecond start', assCues[0].start, 1.2);
  }

  /* ---- 4. windows-1254 Turkish SRT decoding ---- */
  {
    const sb = loadFiles(['shared/constants.js', 'adaptors/manual-file.js']);
    const mf = sb.DualSub.adaptors.manualFile;

    // "Güneş ışığı çok güzel" encoded in Windows-1254:
    // G(47) ü(FC) n(6E) e(65) ş(FE) ' '(20) ı(FD) ş(FE) ı(FD) ğ(F0) ı(FD)
    const win1254Bytes = new Uint8Array([0x47, 0xFC, 0x6E, 0x65, 0xFE, 0x20, 0xFD, 0xFE, 0xFD, 0xF0, 0xFD]);
    const decoded = mf.decodeSubtitleBuffer(win1254Bytes.buffer);
    check('windows-1254 Turkish subtitle decodes cleanly', decoded, 'Güneş ışığı');
    check('isSubtitleFile accepts .ass files', mf.isSubtitleFile({ name: 'episode1.ass', type: '' }), true);
  }

  /* ---- 5. dom-caption drops foreign lines ---- */
  {
    let emitted = [];
    let currentText = '¿Dónde estás amigo? Necesito ayuda.';
    const fakeContainer = { get textContent() { return currentText; } };
    const fakeVideo = {
      currentTime: 2,
      parentElement: { querySelector: () => fakeContainer, parentElement: null }
    };
    const sb = loadFiles(
      ['shared/constants.js', 'shared/lang-detect.js', 'adaptors/registry.js', 'adaptors/dom-caption.js'],
      { document: { querySelectorAll: () => [fakeVideo], querySelector: () => fakeContainer } }
    );
    const adaptor = sb.DualSub.adaptorRegistry.list().find((a) => a.id === 'dom-caption');
    const handle = adaptor.attach(fakeVideo, {
      cueSource: () => '',
      emit: (ev, payload) => emitted.push(payload)
    });
    handle.detach();
    check('dom-caption drops foreign (Spanish) caption instead of filing into TR', emitted.length, 0);
  }

  /* ---- 6. network-capture: YouTube SPA live player priority & Blob guard ---- */
  {
    let fetchedUrls = [];
    let largeBlobRead = false;
    let vttBlobPublished = false;

    const fakeDoc = {
      hidden: false,
      querySelector: (sel) => (sel === 'video' ? { currentSrc: 'blob:yt' } : null),
      getElementById: (id) => {
        if (id !== 'movie_player') return null;
        return {
          getPlayerResponse: () => ({
            captions: {
              playerCaptionsTracklistRenderer: {
                captionTracks: [
                  { languageCode: 'en', baseUrl: 'https://www.youtube.com/api/timedtext?v=NEW_SPA_VIDEO&lang=en' }
                ]
              }
            }
          })
        };
      }
    };

    const intervalFns = [];
    const fakeURL = function (u, base) { return new URL(u, base); };
    fakeURL.createObjectURL = () => 'blob:https://www.youtube.com/fake-1';

    loadFiles(['adaptors/network-capture.js'], {
      document: fakeDoc,
      location: { hostname: 'www.youtube.com', href: 'https://www.youtube.com/watch?v=NEW_SPA_VIDEO' },
      URL: fakeURL,
      ytInitialPlayerResponse: {
        captions: {
          playerCaptionsTracklistRenderer: {
            captionTracks: [
              { languageCode: 'en', baseUrl: 'https://www.youtube.com/api/timedtext?v=STALE_OLD_VIDEO&lang=en' }
            ]
          }
        }
      },
      fetch: (url) => {
        fetchedUrls.push(String(url));
        return Promise.resolve({
          ok: true,
          headers: { get: () => 'text/vtt' },
          text: () => Promise.resolve('WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nFresh SPA video line\n'),
          clone() { return this; }
        });
      },
      setInterval: (fn) => { intervalFns.push(fn); return 1; },
      addEventListener() {},
      postMessage(msg) {
        if (msg && msg.source === 'dualsub-capture' && /Fresh blob/.test(msg.body || '')) {
          vttBlobPublished = true;
        }
      }
    });

    // Trigger the YouTube harvest interval tick immediately.
    intervalFns.forEach((fn) => fn());
    await sleep(30);

    checkTrue('YouTube SPA prefers movie_player.getPlayerResponse() over stale ytInitialPlayerResponse',
      fetchedUrls.some((u) => u.includes('NEW_SPA_VIDEO')) && !fetchedUrls.some((u) => u.includes('STALE_OLD_VIDEO')),
      JSON.stringify(fetchedUrls));

    // Blob guard: huge image blob must NOT call .text(); small VTT blob MUST publish.
    fakeURL.createObjectURL({
      size: 10 * 1024 * 1024,
      type: 'image/png',
      text: () => { largeBlobRead = true; return Promise.resolve(''); }
    });
    fakeURL.createObjectURL({
      size: 64,
      type: 'text/vtt',
      text: () => Promise.resolve('WEBVTT\n\n00:00:00.500 --> 00:00:02.000\nFresh blob line\n')
    });
    await sleep(20);
    check('large image Blob is skipped unread by createObjectURL', largeBlobRead, false);
    check('small VTT Blob is still captured by createObjectURL', vttBlobPublished, true);
  }

  /* ---- 7. util.fetchWithTimeout aborts & cache.cues store ---- */
  {
    let aborted = false;
    const sb = loadFiles(['shared/constants.js', 'shared/cache.js', 'shared/providers/util.js'], {
      fetch: (url, opts) => new Promise((resolve, reject) => {
        if (opts && opts.signal) {
          opts.signal.addEventListener('abort', () => {
            aborted = true;
            reject(new Error('Aborted'));
          });
        }
      })
    });

    check('cache exposes separate cues store', sb.DualSub.cache.STORES.cues, 'cues');
    check('cache exposes fast clear()', typeof sb.DualSub.cache.clear, 'function');
    check('INDEXED_DB_VERSION bumped to 2', sb.DualSub.constants.INDEXED_DB_VERSION, 2);

    let timedOut = false;
    try {
      await sb.DualSub.providers.util.fetchWithTimeout('https://slow.example', {}, 40, 'Test');
    } catch (error) {
      timedOut = /zaman aşımı/i.test(error.message);
    }
    check('fetchWithTimeout rejects on timeout', timedOut, true);
    check('fetchWithTimeout aborts underlying AbortController', aborted, true);
  }

  /* ---- 8. overlay appearance CSS custom properties ---- */
  {
    const styles = new Map();
    const fakeOverlay = {
      classList: { contains: () => false, add() {}, remove() {} },
      style: { setProperty: (k, v) => styles.set(k, v) },
      __dualsubEnglishLine: { textContent: '', appendChild() {}, classList: { add() {}, remove() {} } },
      __dualsubTurkishLine: { textContent: '', classList: { add() {}, remove() {}, toggle() {} } },
      __dualsubSignature: '',
      __dualsubTurkishText: '',
      __dualsubWords: [],
      parentElement: null,
      getBoundingClientRect: () => ({ top: 100, left: 100, right: 300, bottom: 140, width: 200, height: 40 })
    };
    const fakeDocEl = { appendChild() {}, classList: { toggle() {} } };
    const sb = loadFiles(
      ['shared/constants.js', 'shared/stemmer.js', 'content/words.js', 'content/overlay.js'],
      {
        innerWidth: 1280,
        innerHeight: 720,
        document: {
          documentElement: fakeDocEl,
          fullscreenElement: null,
          createDocumentFragment: () => ({ appendChild() {} }),
          createTextNode: (t) => ({ textContent: t }),
          createElement: () => ({ className: '', textContent: '', dataset: {}, setAttribute() {}, classList: { toggle() {} } })
        }
      }
    );
    fakeOverlay.parentElement = fakeDocEl;
    const fakeVideo = {
      currentTime: 1,
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 1280, bottom: 720, width: 1280, height: 720 })
    };
    const fakeStore = {
      has: () => true,
      at: (kind) => ({ id: kind + ':1', start: 0, end: 5, text: kind === 'en' ? 'Hello world' : 'Merhaba dünya' })
    };
    sb.DualSub.overlay.updateOverlay(fakeOverlay, fakeVideo, fakeStore, {
      enabled: true,
      englishOn: true,
      turkishOn: true,
      enColor: '#ffee00',
      trColor: '#00ffaa',
      bgOpacity: 0,
      textShadow: 'strong'
    });
    check('overlay applies custom EN color', styles.get('--dualsub-en-color'), '#ffee00');
    check('overlay applies custom TR color', styles.get('--dualsub-tr-color'), '#00ffaa');
    check('overlay sets background opacity to 0 (bar removed)', styles.get('--dualsub-bg-opacity'), '0');
    checkTrue('overlay applies strong text shadow', /rgba\(0, 0, 0, 0\.95\)/.test(styles.get('--dualsub-text-shadow') || ''));
  }

  /* ---- 9. YouTube fast-speech overlap, rolling VTT/DOM & concurrent translation ---- */
  {
    const sb = loadFiles([
      'shared/constants.js',
      'shared/stemmer.js',
      'shared/lang-detect.js',
      'shared/sentence-builder.js',
      'shared/parsers.js',
      'shared/cue-model.js',
      'shared/cue-translate.js',
      'adaptors/registry.js',
      'adaptors/youtube.js'
    ], {
      location: { hostname: 'www.youtube.com' },
      document: {
        querySelector: () => null,
        documentElement: { classList: { add() {}, remove() {} } }
      }
    });

    const B = sb.DualSub.sentenceBuilder;

    // Rolling 2-line overlap stripping when YouTube scrolls off the first words
    check('stripOverlap removes scrolled suffix of previously shown sentence',
      B.stripOverlap(
        'welcome back to the channel today we are going to build',
        'hey guys welcome back to the channel today'
      ),
      'we are going to build');

    check('stripOverlap drops lingering tail slice already shown',
      B.stripOverlap(
        'to the channel today',
        'hey guys welcome back to the channel today'
      ),
      '');

    // Internal sentence split during fast speech
    const split = B.splitCompleted("That makes sense. Now look at this");
    check('splitCompleted extracts finished sentence', split.done, ['That makes sense.']);
    check('splitCompleted keeps start of next sentence', split.rest, 'Now look at this');

    // Rolling 2-line YouTube WebVTT cleanup (no 10ms flash, no merged lines)
    const rollingVtt = [
      'WEBVTT',
      '',
      '00:00:01.000 --> 00:00:03.500',
      'welcome to the video',
      '',
      '00:00:03.500 --> 00:00:03.510',
      'welcome to the video',
      '',
      '00:00:03.510 --> 00:00:06.000',
      'welcome to the video',
      'today we build an app',
      ''
    ].join('\n');
    const vttCues = sb.DualSub.parsers.parseVTT(rollingVtt);
    check('rolling VTT drops 10ms flash and strips duplicate line',
      vttCues.map((c) => c.text),
      ['welcome to the video', 'today we build an app']);
    checkTrue('rolling VTT cues do not overlap', vttCues[0].end <= vttCues[1].start);

    // Overlapping json3 with tOffsetMs word timings produces crisp non-overlapping cues
    const fastJson3 = JSON.stringify({
      events: [
        {
          tStartMs: 1000,
          dDurationMs: 4500,
          segs: [
            { utf8: 'First', tOffsetMs: 0 },
            { utf8: ' sentence.', tOffsetMs: 300 },
            { utf8: ' Second', tOffsetMs: 900 },
            { utf8: ' sentence.', tOffsetMs: 1300 }
          ]
        },
        {
          tStartMs: 2600,
          dDurationMs: 4000,
          segs: [
            { utf8: 'Third', tOffsetMs: 0 },
            { utf8: ' one', tOffsetMs: 250 },
            { utf8: ' fast!', tOffsetMs: 500 }
          ]
        }
      ]
    });
    const jsonCues = sb.DualSub.parsers.parseJSON3(fastJson3);
    check('fast json3 splits into 3 clean sentences',
      jsonCues.map((c) => c.text),
      ['First sentence.', 'Second sentence.', 'Third one fast!']);
    checkTrue('fast json3 sentences have non-overlapping timings',
      jsonCues[0].end <= jsonCues[1].start && jsonCues[1].end <= jsonCues[2].start);

    // CueStore clamps overlapping ASR cues so binary search always picks the active line
    const store = new sb.DualSub.CueStore();
    store.set('en', [
      { start: 1.0, end: 5.0, text: 'Old overlapping sentence.' },
      { start: 2.0, end: 6.0, text: 'New active sentence.' },
      { start: 3.0, end: 7.0, text: 'Latest fast sentence.' }
    ], { source: 'youtube-asr' });
    check('CueStore clamps overlapping cue ends', store.get('en')[0].end, 2.0);
    check('CueStore.at returns latest active cue during fast speech',
      store.at('en', 2.5).text, 'New active sentence.');
    check('CueStore.at advances cleanly without jumping back',
      store.at('en', 3.5).text, 'Latest fast sentence.');

    // cueTranslate.pick skips in-flight texts so sentence 2 translates immediately
    const inFlight = new Set(['Line one.']);
    const picked = sb.DualSub.cueTranslate.pick(
      [
        { start: 0, end: 2, text: 'Line one.' },
        { start: 2, end: 4, text: 'Line two.' },
        { start: 4, end: 6, text: 'Line two.' },
        { start: 6, end: 8, text: 'Line three.' }
      ],
      0.5,
      new Map(),
      6,
      inFlight
    );
    check('cueTranslate.pick skips in-flight text and deduplicates upcoming lines',
      picked, ['Line two.', 'Line three.']);

    // Live YouTube DOM watcher: fast rolling 2-line speech splits cleanly without duplicating
    const liveLayer = {
      text: 'First sentence. Second',
      querySelectorAll() {
        return [{ textContent: this.text }];
      }
    };
    const liveSb = loadFiles([
      'shared/constants.js',
      'shared/stemmer.js',
      'shared/lang-detect.js',
      'shared/sentence-builder.js',
      'shared/parsers.js',
      'shared/cue-model.js',
      'adaptors/registry.js',
      'adaptors/youtube.js'
    ], {
      location: { hostname: 'www.youtube.com' },
      document: {
        querySelector: (sel) => (sel === '.ytp-caption-window-container' ? liveLayer : null),
        documentElement: { classList: { add() {}, remove() {} } }
      }
    });
    const emittedLive = [];
    const liveAttached = await liveSb.DualSub.adaptorRegistry.attachBest(
      { textTracks: [], currentTime: 10 },
      {
        emit(event, payload) {
          if (event === 'cues' && payload.cues.length) {
            emittedLive.push(payload.cues[0].text);
          }
        },
        getSetting: () => true
      }
    );
    await sleep(220);
    check('live DOM splits finished sentence when fast speech paints two at once',
      emittedLive[0], 'First sentence.');
    liveLayer.text = 'sentence. Second part ends here.';
    await sleep(220);
    check('live DOM strips rolled suffix and emits only second sentence',
      emittedLive[1], 'Second part ends here.');
    if (liveAttached) {
      liveAttached.detach();
    }
  }

  console.log('');
  console.log(checks + ' kontrol, ' + failures + ' başarısız.');
  if (failures) {
    process.exit(1);
  }
  console.log('All roadmap regression checks passed.');
})();
