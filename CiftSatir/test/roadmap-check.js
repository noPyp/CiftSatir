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
      hoverColor: '#ff55aa',
      bgOpacity: 0,
      textShadow: 'strong'
    });
    check('overlay applies custom EN color', styles.get('--dualsub-en-color'), '#ffee00');
    check('overlay applies custom TR color', styles.get('--dualsub-tr-color'), '#00ffaa');
    check('overlay applies custom word hover color', styles.get('--dualsub-hover-color'), '#ff55aa');
    check('overlay applies custom word hover RGB', styles.get('--dualsub-hover-rgb'), '255, 85, 170');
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

  /* ---- 10. Audio-tight English sync & English-locked Turkish timings ---- */
  {
    const sb = loadFiles([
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
        querySelector: () => null,
        documentElement: { classList: { add() {}, remove() {} } }
      }
    });

    // 10a. Real TR track with per-cue offset locks onto exact EN [start, end]
    const store1 = new sb.DualSub.CueStore();
    store1.set('en', [
      { start: 1.0, end: 3.2, text: 'Where were you last night?' },
      { start: 3.5, end: 5.8, text: 'I was at home.' }
    ], { source: 'network-capture' });
    store1.set('tr', [
      { start: 1.45, end: 3.7, text: 'Dün gece neredeydin?' },
      { start: 3.95, end: 6.2, text: 'Evdeydim.' }
    ], { source: 'network-capture' });

    const tr1 = store1.get('tr');
    check('aligned TR cues match EN cue count', tr1.length, 2);
    check('aligned TR cue 0 shares exact EN start & end',
      [tr1[0].start, tr1[0].end, tr1[0].text],
      [1.0, 3.2, 'Dün gece neredeydin?']);
    check('aligned TR cue 1 shares exact EN start & end',
      [tr1[1].start, tr1[1].end, tr1[1].text],
      [3.5, 5.8, 'Evdeydim.']);
    check('EN silence gap (3.3s) also hides TR so neither lingers alone',
      [store1.at('en', 3.3), store1.at('tr', 3.3)],
      [null, null]);

    // 10b. Order independence: TR arrives FIRST, EN arrives SECOND -> still aligns!
    const store2 = new sb.DualSub.CueStore();
    store2.set('tr', [
      { start: 10.4, end: 12.6, text: 'Bekle!' },
      { start: 12.7, end: 14.9, text: 'Ne yapıyorsun?' }
    ], { source: 'manual-file' });
    store2.set('en', [
      { start: 10.0, end: 14.5, text: 'Wait! What are you doing?' }
    ], { source: 'manual-file' });

    const tr2 = store2.get('tr');
    check('two short TR cues inside one EN cue merge onto exact EN timing',
      [tr2.length, tr2[0].start, tr2[0].end, tr2[0].text],
      [1, 10.0, 14.5, 'Bekle! Ne yapıyorsun?']);

    // 10c. One long TR cue spanning two short EN cues carries across both
    const store3 = new sb.DualSub.CueStore();
    store3.set('en', [
      { start: 1.0, end: 2.5, text: 'Where were you' },
      { start: 2.5, end: 4.0, text: 'last night?' }
    ], { source: 'generic-track' });
    store3.set('tr', [
      { start: 1.0, end: 4.0, text: 'Dün gece neredeydin?' }
    ], { source: 'generic-track' });
    check('spanning TR cue covers first half of EN',
      store3.at('tr', 1.5) && store3.at('tr', 1.5).text, 'Dün gece neredeydin?');
    check('spanning TR cue covers second half of EN and ends with EN',
      [store3.at('tr', 3.5) && store3.at('tr', 3.5).text, store3.at('tr', 4.05)],
      ['Dün gece neredeydin?', null]);

    // 10d. Systematic constant shift (+1.5s) across a track is corrected onto EN
    const shiftedEn = [];
    const shiftedTr = [];
    for (let i = 0; i < 8; i += 1) {
      const s = 10 + i * 3;
      shiftedEn.push({ start: s, end: s + 2.0, text: 'Line ' + i });
      shiftedTr.push({ start: s + 1.5, end: s + 3.5, text: 'Satır ' + i });
    }
    const store4 = new sb.DualSub.CueStore();
    store4.set('en', shiftedEn, { source: 'manual-file' });
    store4.set('tr', shiftedTr, { source: 'manual-file' });
    check('constant +1.5s shifted TR track aligns to EN[0]',
      [store4.get('tr')[0].start, store4.get('tr')[0].end, store4.get('tr')[0].text],
      [10, 12, 'Satır 0']);
    check('constant +1.5s shifted TR track aligns to EN[7]',
      [store4.get('tr')[7].start, store4.get('tr')[7].end, store4.get('tr')[7].text],
      [31, 33, 'Satır 7']);

    // 10e. Turkish-only track (no EN) keeps its own timings untouched
    const storeTrOnly = new sb.DualSub.CueStore();
    storeTrOnly.set('tr', [{ start: 2.0, end: 4.5, text: 'Sadece Türkçe.' }], { source: 'generic-track' });
    check('TR-only store preserves original timings',
      [storeTrOnly.get('tr')[0].start, storeTrOnly.get('tr')[0].end], [2.0, 4.5]);

    // 10f. Live DOM TR locks onto active full EN cue instead of lingering 3600s
    const storeLiveTr = new sb.DualSub.CueStore();
    storeLiveTr.set('en', [
      { start: 10.0, end: 12.5, text: 'Hello world.' },
      { start: 14.0, end: 16.0, text: 'Next line.' }
    ], { source: 'network-capture' });
    storeLiveTr.set('tr', [
      { start: 10.2, end: 3610.2, text: 'Merhaba dünya.' }
    ], { source: 'youtube-dom', confidence: 'live' });
    check('live TR cue clamps to active full EN cue start & end',
      [storeLiveTr.get('tr')[0].start, storeLiveTr.get('tr')[0].end],
      [10.0, 12.5]);

    // 10g. parseJSON3 preserves speech pauses even when dDurationMs is a 5s rolling hold
    const pausedJson3 = JSON.stringify({
      events: [
        {
          tStartMs: 1000,
          dDurationMs: 5000,
          segs: [
            { utf8: 'First', tOffsetMs: 0 },
            { utf8: ' phrase', tOffsetMs: 300 },
            { utf8: ' here', tOffsetMs: 600 }
          ]
        },
        {
          tStartMs: 3400,
          dDurationMs: 4500,
          segs: [
            { utf8: 'After', tOffsetMs: 0 },
            { utf8: ' silence', tOffsetMs: 300 }
          ]
        }
      ]
    });
    const pausedCues = sb.DualSub.parsers.parseJSON3(pausedJson3);
    check('parseJSON3 keeps real pause separate instead of merging across silence',
      pausedCues.map((c) => c.text),
      ['First phrase here', 'After silence']);
    checkTrue('parseJSON3 first cue ends near spoken tail, leaving silence before 3.4s',
      pausedCues[0].end < 2.5 && pausedCues[1].start >= 3.39,
      JSON.stringify(pausedCues));

    // 10h. Unpunctuated long ASR stream splits at maxDuration instead of 7s wall
    const longWords = [];
    for (let i = 0; i < 14; i += 1) {
      longWords.push({ start: i * 0.5, end: (i + 1) * 0.5, text: 'word' + i });
    }
    const splitLong = sb.DualSub.sentenceBuilder.group(longWords);
    checkTrue('unpunctuated ASR stream caps cue duration <= 4.1s',
      splitLong.length >= 2 && splitLong.every((c) => c.end - c.start <= 4.1),
      JSON.stringify(splitLong.map((c) => +(c.end - c.start).toFixed(2))));

    // 10i. network-capture YouTube harvester prefers manual EN track over ASR
    const manualFetched = [];
    const manualIntervalFns = [];
    const fakeUrlCtor = function (u, base) { return new URL(u, base); };
    fakeUrlCtor.createObjectURL = () => 'blob:https://www.youtube.com/m1';
    loadFiles(['adaptors/network-capture.js'], {
      document: {
        hidden: false,
        querySelector: (sel) => (sel === 'video' ? { currentSrc: 'blob:yt-m' } : null),
        getElementById: (id) => id === 'movie_player' ? {
          getPlayerResponse: () => ({
            captions: {
              playerCaptionsTracklistRenderer: {
                captionTracks: [
                  { languageCode: 'en', kind: 'asr', baseUrl: 'https://www.youtube.com/api/timedtext?v=PREF1&lang=en&kind=asr' },
                  { languageCode: 'en', baseUrl: 'https://www.youtube.com/api/timedtext?v=PREF1&lang=en&manual=1' }
                ]
              }
            }
          })
        } : null
      },
      location: { hostname: 'www.youtube.com', href: 'https://www.youtube.com/watch?v=PREF1' },
      URL: fakeUrlCtor,
      fetch: (url) => {
        manualFetched.push(String(url));
        return Promise.resolve({
          ok: true,
          headers: { get: () => 'text/vtt' },
          text: () => Promise.resolve('WEBVTT\n\n00:00:01.000 --> 00:00:02.500\nManual track line.\n'),
          clone() { return this; }
        });
      },
      setInterval: (fn) => { manualIntervalFns.push(fn); return 1; },
      addEventListener() {},
      postMessage() {}
    });
    manualIntervalFns.forEach((fn) => fn());
    await sleep(40);
    checkTrue('YouTube harvester picks manual EN track and skips ASR when manual succeeds',
      manualFetched.some((u) => u.includes('manual=1')) && !manualFetched.some((u) => u.includes('kind=asr')),
      JSON.stringify(manualFetched));
  }

  /* ---- 11. Deep audio-sync & strict EN-locked TR timing guarantees ---- */
  {
    const sb = loadFiles([
      'shared/constants.js',
      'shared/stemmer.js',
      'shared/lang-detect.js',
      'shared/sentence-builder.js',
      'shared/parsers.js',
      'shared/cue-model.js',
      'shared/providers/util.js',
      'shared/providers/google.js'
    ]);

    // 11a. YouTube ASR WebVTT inline word timestamps keep exact audio boundaries
    const karaokeVtt = [
      'WEBVTT',
      'Kind: captions',
      'Language: en',
      '',
      '00:00:00.200 --> 00:00:04.500 align:start position:0%',
      'hello<00:00:00.500><c> everyone</c><00:00:00.900><c> welcome</c>',
      '',
      '00:00:04.500 --> 00:00:04.510 align:start position:0%',
      'hello everyone welcome',
      '',
      '00:00:04.510 --> 00:00:09.000 align:start position:0%',
      'hello everyone welcome',
      'today<00:00:04.800><c> we</c><00:00:05.100><c> start</c>',
      ''
    ].join('\n');
    const karaokeCues = sb.DualSub.parsers.parseVTT(karaokeVtt);
    check('word-timed ASR VTT strips rolled line and splits into 2 audio-tight cues',
      karaokeCues.map((c) => c.text),
      ['hello everyone welcome', 'today we start']);
    checkTrue('word-timed ASR VTT trims first cue near spoken tail instead of holding 4.5s',
      karaokeCues[0].start === 0.2 && karaokeCues[0].end < 2.0,
      JSON.stringify(karaokeCues));

    // 11b. Human-authored json3 cues without periods are NOT merged across lines
    const humanJson3 = JSON.stringify({
      events: [
        { tStartMs: 1000, dDurationMs: 2100, segs: [{ utf8: 'I told you yesterday' }] },
        { tStartMs: 3200, dDurationMs: 1900, segs: [{ utf8: 'not to open that door' }] }
      ]
    });
    const humanJsonCues = sb.DualSub.parsers.parseJSON3(humanJson3);
    check('human json3 preserves exact author-timed cues without merging',
      humanJsonCues.map((c) => [c.start, c.end, c.text]),
      [
        [1.0, 3.1, 'I told you yesterday'],
        [3.2, 5.1, 'not to open that door']
      ]);

    // 11c. Large constant drift (+5.2s) and zero floating standalone TR cues
    const bigEn = [];
    const bigTr = [];
    for (let i = 0; i < 10; i += 1) {
      const s = 20 + i * 4;
      bigEn.push({ start: s, end: s + 2.2, text: 'English sentence ' + i });
      bigTr.push({ start: s + 5.2, end: s + 7.4, text: 'Türkçe cümle ' + i });
    }
    // Add an extra stray TR cue inside an English silence gap
    bigTr.push({ start: 2.0, end: 4.0, text: 'Boşluktaki fazlalık' });

    const bigStore = new sb.DualSub.CueStore();
    bigStore.set('en', bigEn, { source: 'manual-file' });
    bigStore.set('tr', bigTr, { source: 'manual-file' });
    check('large +5.2s TR drift aligns cleanly to EN[0]',
      [bigStore.get('tr')[0].start, bigStore.get('tr')[0].end, bigStore.get('tr')[0].text],
      [20, 22.2, 'Türkçe cümle 0']);
    check('stray TR cue in English silence is suppressed (strict EN-locked timing)',
      bigStore.pairAt(3.0),
      { en: null, tr: null });
    check('pairAt returns exact EN + TR pair with identical start & end',
      [
        bigStore.pairAt(21.0).en.start,
        bigStore.pairAt(21.0).tr.start,
        bigStore.pairAt(21.0).en.end,
        bigStore.pairAt(21.0).tr.end
      ],
      [20, 20, 22.2, 22.2]);

    // 11d. Progressive drift across a long 60-cue track stays locked via local windows
    const progEn = [];
    const progTr = [];
    for (let i = 0; i < 60; i += 1) {
      const s = 10 + i * 3;
      const extraDrift = i >= 40 ? 1.6 : 0.0;
      progEn.push({ start: s, end: s + 2.0, text: 'Line ' + i });
      progTr.push({ start: s + extraDrift, end: s + 2.0 + extraDrift, text: 'Satır ' + i });
    }
    const progStore = new sb.DualSub.CueStore();
    progStore.set('en', progEn, { source: 'manual-file' });
    progStore.set('tr', progTr, { source: 'manual-file' });
    check('progressive drift late cue locks onto exact EN[55] timing',
      [progStore.get('tr')[55].start, progStore.get('tr')[55].end, progStore.get('tr')[55].text],
      [175, 177, 'Satır 55']);

    // 11e. Persistent CueStore.shift survives subsequent set() updates and resets cleanly
    const shiftStore = new sb.DualSub.CueStore();
    shiftStore.set('en', [{ start: 5.0, end: 7.0, text: 'First.' }], { source: 'generic-track' });
    shiftStore.shift('en', -0.4);
    check('shift updates offset', shiftStore.getOffset('en'), -0.4);
    shiftStore.set('en', [
      { start: 5.0, end: 7.0, text: 'First.' },
      { start: 8.0, end: 10.0, text: 'Second.' }
    ], { source: 'generic-track' });
    check('saved shift offset persists across cue refresh', shiftStore.get('en')[1].start, 7.6);
    shiftStore.resetShift();
    check('resetShift restores original timestamps and zeroes offset',
      [shiftStore.getOffset('en'), shiftStore.get('en')[1].start],
      [0, 8.0]);

    // 11f. google.translateBatch translates multiple cues in a single HTTP request
    let batchFetchCalls = 0;
    const gSb = loadFiles(['shared/constants.js', 'shared/providers/util.js', 'shared/providers/google.js'], {
      fetch: () => {
        batchFetchCalls += 1;
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve([
            [['Merhaba.\n', 'Hello.\n'], ['Nasılsın?\n', 'How are you?\n'], ['İyiyim.', 'I am fine.']]
          ])
        });
      }
    });
    const batchOut = await gSb.DualSub.providers.google.translateBatch(['Hello.', 'How are you?', 'I am fine.'], 'en', 'tr');
    check('google.translateBatch returns all 3 translations in 1 request',
      [batchFetchCalls, batchOut],
      [1, ['Merhaba.', 'Nasılsın?', 'İyiyim.']]);

    // 11g. network-capture decodes XHR responseType="json" and "arraybuffer"
    const capturedBodies = [];
    const xhrListeners = [];
    function FakeXHR() {}
    FakeXHR.prototype.open = function () {};
    FakeXHR.prototype.send = function () {};
    FakeXHR.prototype.addEventListener = function (type, fn) {
      if (type === 'load') xhrListeners.push({ xhr: this, fn });
    };
    FakeXHR.prototype.getResponseHeader = function () { return 'application/json'; };

    const capSb = loadFiles(['adaptors/network-capture.js'], {
      XMLHttpRequest: FakeXHR,
      TextDecoder,
      document: { hidden: false, querySelector: () => null },
      location: { hostname: 'example.com', href: 'https://example.com/watch' },
      URL: Object.assign(function (u, b) { return new URL(u, b); }, { createObjectURL: () => 'blob:x' }),
      addEventListener() {},
      postMessage(msg) {
        if (msg && msg.source === 'dualsub-capture') {
          capturedBodies.push(msg.body);
        }
      }
    });

    const jsonXhr = new capSb.XMLHttpRequest();
    jsonXhr.responseType = 'json';
    jsonXhr.response = { events: [{ tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: 'Captured JSON XHR' }] }] };
    jsonXhr.open('GET', 'https://example.com/api/timedtext?lang=en&fmt=json3');
    jsonXhr.send();

    const abXhr = new capSb.XMLHttpRequest();
    abXhr.responseType = 'arraybuffer';
    abXhr.getResponseHeader = () => 'text/vtt';
    abXhr.response = Buffer.from('WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nCaptured ArrayBuffer VTT\n', 'utf8');
    abXhr.open('GET', 'https://example.com/subs/en.vtt');
    abXhr.send();

    xhrListeners.forEach((entry) => entry.fn.call(entry.xhr));
    checkTrue('network-capture captures responseType="json" timedtext XHR',
      capturedBodies.some((b) => b.includes('Captured JSON XHR')),
      JSON.stringify(capturedBodies));
    checkTrue('network-capture captures responseType="arraybuffer" VTT XHR',
      capturedBodies.some((b) => b.includes('Captured ArrayBuffer VTT')),
      JSON.stringify(capturedBodies));
  }

  /* ---- 12. Multi-platform audio-sync, large headers, POT & hover color ---- */
  {
    const sb = loadFiles([
      'shared/constants.js',
      'shared/stemmer.js',
      'shared/lang-detect.js',
      'shared/sentence-builder.js',
      'shared/parsers.js',
      'shared/cue-model.js',
      'shared/providers/util.js',
      'shared/providers/google.js',
      'adaptors/registry.js',
      'adaptors/netflix.js'
    ], {
      location: { hostname: 'www.netflix.com' },
      document: { querySelector: () => null }
    });

    // 12a. Real YouTube json3 with >1KB wireMagic/pens/wsWinStyles header
    const bigJson3 = JSON.stringify({
      wireMagic: 'pb3',
      pens: Array.from({ length: 12 }, (_, i) => ({ szPenSize: 100 + i, fcForeColor: 16777215, bcBackColor: 0, boBackAlpha: 191 })),
      wsWinStyles: Array.from({ length: 8 }, (_, i) => ({ mhModeHint: 2, juJustifCode: i, sdScrollDir: 3 })),
      wpWinPositions: Array.from({ length: 8 }, (_, i) => ({ apPoint: 6, ahHorPos: 20 + i, avVerPos: 100 })),
      events: [
        { tStartMs: 0, dDurationMs: 60000, id: 1, wpWinPosId: 1, wsWinStyleId: 1 },
        {
          tStartMs: 2000,
          segs: [
            { utf8: 'Hello' },
            { utf8: ' world.', tOffsetMs: 400 }
          ]
        }
      ]
    });
    checkTrue('big YouTube json3 header exceeds 500 bytes before events', bigJson3.indexOf('"events"') > 500);
    check('detectFormat identifies >500B header YouTube json3', sb.DualSub.parsers.detectFormat(bigJson3, ''), 'json3');
    const bigJsonCues = sb.DualSub.parsers.parse(bigJson3, '');
    check('json3 missing dDurationMs is not crushed to 50ms',
      bigJsonCues.length === 1 && bigJsonCues[0].text === 'Hello world.' && (bigJsonCues[0].end - bigJsonCues[0].start) > 0.5,
      true);

    // 12b. Netflix TTML with >5KB <head>, xml:lang="en", and ttp:frameRate="24"
    const padStyles = Array.from({ length: 80 }, (_, i) => '<style xml:id="s' + i + '" tts:color="white" tts:fontSize="100%"/>').join('\n');
    const bigTtml = '<?xml version="1.0" encoding="utf-8"?>\n' +
      '<tt xmlns="http://www.w3.org/ns/ttml" xml:lang="en-US" ttp:frameRate="24">\n' +
      '<head><styling>\n' + padStyles + '\n</styling></head>\n' +
      '<body><div><p begin="00:00:01:12" end="00:00:03:00">Exact 24fps line.</p></div></body></tt>';
    checkTrue('big Netflix TTML header exceeds 4KB before <body>', bigTtml.indexOf('<body>') > 4000);
    check('extractLanguage reads TTML xml:lang', sb.DualSub.parsers.extractLanguage(bigTtml, ''), 'en-us');
    const ttml24 = sb.DualSub.parsers.parse(bigTtml, '');
    check('TTML 24fps frame timestamp parses 00:00:01:12 as 1.5s', [ttml24[0].start, ttml24[0].end], [1.5, 3]);

    // 12c. network-capture: captures >500B json3, >4KB TTML, and YouTube POT + tlang derivation
    const netPosted = [];
    const netFetched = [];
    const netCap = loadFiles(['adaptors/network-capture.js'], {
      document: {
        hidden: false,
        querySelector: (sel) => (sel === 'video' ? { currentSrc: 'blob:yt-pot' } : null),
        getElementById: (id) => id === 'movie_player' ? {
          getPlayerResponse: () => ({
            captions: {
              playerCaptionsTracklistRenderer: {
                captionTracks: [
                  { languageCode: 'en', baseUrl: 'https://www.youtube.com/api/timedtext?v=POTVID99&lang=en' }
                ]
              }
            }
          })
        } : null
      },
      location: { hostname: 'www.youtube.com', href: 'https://www.youtube.com/watch?v=POTVID99' },
      URL: Object.assign(function (u, b) { return new URL(u, b); }, { createObjectURL: () => 'blob:pot' }),
      fetch: (url) => {
        const s = String(url);
        netFetched.push(s);
        const hasPot = /[?&]pot=SECRET123(?:&|$)/.test(s);
        const body = hasPot
          ? (/[?&]tlang=tr(?:&|$)/.test(s) ? '' : bigJson3)
          : '';
        return Promise.resolve({
          ok: true,
          headers: { get: () => 'application/json' },
          text: () => Promise.resolve(body),
          clone() { return this; }
        });
      },
      setInterval: () => 1,
      addEventListener() {},
      postMessage(msg) {
        if (msg && msg.source === 'dualsub-capture') {
          netPosted.push(msg);
        }
      }
    });
    // Simulate player requesting auto-translated Turkish with POT token
    await netCap.fetch('https://www.youtube.com/api/timedtext?v=POTVID99&lang=en&tlang=tr&fmt=json3&pot=SECRET123&c=WEB');
    await sleep(80);
    checkTrue('YouTube network-capture derives pure EN URL with POT from lang=en&tlang=tr',
      netFetched.some((u) => u.includes('pot=SECRET123') && u.includes('lang=en') && !u.includes('tlang=')),
      JSON.stringify(netFetched));
    checkTrue('YouTube network-capture publishes >500B json3 body',
      netPosted.some((m) => m.body && m.body.includes('Hello')),
      JSON.stringify(netPosted.map((m) => m.url)));

    // 12d. CueStore strict EN-locked TR: +14s shift, live EN, shift without double-shift, gap-fill
    const driftEn = [];
    const driftTr = [];
    for (let i = 0; i < 10; i += 1) {
      const s = 30 + i * 3;
      driftEn.push({ start: s, end: s + 2.0, text: 'Sentence ' + i });
      driftTr.push({ start: s + 14.0, end: s + 16.0, text: 'Cümle ' + i });
    }
    const driftStore = new sb.DualSub.CueStore();
    driftStore.set('en', driftEn, { source: 'manual-file' });
    driftStore.set('tr', driftTr, { source: 'manual-file' });
    check('large +14.0s intro/recap shift aligns TR to exact EN[0]',
      [driftStore.get('tr')[0].start, driftStore.get('tr')[0].end, driftStore.get('tr')[0].text],
      [30, 32, 'Cümle 0']);

    // Shift both EN and TR (as [ / ] shortcut does) without double-shifting TR
    driftStore.shift('en', 0.5);
    driftStore.shift('tr', 0.5);
    check('shifting EN and TR keeps TR locked at exact EN[0] (+0.5s, no double-shift)',
      [driftStore.pairAt(31.0).en.start, driftStore.pairAt(31.0).tr.start, driftStore.pairAt(31.0).tr.end],
      [30.5, 30.5, 32.5]);
    driftStore.resetShift();
    check('resetShift restores both EN and TR to original [30, 32]',
      [driftStore.pairAt(31.0).en.start, driftStore.pairAt(31.0).tr.start, driftStore.pairAt(31.0).tr.end],
      [30, 30, 32]);

    // Live EN + timed TR aligns TR onto exact live EN [start, end]
    const liveEnStore = new sb.DualSub.CueStore();
    liveEnStore.set('en', [{ start: 10.0, end: 12.2, text: 'Live Netflix line.' }], { source: 'netflix-dom', confidence: 'live' });
    liveEnStore.set('tr', [{ start: 10.5, end: 12.9, text: 'Canlı Netflix satırı.' }], { source: 'manual-file' });
    check('live EN locks timed TR onto exact EN [start, end]',
      [liveEnStore.pairAt(11.0).tr.start, liveEnStore.pairAt(11.0).tr.end, liveEnStore.pairAt(11.0).tr.text],
      [10.0, 12.2, 'Canlı Netflix satırı.']);

    // Unmatched live TR cue in EN silence is dropped instead of lingering 3600s
    const unmatchedLiveStore = new sb.DualSub.CueStore();
    unmatchedLiveStore.set('en', [{ start: 20.0, end: 22.0, text: 'Later line.' }], { source: 'network-capture' });
    unmatchedLiveStore.set('tr', [{ start: 5.0, end: 3605.0, text: 'Başıboş satır.' }], { source: 'youtube-dom', confidence: 'live' });
    check('unmatched live TR cue in EN silence is dropped completely', unmatchedLiveStore.get('tr').length, 0);

    // Gap-fill: uncovered EN cue gets fallback translation on exact [en.start, en.end]
    const gapStore = new sb.DualSub.CueStore();
    gapStore.setFallbackTranslations(new Map([['Missing line.', 'Eksik satır.']]));
    gapStore.set('en', [
      { start: 1.0, end: 3.0, text: 'Covered line.' },
      { start: 5.0, end: 7.0, text: 'Missing line.' }
    ], { source: 'generic-track' });
    gapStore.set('tr', [
      { start: 1.1, end: 3.1, text: 'Var olan satır.' }
    ], { source: 'generic-track' });
    check('uncoveredEnglishCues finds only the uncovered EN cue',
      gapStore.uncoveredEnglishCues().map((c) => c.text), ['Missing line.']);
    check('pairAt gap-fills missing TR cue with exact EN [start, end]',
      [gapStore.pairAt(6.0).tr.start, gapStore.pairAt(6.0).tr.end, gapStore.pairAt(6.0).tr.text],
      [5.0, 7.0, 'Eksik satır.']);

    // 12e. Netflix multi-span subtitleText joins sibling spans with spaces
    const spanDoc = {
      querySelector: (sel) => sel === '.player-timedtext' ? {
        textContent: 'Helloworld',
        querySelectorAll: () => [{ textContent: 'Hello' }, { textContent: 'world' }]
      } : null
    };
    check('Netflix subtitleText separates sibling spans with a space',
      sb.DualSub.adaptors.netflix.subtitleText(spanDoc), 'Hello world');

    // 12f. google.translateBatch tolerates stray empty lines from Google
    const gBlankSb = loadFiles(['shared/constants.js', 'shared/providers/util.js', 'shared/providers/google.js'], {
      fetch: () => Promise.resolve({
        ok: true,
        json: () => Promise.resolve([[['Birinci.\n\n', 'First.\n'], ['İkinci.', 'Second.']]])
      })
    });
    const blankBatch = await gBlankSb.DualSub.providers.google.translateBatch(['First.', 'Second.'], 'en', 'tr');
    check('google.translateBatch tolerates extra blank lines', blankBatch, ['Birinci.', 'İkinci.']);

    // 12g. Word hover bar color UI & CSS variable hooks
    const popupHtml = fs.readFileSync(path.join(root, 'ui/popup.html'), 'utf8');
    const popupJs = fs.readFileSync(path.join(root, 'ui/popup.js'), 'utf8');
    const stylesCss = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
    checkTrue('popup.html exposes hoverColorInput picker', popupHtml.includes('id="hoverColorInput"'));
    checkTrue('popup.js wires hoverColorInput and hoverColor setting',
      popupJs.includes("$('hoverColorInput')") && popupJs.includes('hoverColor'));
    checkTrue('styles.css drives .dualsub-word hover highlight via --dualsub-hover-rgb',
      stylesCss.includes('--dualsub-hover-rgb'));
  }

  console.log('');
  console.log(checks + ' kontrol, ' + failures + ' başarısız.');
  if (failures) {
    process.exit(1);
  }
  console.log('All roadmap regression checks passed.');
})();
