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

  console.log('');
  console.log(checks + ' kontrol, ' + failures + ' başarısız.');
  if (failures) {
    process.exit(1);
  }
  console.log('All roadmap regression checks passed.');
})();
