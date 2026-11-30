(function (global) {
  'use strict';

  const DS = (global.DualSub = global.DualSub || {});

  // Mirrors the shared vocabulary library into the learning site when the site
  // is open in the same tab.
  //
  // The site cannot read chrome.storage and the extension cannot read the
  // site's localStorage, so the two sides talk over window.postMessage. That
  // needs no extra server, no extra permission, and works for the built HTML
  // file as well as for the local dev server.
  //
  // Nothing is posted on ordinary pages: the bridge waits for the site to speak
  // first (or for its greeting), so opening Netflix does not emit messages.

  if (DS.siteBridgeInstalled || !DS.library) {
    return;
  }
  DS.siteBridgeInstalled = true;

  const SOURCE_SITE = 'ck-site';
  const SOURCE_EXT = 'dualsub-ext';

  let syncTimer = 0;
  let siteSeen = false;
  let allowed = false;
  let greeted = false;

  function normalizeOrigin(raw) {
    const value = String(raw || '').trim();
    if (!value || value === 'null') {
      return '';
    }
    try {
      return new URL(value).origin;
    } catch (error) {
      return value.replace(/\/+$/, '');
    }
  }

  function isLocalOrFilePage() {
    const loc = global.location || {};
    const origin = String(loc.origin || '');
    const proto = String(loc.protocol || '');

    // Real file:// pages have protocol === 'file:' and opaque origin 'null'.
    // A sandboxed https:// iframe also has origin 'null' but protocol 'https:',
    // so checking protocol first prevents sandboxed third-party frames from
    // impersonating the local learning site.
    if (proto) {
      if (proto === 'file:') {
        return true;
      }
    } else if (!origin || origin === 'null') {
      // Minimal test sandboxes that only provide location.origin = 'null'.
      return true;
    }

    const norm = normalizeOrigin(origin);
    return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(norm);
  }

  // file:// pages report the opaque origin "null", which is not a valid
  // targetOrigin. The message never leaves this window, so "*" is safe there.
  function targetOrigin() {
    const origin = global.location && global.location.origin;
    return !origin || origin === 'null' ? '*' : origin;
  }

  function post(message) {
    if (!allowed) {
      return;
    }
    try {
      global.postMessage(Object.assign({ source: SOURCE_EXT }, message), targetOrigin());
    } catch (error) {
      // A failed post must not break the page.
    }
  }

  function activateBridge() {
    if (allowed) {
      return;
    }
    allowed = true;
    if (!greeted) {
      greeted = true;
      post({ type: 'hello' });
    }
  }

  // The site stores senses; the shared library stores flat meanings plus
  // examples. Converting here keeps shared/library.js's own schema as the one
  // canonical shape.
  function fromSiteEntry(raw) {
    if (!raw || !raw.word) {
      return null;
    }

    const senses = Array.isArray(raw.senses) ? raw.senses : [];
    const meanings = [];
    const examples = [];

    if (raw.gloss) {
      meanings.push(String(raw.gloss));
    }

    for (const sense of senses) {
      if (!sense) {
        continue;
      }
      if (sense.kisa) {
        meanings.push(String(sense.kisa));
      }
      for (const item of sense.aiExamples || []) {
        if (item && item.en) {
          examples.push({ en: String(item.en), tr: String(item.tr || ''), source: 'site' });
        }
      }
    }

    return {
      word: String(raw.word),
      lemma: String(raw.lemma || ''),
      display: String(raw.display || raw.word),
      meanings: Array.from(new Set(meanings.filter(Boolean))),
      partOfSpeech: String(raw.pos || ''),
      ipa: String(raw.ipa || ''),
      examples: examples,
      savedAt: Number(raw.addedAt) || Date.now(),
      origin: 'site',
      siteId: String(raw.id || ''),
      source: raw.context
        ? { sentence: String(raw.context), trSentence: '' }
        : null
    };
  }

  async function snapshot() {
    const list = await DS.library.all();
    return list.map((entry) => DS.library.toSiteEntry(entry)).filter(Boolean);
  }

  async function sendSync() {
    const library = await snapshot();
    post({ type: 'sync', library: library });
  }

  function scheduleSync() {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      sendSync().catch(() => {});
    }, 120);
  }

  function isSiteEvent(event) {
    if (!allowed) {
      return false;
    }
    if (event.source !== global) {
      return false;
    }
    const origin = event.origin;
    return origin === global.location.origin || origin === 'null' || origin === '';
  }

  async function handleSiteMessage(data) {
    if (data.type === 'hello') {
      post({ type: 'hello-ack' });
      await sendSync();
      return;
    }

    siteSeen = true;

    if (data.type === 'ready') {
      await sendSync();
      return;
    }

    if (data.type === 'upsert') {
      const rows = (Array.isArray(data.entries) ? data.entries : [])
        .map(fromSiteEntry)
        .filter(Boolean);
      if (rows.length) {
        await DS.library.merge(rows);
      }
      await sendSync();
      return;
    }

    if (data.type === 'unstar') {
      if (data.word) {
        await DS.library.remove(data.word);
      }
      await sendSync();
    }
  }

  global.addEventListener('message', (event) => {
    if (!isSiteEvent(event)) {
      return;
    }

    const data = event.data;
    if (!data || typeof data !== 'object' || data.source !== SOURCE_SITE) {
      return;
    }

    handleSiteMessage(data).catch(() => {});
  });

  // Stars added from the video panel must reach an open site tab immediately.
  DS.library.subscribe(() => {
    if (siteSeen) {
      scheduleSync();
    }
  });

  // Only activate on the local learning site (localhost / 127.0.0.1 / file://)
  // or a custom origin explicitly saved in settings. Ordinary web pages
  // (YouTube, Netflix, third-party sites) never receive a greeting and cannot
  // read or mutate the vocabulary library via postMessage.
  if (isLocalOrFilePage()) {
    activateBridge();
  } else if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local &&
    DS.constants && DS.constants.STORAGE_SETTINGS) {
    const pageOrigin = normalizeOrigin(global.location && global.location.origin);
    if (pageOrigin) {
      Promise.resolve(chrome.storage.local.get(DS.constants.STORAGE_SETTINGS))
        .then((stored) => {
          const settings = stored && stored[DS.constants.STORAGE_SETTINGS];
          const configured = settings && settings.siteUrl ? normalizeOrigin(settings.siteUrl) : '';
          if (configured && configured === pageOrigin) {
            activateBridge();
          }
        })
        .catch(() => {});
    }
  }

  DS.siteBridge = {
    sync: sendSync,
    available: () => siteSeen,
    isAllowed: () => allowed,
    targetOrigin: targetOrigin
  };
})(typeof self !== 'undefined' ? self : this);
