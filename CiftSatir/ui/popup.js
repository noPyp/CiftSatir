// The same page is the menu on the video player. Inside a frame it stays blank
// and unwired until the worker confirms that our own content script opened it.
document.addEventListener('DOMContentLoaded', async () => {
  const framed = window.parent !== window;
  const tellPlayer = (message) => window.parent.postMessage(message, '*');

  if (framed) {
    document.body.hidden = true;
    const ticket = new URLSearchParams(location.search).get('menu');
    const answer = ticket && await globalThis.DualSub?.messaging.send({ type: 'menu-open', ticket: ticket }, 5000);
    if (!answer?.ok) return;
    document.documentElement.classList.add('in-player');
    document.body.hidden = false;
    const root = document.querySelector('.popup');
    new ResizeObserver(() => tellPlayer({ dualsubMenu: 'height', value: Math.ceil(root.getBoundingClientRect().height) })).observe(root);
  }

  const $ = (id) => document.getElementById(id);

  // `shared/constants.js` publishes `window.DualSub`; it does not create a
  // global `DS` (the content scripts each alias it themselves). The popup used
  // the bare name, so the first `DS.constants` read threw a ReferenceError
  // inside the boot promise. Nothing after it ran: settings were never read,
  // the page was never probed, and every switch handler died on the same line,
  // which is why the badge sat on "Kontrol ediliyor…" and no toggle did
  // anything. The alias (and the explicit guard) fix that class of failure.
  const DS = globalThis.DualSub;

  if (!DS || !DS.constants || !DS.messaging) {
    const message = $('pageMessage');
    if (message) {
      document.querySelector('.head').after(message);
      message.textContent = 'Eklenti betikleri yüklenemedi. Eklentiyi opera://extensions sayfasından yenileyin.';
      message.classList.add('is-error');
    }
    return;
  }

  const masterToggle = $('masterToggle');
  const stateBadge = $('stateBadge');
  const supportBadge = $('supportBadge');
  const pageMessage = $('pageMessage');
  const retryButton = $('retryButton');
  const reloadButton = $('reloadButton');
  const recoveryRow = $('recoveryRow');
  const diagLine = $('diagLine');
  const subtitleCard = $('subtitleCard');
  const englishToggle = $('englishToggle');
  const turkishToggle = $('turkishToggle');
  const blurToggle = $('blurToggle');
  const sizeRange = $('sizeRange');
  const sizeValue = $('sizeValue');
  const positionGroup = $('positionGroup');
  const enColorInput = $('enColorInput');
  const trColorInput = $('trColorInput');
  const hoverColorInput = $('hoverColorInput');
  const hoverTextColorInput = $('hoverTextColorInput');
  const hoverOpacityRange = $('hoverOpacityRange');
  const hoverOpacityValue = $('hoverOpacityValue');
  const bgOpacityRange = $('bgOpacityRange');
  const bgOpacityValue = $('bgOpacityValue');
  const shadowGroup = $('shadowGroup');
  const resetStyleButton = $('resetStyleButton');
  const subtitleHint = $('subtitleHint');
  const helpToggle = $('helpToggle');
  const helpBody = $('helpBody');
  const diagnoseButton = $('diagnoseButton');
  const diagnoseOut = $('diagnoseOut');
  const apiKeyInput = $('apiKeyInput');
  const saveKeyButton = $('saveKeyButton');
  const clearKeyButton = $('clearKeyButton');
  const keyStatus = $('keyStatus');
  const clearCacheButton = $('clearCache');
  const swStatus = $('swStatus');
  const toastEl = $('toast');

  const DEFAULTS = {
    enabled: true,
    englishOn: true,
    turkishOn: true,
    blurTurkish: false,
    enColor: '#faf9f5',
    trColor: '#fff0b8',
    hoverColor: '#ffd23f',
    hoverTextColor: '#ffffff',
    hoverOpacity: 35,
    bgOpacity: 58,
    textShadow: 'soft',
    fontSize: 100,
    position: 'bottom',
    autoPause: false,
    disabledSites: [],
  };

  const state = {
    settings: Object.assign({}, DEFAULTS),
    tabId: null,
    tabUrl: '',
    page: null,
    supported: false,
    blocked: false,
    // Connection is a separate fact from "the extension is off". The popup used
    // to represent both with `page === null`, which left the badge stuck on
    // "Kontrol ediliyor…" forever after a failed connection.
    checking: true,
    connected: false,
    connectionError: '',
    // True once a probe has produced a final answer for this popup session.
    // Until then "Kontrol ediliyor…" is honest; afterwards it never comes back
    // except on an explicit retry, so a stalled probe cannot freeze the badge.
    probed: false,
    refreshPromise: null,
    refreshQueued: false
  };

  const TAB_TIMEOUT = 1600;

  let toastTimer = 0;
  let liveTimer = 0;
  let verifyTimer = 0;

  // Commands to the page are sent one at a time, in the order the user made
  // them. Two quick toggles used to race: the "off" command (delayed by a
  // missing-script retry) could land after the "on" command, leaving the page
  // off while the popup showed on, and only a page refresh put it back.
  let actionChain = Promise.resolve();

  function enqueue(action) {
    actionChain = actionChain.then(action).catch(() => {});
    return actionChain;
  }

  /* ---------- small helpers ---------- */

  function toast(text, isError) {
    clearTimeout(toastTimer);
    toastEl.textContent = text;
    toastEl.classList.toggle('is-error', Boolean(isError));
    toastEl.hidden = false;
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, 2600);
  }

  function errorText(error) {
    return String(error && error.message ? error.message : error || '');
  }

  // A chrome.tabs.sendMessage callback is not guaranteed to arrive: a frame can
  // be torn down, a listener can return true and never answer, or the extension
  // context can be invalidated. Without a limit the popup stayed on
  // "Kontrol ediliyor…" indefinitely, which is exactly what the user saw.
  function withTimeout(promise, ms, fallback) {
    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve(typeof fallback === 'function' ? fallback() : fallback);
        }
      }, ms);

      Promise.resolve(promise).then((value) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve(value);
      }).catch((error) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve(typeof fallback === 'function' ? fallback(error) : fallback);
      });
    });
  }

  // Same idea, but keeps "did it answer, and why not" separate from the value.
  // chrome.scripting calls are the ones that could stay pending forever on a
  // page that is navigating or restricted, and an unbounded await there is what
  // left the badge on "Kontrol ediliyor…" with no way out.
  function settle(promise, ms) {
    return new Promise((resolve) => {
      let done = false;
      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          resolve({ ok: false, timeout: true, error: ms + ' ms içinde yanıt yok.' });
        }
      }, ms);

      Promise.resolve(promise).then((value) => {
        if (done) {
          return;
        }
        done = true;
        clearTimeout(timer);
        resolve({ ok: true, value: value });
      }).catch((error) => {
        if (done) {
          return;
        }
        done = true;
        clearTimeout(timer);
        resolve({ ok: false, error: errorText(error) });
      });
    });
  }

  function platformName(url) {
    try {
      const host = new URL(url).hostname.replace(/^www\./, '');
      if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be') {
        return 'YouTube';
      }
      if (host === 'netflix.com' || host.endsWith('.netflix.com')) {
        return 'Netflix';
      }
    } catch (error) {
      // A missing or unparsable URL is not an error here.
    }
    return '';
  }

  function isBlockedPage(url) {
    return /^(chrome|opera|edge|about|devtools|chrome-extension|moz-extension|view-source|chrome-untrusted):/i.test(url || '');
  }

  function sendToTabOnce(message) {
    return new Promise((resolve) => {
      if (state.tabId === null) {
        resolve({ ok: false, error: 'Etkin sekme bulunamadı.' });
        return;
      }

      let settled = false;
      const finish = (result) => {
        if (settled) {
          return;
        }
        settled = true;
        resolve(result);
      };

      const timer = setTimeout(() => {
        finish({ ok: false, error: 'İçerik betiği ' + TAB_TIMEOUT + ' ms içinde yanıt vermedi.', timeout: true });
      }, TAB_TIMEOUT);

      try {
        chrome.tabs.sendMessage(state.tabId, message, (response) => {
          clearTimeout(timer);
          if (chrome.runtime.lastError) {
            finish({ ok: false, error: chrome.runtime.lastError.message });
            return;
          }
          if (!response) {
            finish({ ok: false, error: 'İçerik betiği yanıt vermedi.' });
            return;
          }
          finish({ ok: true, response: response });
        });
      } catch (error) {
        clearTimeout(timer);
        finish({ ok: false, error: errorText(error) });
      }
    });
  }

  // Tabs that were already open when the extension was installed or reloaded
  // have no content script: Chrome only injects into pages loaded afterwards.
  // Without this, the popup reported "sayfayla bağlantı kurulamadı" on exactly
  // the tab the user cared about, and the only cure was a manual refresh.
  //
  // The file list is read from the manifest, so there is no second copy to keep
  // in sync. content.js refuses to initialise twice, so a page that already has
  // the script cannot end up with a duplicate overlay.
  async function injectContentScript() {
    const manifest = chrome.runtime.getManifest();
    const entries = Array.isArray(manifest.content_scripts) ? manifest.content_scripts : [];
    if (!entries.length || state.tabId === null) {
      return { ok: false, error: 'Enjekte edilecek betik bulunamadı.' };
    }

    let injectedAny = false;
    let lastError = '';
    let partial = false;

    // Every entry is injected, including the MAIN-world capture script. Only
    // injecting the isolated-world entry meant a tab opened before an extension
    // reload could never capture .vtt files fetched by its player.
    for (const entry of entries) {
      if (!entry || !Array.isArray(entry.js) || !entry.js.length) {
        continue;
      }

      const target = { tabId: state.tabId, allFrames: true };
      const world = entry.world === 'MAIN' ? 'MAIN' : 'ISOLATED';

      if (Array.isArray(entry.css) && entry.css.length && world !== 'MAIN') {
        // The stylesheet is cosmetic; a slow one must not hold up the script.
        await settle(chrome.scripting.insertCSS({ target: target, files: entry.css }), 1200);
      }

      const allFrames = await settle(
        chrome.scripting.executeScript({ target: target, files: entry.js, world: world }),
        2000
      );

      if (allFrames.ok) {
        injectedAny = true;
        continue;
      }

      if (allFrames.timeout) {
        // A timed-out call may still have injected into some frames; retrying on
        // the top frame keeps the popup responsive without guessing.
        lastError = allFrames.error;
        partial = true;
        continue;
      }

      // A single restricted frame (about:blank, a sandboxed ad, a PDF viewer)
      // fails the whole call. Retrying on the top frame still makes the page
      // work, and the video frame usually rejects only because it is closed.
      const topFrame = await settle(
        chrome.scripting.executeScript({
          target: { tabId: state.tabId },
          files: entry.js,
          world: world
        }),
        2000
      );

      if (topFrame.ok) {
        injectedAny = true;
        partial = true;
      } else {
        lastError = topFrame.error || allFrames.error;
      }
    }

    if (!injectedAny) {
      return { ok: false, error: lastError || 'İçerik betiği enjekte edilemedi.' };
    }

    return { ok: true, partial: partial };
  }

  function looksLikeMissingScript(error) {
    return /receiving end does not exist|could not establish connection|message port closed|yanıt vermedi/i
      .test(String(error || ''));
  }

  async function sendToTab(message) {
    const first = await sendToTabOnce(message);

    if (first.ok || state.tabId === null || state.blocked || !looksLikeMissingScript(first.error)) {
      return first;
    }

    const injected = await injectContentScript();
    if (!injected.ok) {
      return { ok: false, error: first.error, injectError: injected.error };
    }

    // The injected script registers its message listener synchronously, but the
    // page may still be settling. Two short tries, bounded, so the popup cannot
    // sit on a pending promise while nothing answers.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 180));
      const retry = await sendToTabOnce(message);
      if (retry.ok) {
        return retry;
      }
    }

    return {
      ok: false,
      error: 'İçerik betiği sayfaya yüklendi ama yanıt vermedi.',
      injectError: ''
    };
  }

  // Answers the one question the popup cannot answer from messages: did the
  // content script actually load in this tab? A tab that existed before an
  // extension reload has no script at all until it is injected; a script that
  // loaded but never answers is a different bug with a different cure.
  async function contentScriptState() {
    if (state.tabId === null || state.blocked || !chrome.scripting) {
      return 'unknown';
    }

    const probe = await settle(chrome.scripting.executeScript({
      target: { tabId: state.tabId },
      func: () => Boolean(globalThis.__dualsubContentReady)
    }), 1200);

    if (!probe.ok) {
      return 'unknown';
    }

    const rows = Array.isArray(probe.value) ? probe.value : [];
    return rows.some((row) => row && row.result) ? 'ready' : 'missing';
  }

  async function readActiveTab() {
    try {
      // On the player, the menu belongs to the tab it sits in.
      const tab = framed
        ? await chrome.tabs.getCurrent()
        : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
      state.tabId = tab && typeof tab.id === 'number' ? tab.id : null;
      state.tabUrl = (tab && tab.url) || '';
    } catch (error) {
      state.tabId = null;
      state.tabUrl = '';
    }
  }

  /* ---------- rendering ---------- */

  function hoverOpacity() {
    const value = Number(state.settings.hoverOpacity);
    return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : DEFAULTS.hoverOpacity;
  }

  function settingsPayload() {
    return {
      enabled: Boolean(state.settings.enabled),
      englishOn: Boolean(state.settings.englishOn),
      turkishOn: Boolean(state.settings.turkishOn),
      blurTurkish: Boolean(state.settings.blurTurkish),
      enColor: state.settings.enColor || DEFAULTS.enColor,
      trColor: state.settings.trColor || DEFAULTS.trColor,
      hoverColor: state.settings.hoverColor || DEFAULTS.hoverColor,
      hoverTextColor: state.settings.hoverTextColor || DEFAULTS.hoverTextColor,
      hoverOpacity: hoverOpacity(),
      bgOpacity: Number.isFinite(Number(state.settings.bgOpacity)) ? Number(state.settings.bgOpacity) : DEFAULTS.bgOpacity,
      textShadow: state.settings.textShadow || DEFAULTS.textShadow,
      fontSize: Number(state.settings.fontSize) || 100,
      position: state.settings.position || 'bottom',
      autoPause: Boolean(state.settings.autoPause),
    };
  }

  // Writes through chrome.storage.local directly, and immediately. The old code
  // waited 250 ms and then asked the service worker; closing the popup within
  // that window lost the change, so the page kept subtitles running while the
  // switch showed "off". Storage is also the one channel every frame sees via
  // storage.onChanged, even when a direct tab message fails.
  async function persistNow() {
    const payload = settingsPayload();
    const key = DS.constants.STORAGE_SETTINGS;

    try {
      const stored = await withTimeout(chrome.storage.local.get(key), 1200, null);
      const current = (stored && stored[key]) || {};
      await chrome.storage.local.set({ [key]: Object.assign({}, current, payload) });
      return true;
    } catch (error) {
      // Older/restricted contexts may not expose storage; the worker path is
      // still there as a fallback.
      const saved = await withTimeout(DS.messaging.saveSettings(payload), 3000, null);
      return Boolean(saved);
    }
  }

  async function loadStoredSettings() {
    const key = DS.constants.STORAGE_SETTINGS;

    try {
      const stored = await withTimeout(chrome.storage.local.get(key), 1200, null);
      const saved = stored && stored[key];
      if (saved && typeof saved === 'object') {
        return saved;
      }
    } catch (error) {
      // Fall through to the worker.
    }

    const fromWorker = await withTimeout(DS.messaging.getSettings(1600), 1800, null);
    return fromWorker && typeof fromWorker === 'object' ? fromWorker : null;
  }

  function applyLoadedSettings(loaded) {
    if (!loaded) {
      return;
    }

    for (const key of ['enabled', 'englishOn', 'turkishOn', 'blurTurkish', 'enColor', 'trColor', 'hoverColor', 'hoverTextColor', 'hoverOpacity', 'bgOpacity', 'textShadow', 'fontSize', 'position', 'autoPause', 'disabledSites']) {
      if (loaded[key] !== undefined) {
        state.settings[key] = loaded[key];
      }
    }
  }

  // After a change the popup verifies the page instead of assuming the command
  // took effect. A stale overlay or a failed message becomes visible as a real
  // status instead of a switch that lies.
  function scheduleVerify() {
    clearTimeout(verifyTimer);
    verifyTimer = setTimeout(() => {
      refreshPage().catch(() => {});
    }, 350);
  }

  function renderMaster() {
    const enabled = Boolean(state.settings.enabled);
    masterToggle.checked = enabled;
    stateBadge.textContent = enabled ? 'Açık' : 'Kapalı';
    stateBadge.classList.toggle('is-on', enabled);
    stateBadge.classList.toggle('is-off', !enabled);
  }

  function renderSupport() {
    supportBadge.className = 'badge';

    if (state.blocked) {
      supportBadge.textContent = 'Desteklenmiyor';
      supportBadge.classList.add('is-bad');
      return;
    }

    // "Still checking" is a real, short-lived state. A failed connection gets
    // its own label; it must never masquerade as an unfinished check.
    if (state.checking) {
      supportBadge.textContent = 'Kontrol ediliyor…';
      supportBadge.classList.add('is-muted');
      return;
    }

    if (!state.connected || !state.page) {
      supportBadge.textContent = 'Bağlantı yok';
      supportBadge.classList.add('is-bad');
      return;
    }

    const page = state.page;

    if (page.stage === 'shorts') {
      supportBadge.textContent = 'Shorts’ta kapalı';
      supportBadge.classList.add('is-off');
      return;
    }

    if (!page.enabled) {
      supportBadge.textContent = 'Eklenti kapalı';
      supportBadge.classList.add('is-off');
      return;
    }

    if (page.hasEnglishCues || page.hasTurkishCues) {
      supportBadge.textContent = 'Altyazı hazır';
      supportBadge.classList.add('is-on');
      return;
    }

    if (page.stage === 'error' || page.lastError) {
      supportBadge.textContent = 'Hata';
      supportBadge.classList.add('is-bad');
      return;
    }

    if (page.hasVideo) {
      supportBadge.textContent = 'Video hazır';
      supportBadge.classList.add('is-warn');
      return;
    }

    supportBadge.textContent = 'Video bekleniyor';
    supportBadge.classList.add('is-warn');
  }

  function renderMessage() {
    let text = 'Bu sekme kontrol ediliyor…';
    let isError = false;
    let showRetry = false;

    if (state.blocked) {
      text = 'Eklenti; opera://, chrome:// ve eklenti mağazası sayfalarında çalışamaz. Bir video sekmesinde deneyin.';
      isError = true;
    } else if (state.checking) {
      text = 'Sayfa durumu okunuyor…';
    } else if (!state.connected || !state.page) {
      // The reason is shown, not just "connection failed": "the script is not
      // there" and "the script is there but deaf" need different actions.
      const detail = state.connectionError || '';
      text = 'Sayfayla bağlantı kurulamadı. Sekmeyi bir kez yenilemek genelde çözer.' +
        (detail ? ' (' + detail + ')' : '');
      isError = true;
      showRetry = true;
    } else {
      const page = state.page;

      if (page.stage === 'shorts') {
        text = 'ÇiftSatır, YouTube Shorts videolarında çalışmaz.';
      } else if (!page.enabled) {
        text = 'Altyazı kapalı. Açmak için yukarıdaki ana anahtarı kullanın.';
      } else if (page.hasVideo) {
        const bits = [];
        if (page.hasEnglishCues) {
          bits.push('İngilizce altyazı hazır');
        }
        if (page.hasTurkishCues) {
          bits.push(page.autoTranslated ? 'Türkçe çeviri hazır' : 'Türkçe altyazı hazır');
        }

        if (bits.length) {
          bits.push(page.activeWords + ' tıklanabilir kelime');
          text = bits.join(' · ');
        } else if (page.refusedTrack) {
          text = 'Sayfadaki altyazı İngilizce veya Türkçe değil, bu yüzden gösterilmiyor. Kendi .srt/.vtt dosyanı videonun üzerine sürükleyebilirsin.';
        } else {
          text = 'Video bulundu, altyazı bekleniyor. Altyazıyı oynatıcıdan aç ya da .srt/.vtt dosyanı videonun üzerine sürükle.';
        }
      } else if (page.inFrame) {
        text = 'Bu çerçevede video yok. Altyazı, oynatıcının bulunduğu çerçevede gösterilir.';
      } else {
        const platform = platformName(state.tabUrl);
        text = platform
          ? platform + ' sayfasında video bekleniyor. Bir video açınca altyazı otomatik gelir.'
          : 'Bu sayfada henüz video görünmüyor. Videoyu başlat; oynatıcı altyazıyı veriyorsa satırlar kendiliğinden gelir. Altyazı yoksa .srt/.vtt dosyanı videonun üzerine sürükle.';
      }
    }

    pageMessage.textContent = text;
    pageMessage.classList.toggle('is-error', isError);

    if (recoveryRow) {
      recoveryRow.classList.toggle('is-hidden', !showRetry);
    }
  }

  // Compact "where is the pipeline" line. This is what answers "why does it
  // show nothing?" without opening devtools: platform, stage, which adaptor is
  // reading the subtitles, how many cues arrived, whether translation worked.
  function renderDiagnostics() {
    if (!diagLine) {
      return;
    }

    const page = state.page;
    if (state.blocked || !page) {
      diagLine.textContent = '';
      diagLine.classList.add('is-hidden');
      return;
    }

    const stage = String(page.stageText || '');
    const bits = [];
    if (page.platform) {
      bits.push(page.platform);
    }
    if (stage) {
      bits.push(stage);
    }
    if (page.adaptor) {
      bits.push('kaynak: ' + page.adaptor);
    }
    if (page.cueCount) {
      bits.push(page.cueCount + ' cue');
    }
    if (page.cueCount || page.adaptor) {
      bits.push(page.translated ? 'TR hazır' : 'TR bekleniyor');
    }

    const text = bits.join(' · ');
    diagLine.textContent = text;
    diagLine.classList.toggle('is-hidden', !text);
    diagLine.classList.toggle('is-error', page.stage === 'error' || Boolean(page.lastError));

    if (page.lastError) {
      diagLine.textContent = text + ' · hata: ' + page.lastError +
        (page.errorStage ? ' (' + page.errorStage + ')' : '');
    }
  }

  function renderSettings() {
    const enabled = Boolean(state.settings.enabled);
    const blocked = Boolean(state.blocked);

    // The switches show what is actually in effect. With the master switch off
    // they are off too, even though the saved per-language preference (which is
    // restored when the master comes back on) is still true. The old popup
    // showed EN/TR as "on" while the extension was closed, which is the exact
    // contradiction reported.
    englishToggle.checked = enabled && state.settings.englishOn !== false;
    turkishToggle.checked = enabled && state.settings.turkishOn !== false;

    const size = Math.min(180, Math.max(70, Number(state.settings.fontSize) || 100));
    sizeRange.value = String(size);
    sizeValue.textContent = size + '%';

    for (const button of positionGroup.querySelectorAll('[data-position]')) {
      const active = button.dataset.position === (state.settings.position || 'bottom');
      button.setAttribute('aria-pressed', String(active));
    }

    // Preferences are global and persist even when this page has no video or is
    // not reachable, so they are only disabled when the master switch is off or
    // the page is a browser-internal page.
    const disabled = blocked || !enabled;
    englishToggle.disabled = disabled;
    turkishToggle.disabled = disabled;
    if (blurToggle) {
      blurToggle.checked = Boolean(state.settings.blurTurkish);
      blurToggle.disabled = disabled || state.settings.turkishOn === false;
    }
    sizeRange.disabled = disabled;
    for (const button of positionGroup.querySelectorAll('[data-position]')) {
      button.disabled = disabled;
    }

    if (enColorInput) {
      enColorInput.value = state.settings.enColor || DEFAULTS.enColor;
      enColorInput.disabled = disabled;
    }
    if (trColorInput) {
      trColorInput.value = state.settings.trColor || DEFAULTS.trColor;
      trColorInput.disabled = disabled;
    }
    if (hoverColorInput) {
      hoverColorInput.value = state.settings.hoverColor || DEFAULTS.hoverColor;
      hoverColorInput.disabled = disabled;
    }
    if (hoverTextColorInput) {
      hoverTextColorInput.value = state.settings.hoverTextColor || DEFAULTS.hoverTextColor;
      hoverTextColorInput.disabled = disabled;
    }
    if (hoverOpacityRange && hoverOpacityValue) {
      const opacity = hoverOpacity();
      hoverOpacityRange.value = String(opacity);
      hoverOpacityValue.textContent = opacity === 0 ? 'Kutu yok' : opacity + '%';
      hoverOpacityRange.disabled = disabled;
    }
    if (bgOpacityRange && bgOpacityValue) {
      const opacity = Number.isFinite(Number(state.settings.bgOpacity))
        ? Math.min(100, Math.max(0, Number(state.settings.bgOpacity)))
        : DEFAULTS.bgOpacity;
      bgOpacityRange.value = String(opacity);
      bgOpacityValue.textContent = opacity === 0 ? 'Kapalı (0%)' : opacity + '%';
      bgOpacityRange.disabled = disabled;
    }
    if (shadowGroup) {
      const currentShadow = state.settings.textShadow || DEFAULTS.textShadow;
      for (const button of shadowGroup.querySelectorAll('[data-shadow]')) {
        button.setAttribute('aria-pressed', String(button.dataset.shadow === currentShadow));
        button.disabled = disabled;
      }
    }
    if (resetStyleButton) {
      resetStyleButton.disabled = disabled;
    }

    subtitleCard.classList.toggle('is-dim', !enabled);
    subtitleCard.classList.toggle('is-hidden', blocked);

    if (blocked) {
      subtitleHint.classList.add('is-hidden');
    } else if (!enabled) {
      subtitleHint.textContent = 'Altyazı kapalı. Açmak için yukarıdaki ana anahtarı kullanın.';
      subtitleHint.classList.remove('is-hidden');
    } else if (!state.connected) {
      subtitleHint.textContent = 'Bu sekmeye bağlanılamadı. Ayarlar yine de kaydedilir; sayfayı yenileyip “Yeniden dene”ye basın.';
      subtitleHint.classList.remove('is-hidden');
    } else {
      const page = state.page || {};
      const hints = [];

      if (!page.hasVideo) {
        hints.push('Bu sayfada henüz video yok.');
      } else {
        if (state.settings.englishOn !== false && !page.hasEnglishCues && !page.hasTurkishCues) {
          hints.push('Bu videoda İngilizce altyazı kaynağı bulunamadı.');
        }
        if (state.settings.turkishOn !== false && page.hasEnglishCues && !page.hasTurkishCues) {
          hints.push('Türkçe altyazı yok; satır çevirisi henüz hazır değil.');
        }
        if (state.settings.englishOn === false && !page.hasTurkishCues) {
          hints.push('İngilizce satır kapalı ve Türkçe kaynak yok; gösterilecek satır kalmadı.');
        }
      }

      if (hints.length) {
        subtitleHint.textContent = hints.join(' ');
        subtitleHint.classList.remove('is-hidden');
      } else {
        subtitleHint.classList.add('is-hidden');
      }
    }

  }

  function renderKey(hasKey) {
    keyStatus.textContent = hasKey ? 'kayıtlı' : 'yok';
    keyStatus.classList.toggle('is-set', Boolean(hasKey));
    clearKeyButton.disabled = !hasKey;
  }

  function renderAll() {
    renderMaster();
    renderSupport();
    renderMessage();
    renderDiagnostics();
    renderSettings();
    renderPreview();
    renderExtras();
  }

  function siteHost() {
    return (state.page && state.page.siteHost) || '';
  }

  function renderExtras() {
    $('autoPauseToggle').checked = Boolean(state.settings.autoPause);
    const host = siteHost();
    const off = state.settings.disabledSites || [];
    $('siteRow').hidden = !host;
    $('siteRow').title = host;
    $('siteToggle').checked = !off.includes(host);
  }

  /* ---------- page state ---------- */

  // One probe at a time. The popup used to start a new probe from several
  // places (boot, every setting change, the verify timer); an older probe that
  // never got an answer kept `checking` true forever, so the badge stayed on
  // "Kontrol ediliyor…" while the message underneath already said the page was
  // unreachable. That contradictory pair is exactly what the user saw.
  async function refreshPage(options) {
    const opts = options || {};

    if (state.refreshPromise) {
      state.refreshQueued = true;
      return state.refreshPromise;
    }

    // "Checking" is only shown when there is no answer yet, or when the user
    // pressed a button and expects feedback. Background verifies update quietly.
    if (!state.probed || opts.userInitiated) {
      state.checking = true;
    }

    state.injectError = '';
    if (opts.userInitiated) {
      state.connectionError = '';
    }
    renderAll();

    state.refreshPromise = (async () => {
      try {
        await probePage();
      } catch (error) {
        // Every failure path ends here, so the popup always leaves "checking".
        state.connected = false;
        state.page = null;
        state.supported = false;
        state.connectionError = errorText(error) || 'Sayfa durumu okunamadı.';
      } finally {
        state.probed = true;
        state.checking = false;
        state.refreshPromise = null;
        renderAll();

        if (state.refreshQueued) {
          state.refreshQueued = false;
          setTimeout(() => {
            refreshPage().catch(() => {});
          }, 0);
        }
      }
    })();

    return state.refreshPromise;
  }

  async function probePage() {
    await readActiveTab();
    state.blocked = isBlockedPage(state.tabUrl);

    if (state.tabId === null) {
      state.connected = false;
      state.connectionError = 'Etkin sekme bulunamadı.';
      state.page = null;
      state.supported = false;
      return;
    }

    if (state.blocked) {
      state.connected = false;
      state.connectionError = '';
      state.page = null;
      state.supported = false;
      return;
    }

    // A message, an injection and two retries all have their own small limits;
    // this is the ceiling for all of them together. Nothing here may exceed it,
    // so the popup always reaches a final state.
    const attempt = await settle(sendToTab({ type: 'get-state' }), 7000);
    const result = attempt.ok
      ? attempt.value
      : { ok: false, error: attempt.error, timeout: true };

    if (!result || !result.ok) {
      // sendToTab already tried to inject the content script into a tab that
      // predates the extension install. If it still fails, that reason is the
      // only thing that helps the user, so it is kept for the message.
      state.injectError = (result && (result.injectError || result.error)) || '';
      state.connected = false;
      state.page = null;
      state.supported = false;

      const scriptState = await contentScriptState();
      if (scriptState === 'missing') {
        state.connectionError = 'İçerik betiği bu sayfaya yüklenemedi. "Sekmeyi yenile" düğmesini kullanın.';
      } else if (scriptState === 'ready') {
        state.connectionError = 'İçerik betiği yüklü ama yanıt vermiyor. "Sekmeyi yenile" düğmesini kullanın.';
      } else {
        state.connectionError = state.injectError || 'İçerik betiği yanıt vermedi.';
      }

      state.blocked = state.blocked || /cannot access|not allowed/i.test((result && result.error) || '');
      return;
    }

    state.page = result.response;
    state.connected = true;
    state.connectionError = '';

    const platform = platformName(state.tabUrl);
    state.supported = Boolean(
      state.page.hasVideo ||
      state.page.hasEnglishCues ||
      state.page.hasTurkishCues ||
      state.page.activeWords ||
      platform
    );

    // The live page is the source of truth for font size and position, because
    // those have an immediate visual effect on the overlay. It is NOT the source
    // of truth for englishOn/turkishOn: those are saved preferences, and the
    // old code overwrote them with "is a cue visible right now", so a track
    // that had not loaded yet silently turned the switch off.
    if (Number.isFinite(Number(state.page.fontSize))) {
      state.settings.fontSize = Number(state.page.fontSize);
    }
    if (state.page.position) {
      state.settings.position = state.page.position;
    }
    if (typeof state.page.enabled === 'boolean' && state.page.settingsLoaded) {
      state.settings.enabled = state.page.enabled;
    }
  }

  function applyPatch(patch, opts) {
    // The switch and the target state must react immediately; only talking to
    // the page and saving are queued, so a fast second click cannot overtake
    // the first one.
    Object.assign(state.settings, patch);
    renderAll();

    const options = opts || {};
    return enqueue(async () => {
      if (state.supported && !state.blocked && state.tabId !== null) {
        const result = await sendToTab({ type: 'apply-settings', patch: patch });
        if (result.ok && result.response) {
          state.page = result.response;
          renderSupport();
          renderMessage();
        }
      }

      if (options.save !== false) {
        await persistNow();
        scheduleVerify();
      }
    });
  }

  /* ---------- open the learning site ---------- */

  async function openLearningSite() {
    try {
      await chrome.tabs.create({ url: DS.constants.SITE_ORIGIN + '/#anasayfa' });
      window.close();
    } catch (error) {
      toast('ÇiftSatır açılamadı. ' + errorText(error), true);
    }
  }

  /* ---------- diagnostics ---------- */

  async function runDiagnose() {
    diagnoseOut.classList.remove('is-hidden');
    diagnoseOut.textContent = 'İnceleniyor…';

    const result = await sendToTab({ type: 'diagnose' });
    if (!result.ok) {
      diagnoseOut.textContent = 'Bu sekmede içerik betiği yok: ' + (result.error || 'bilinmeyen hata');
      return;
    }

    const report = result.response;
    const lines = [
      'sayfa: ' + report.url,
      'çerçeve: ' + report.frame + (report.frame === 'child' ? '  (oynatıcı başka çerçevede olabilir)' : ''),
      'video sayısı: ' + report.videos,
      'text track sayısı: ' + report.textTracks,
      'yakalanan altyazı dosyası: ' + report.capturedTracks,
      'İngilizce cue: ' + report.englishCues,
      'Türkçe cue: ' + report.turkishCues,
      'reddedilen dosya: ' + (report.refusedTrack || 'yok'),
      'adaptörler: ' + (report.adaptors || []).join(', ')
    ];

    if (report.iframes && report.iframes.length) {
      lines.push('iframe adresleri:');
      for (const src of report.iframes) {
        lines.push('  ' + src);
      }
    }

    lines.push('');
    if (!report.videos) {
      lines.push('SONUÇ: Bu çerçevede video yok. Oynatıcı yukarıdaki iframe');
      lines.push('adreslerinden birinde olabilir; oynatıcıyı başlatıp tekrar incele.');
      lines.push('Ya da altyazı dosyasını videonun üzerine elle sürükle.');
    } else if (report.englishCues || report.turkishCues) {
      lines.push('SONUÇ: Altyazı bulundu, çalışıyor olmalı.');
    } else if (report.capturedTracks) {
      lines.push('SONUÇ: ' + report.capturedTracks + ' altyazı dosyası yakalandı ama hiçbiri');
      lines.push('İngilizce veya Türkçe değil. Kendi .srt dosyanı sürükleyebilirsin.');
    } else {
      lines.push('SONUÇ: Altyazı hiç yakalanmadı. Oynatıcı altyazıyı videoya gömüyor');
      lines.push('olabilir; .srt dosyasını videonun üzerine sürükleyerek kullanabilirsin.');
    }

    diagnoseOut.textContent = lines.join('\n');
  }

  /* ---------- service worker ---------- */

  async function checkServiceWorker() {
    const pong = await DS.messaging.ping();

    if (pong && pong.ok) {
      swStatus.textContent = 'Arka plan servisi çalışıyor (v' + pong.version + ')';
      swStatus.classList.add('is-ok');
      swStatus.classList.remove('is-bad');
      return;
    }

    const detail = DS.messaging.getLastError();
    swStatus.textContent = 'Arka plan servisi yanıt vermiyor' +
      (detail ? ': ' + detail : '.') +
      ' opera://extensions sayfasından eklentiyi yenileyin.';
    swStatus.classList.add('is-bad');
    swStatus.classList.remove('is-ok');
  }

  /* ---------- events ---------- */

  masterToggle.addEventListener('change', () => {
    const value = masterToggle.checked;
    state.settings.enabled = value;
    renderAll();

    enqueue(async () => {
      if (state.supported && !state.blocked && state.tabId !== null) {
        const result = await sendToTab({ type: 'set-enabled', value: value });
        if (result.ok && result.response) {
          state.page = result.response;
          renderSupport();
          renderMessage();
        }
      }

      await persistNow();
      scheduleVerify();
    });
  });

  englishToggle.addEventListener('change', () => {
    applyPatch({ englishOn: englishToggle.checked });
  });

  turkishToggle.addEventListener('change', () => {
    applyPatch({ turkishOn: turkishToggle.checked });
  });

  if (blurToggle) {
    blurToggle.addEventListener('change', () => {
      applyPatch({ blurTurkish: blurToggle.checked });
    });
  }

  sizeRange.addEventListener('input', () => {
    const size = Math.min(180, Math.max(70, Number(sizeRange.value) || 100));
    state.settings.fontSize = size;
    sizeValue.textContent = size + '%';
    if (englishToggle.disabled) {
      return;
    }
    clearTimeout(liveTimer);
    liveTimer = setTimeout(() => {
      if (state.supported && !state.blocked && state.tabId !== null) {
        sendToTab({ type: 'apply-settings', patch: { fontSize: size } });
      }
    }, 70);
  });

  sizeRange.addEventListener('change', async () => {
    await persistNow();
    scheduleVerify();
  });

  positionGroup.addEventListener('click', (event) => {
    const button = event.target.closest('[data-position]');
    if (!button || button.disabled) {
      return;
    }
    applyPatch({ position: button.dataset.position });
  });

  function sendLivePatch(patch) {
    if (englishToggle.disabled) {
      return;
    }
    clearTimeout(liveTimer);
    liveTimer = setTimeout(() => {
      if (state.supported && !state.blocked && state.tabId !== null) {
        sendToTab({ type: 'apply-settings', patch: patch });
      }
    }, 60);
  }

  if (enColorInput) {
    enColorInput.addEventListener('input', () => {
      state.settings.enColor = enColorInput.value;
      sendLivePatch({ enColor: enColorInput.value });
    });
    enColorInput.addEventListener('change', () => {
      applyPatch({ enColor: enColorInput.value });
    });
  }

  if (trColorInput) {
    trColorInput.addEventListener('input', () => {
      state.settings.trColor = trColorInput.value;
      sendLivePatch({ trColor: trColorInput.value });
    });
    trColorInput.addEventListener('change', () => {
      applyPatch({ trColor: trColorInput.value });
    });
  }

  if (hoverColorInput) {
    hoverColorInput.addEventListener('input', () => {
      state.settings.hoverColor = hoverColorInput.value;
      sendLivePatch({ hoverColor: hoverColorInput.value });
    });
    hoverColorInput.addEventListener('change', () => {
      applyPatch({ hoverColor: hoverColorInput.value });
    });
  }

  if (hoverTextColorInput) {
    hoverTextColorInput.addEventListener('input', () => {
      state.settings.hoverTextColor = hoverTextColorInput.value;
      sendLivePatch({ hoverTextColor: hoverTextColorInput.value });
    });
    hoverTextColorInput.addEventListener('change', () => {
      applyPatch({ hoverTextColor: hoverTextColorInput.value });
    });
  }

  if (hoverOpacityRange && hoverOpacityValue) {
    hoverOpacityRange.addEventListener('input', () => {
      state.settings.hoverOpacity = Number(hoverOpacityRange.value);
      const opacity = hoverOpacity();
      hoverOpacityValue.textContent = opacity === 0 ? 'Kutu yok' : opacity + '%';
      sendLivePatch({ hoverOpacity: opacity });
    });
    hoverOpacityRange.addEventListener('change', async () => {
      await persistNow();
      scheduleVerify();
    });
  }

  if (bgOpacityRange && bgOpacityValue) {
    bgOpacityRange.addEventListener('input', () => {
      const opacity = Math.min(100, Math.max(0, Number(bgOpacityRange.value) || 0));
      state.settings.bgOpacity = opacity;
      bgOpacityValue.textContent = opacity === 0 ? 'Kapalı (0%)' : opacity + '%';
      sendLivePatch({ bgOpacity: opacity });
    });
    bgOpacityRange.addEventListener('change', async () => {
      await persistNow();
      scheduleVerify();
    });
  }

  if (shadowGroup) {
    shadowGroup.addEventListener('click', (event) => {
      const button = event.target.closest('[data-shadow]');
      if (!button || button.disabled) {
        return;
      }
      applyPatch({ textShadow: button.dataset.shadow });
    });
  }

  if (resetStyleButton) {
    resetStyleButton.addEventListener('click', () => {
      applyPatch({
        enColor: DEFAULTS.enColor,
        trColor: DEFAULTS.trColor,
        hoverColor: DEFAULTS.hoverColor,
        hoverTextColor: DEFAULTS.hoverTextColor,
        hoverOpacity: DEFAULTS.hoverOpacity,
        bgOpacity: DEFAULTS.bgOpacity,
        textShadow: DEFAULTS.textShadow,
        fontSize: DEFAULTS.fontSize,
        position: DEFAULTS.position
      });
      toast('Altyazı görünümü varsayılana sıfırlandı.');
    });
  }

  // The sample is local to the popup. It follows the form controls without
  // requesting a video, translation or a connection to the active tab.
  const preview = $('preview');
  const sampleEn = $('sampleEn');
  const sampleTr = $('sampleTr');

  function renderPreview() {
    const style = document.documentElement.style;
    style.setProperty('--en', enColorInput.value);
    style.setProperty('--tr', trColorInput.value);
    style.setProperty('--hover', hoverColorInput.value);
    style.setProperty('--hover-text', hoverTextColorInput.value);
    style.setProperty('--hover-opacity', hoverOpacityRange.value + '%');
    style.setProperty('--opacity', bgOpacityRange.value / 100);
    style.setProperty('--size', sizeRange.value / 100);
    for (const range of [sizeRange, bgOpacityRange, hoverOpacityRange]) {
      const progress = (range.value - range.min) / (range.max - range.min);
      range.style.setProperty('--progress', progress * 100 + '%');
    }
    preview.dataset.position = state.settings.position;
    preview.dataset.shadow = state.settings.textShadow;
    sampleEn.hidden = !englishToggle.checked;
    sampleTr.hidden = !turkishToggle.checked;
    sampleTr.classList.toggle('blurred', blurToggle.checked);
  }

  for (const input of [sizeRange, enColorInput, trColorInput, hoverColorInput, hoverTextColorInput, hoverOpacityRange, bgOpacityRange]) {
    input.addEventListener('input', renderPreview);
  }

  const home = $('home');
  const views = [$('styleDetails'), helpBody, $('savedWords')];
  function showPanel(panel, focus) {
    home.hidden = Boolean(panel);
    preview.hidden = !!panel && panel !== views[0];
    preview.classList.toggle('show-hover', panel === views[0]);
    for (const view of views) view.hidden = view !== panel;
    window.scrollTo(0, 0);
    focus.focus({ preventScroll: true });
  }

  for (const button of [$('styleButton'), helpToggle, $('savedButton')]) {
    const panel = $(button.getAttribute('aria-controls'));
    const back = panel.querySelector('.back');
    button.addEventListener('click', () => showPanel(panel, back));
    back.addEventListener('click', () => showPanel(null, button));
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && framed && !home.hidden) tellPlayer({ dualsubMenu: 'close' });
    if (event.key !== 'Escape' || !home.hidden) return;
    event.preventDefault();
    const panel = views.find((view) => !view.hidden);
    panel.querySelector('.back').click();
  });

  diagnoseButton.addEventListener('click', runDiagnose);

  if (retryButton) {
    retryButton.addEventListener('click', () => {
      refreshPage({ userInitiated: true }).catch(() => {});
    });
  }

  if (reloadButton) {
    reloadButton.addEventListener('click', async () => {
      if (state.tabId === null) {
        return;
      }
      try {
        // Reloading does not need the "tabs" permission, and it is the one
        // action that always gives the page a fresh content script.
        await chrome.tabs.reload(state.tabId);
        window.close();
      } catch (error) {
        toast('Sekme yenilenemedi: ' + errorText(error), true);
      }
    });
  }

  async function showAccount() {
    const info=await DS.messaging.send({type:'account-status'},12000);
    const transfer=$('guestImport');
    $('accountRow').hidden=false;
    $('accountName').textContent=!info?'Hesap bağlantısı yok':!info.name?'Misafir · Bu tarayıcı':info.name+(info.pending?' · '+info.pending+' bekliyor':'');
    transfer.hidden=!info?.id || !info.guestCount;
    if (info?.pending) $('accountName').title='Bekleyen kelimeleri eşitlemek için ÇiftSatır’ı aç.';
    transfer.onclick=async()=>{
      const question=info.guestCount+' misafir kelimesi '+info.name+' hesabına eklensin mi?';
      // Chrome blocks confirm() in a cross-site frame, so there a second press confirms.
      if(framed){
        if(transfer.dataset.sure!=='1'){transfer.dataset.sure='1';transfer.textContent=question+' Onayla';return;}
      }else if(!confirm(question))return;
      transfer.disabled=true;
      const result=await DS.messaging.send({type:'account-import',id:info.id},14000);
      transfer.disabled=false;
      if(result?.ok)openLearningSite();
      else toast('Aktarım yapılamadı. Hesabını kontrol et.',true);
    };
  }
  showAccount().catch(()=>{});

  $('autoPauseToggle').addEventListener('change', () => {
    applyPatch({ autoPause: $('autoPauseToggle').checked });
  });

  // Saved apart from the other settings: persistNow() writes only what the
  // switches show, and this list belongs to every site.
  $('siteToggle').addEventListener('change', () => {
    const host = siteHost();
    if (!host) return;
    const on = $('siteToggle').checked;
    enqueue(async () => {
      const key = DS.constants.STORAGE_SETTINGS;
      const current = (await chrome.storage.local.get(key))[key] || {};
      const others = (current.disabledSites || []).filter((item) => item !== host);
      const disabledSites = on ? others : others.concat(host);
      state.settings.disabledSites = disabledSites;
      await chrome.storage.local.set({ [key]: Object.assign({}, current, { disabledSites: disabledSites }) });
      renderAll();
      // Storage reaches every frame; this only refreshes what the popup shows.
      scheduleVerify();
    });
  });

  $('transcriptButton').addEventListener('click', async () => {
    const result = await sendToTab({ type: 'toggle-transcript' });
    if (result.ok && result.response && result.response.open) {
      if (framed) tellPlayer({ dualsubMenu: 'close' });
      else window.close();
    } else if (!result.ok || !result.response) {
      toast('Döküm açılamadı. Sekmeyi yenileyip tekrar deneyin.', true);
    } else {
      toast('Döküm için altyazısı açık bir video gerekiyor. Açıksa kapatıldı.');
    }
  });

  // The saved words with their meanings and the line they came from.
  const SAVED_LIMIT = 100;
  let savedWords = null;
  let savedOwner = null;

  async function showSaved() {
    const words = await DS.messaging.send({ type: 'list-starred' }, 10000);
    savedWords = Array.isArray(words) ? words : null;
    // Removing names the account the list was read from, so a list left open
    // across a sign-out cannot delete from someone else.
    const active = await chrome.storage.local.get('cs:active');
    savedOwner = (active && active['cs:active'] && active['cs:active'].id) || null;
    renderSaved();
  }

  async function removeSaved(word, button) {
    if (!button.dataset.sure) {
      button.dataset.sure = '1';
      button.textContent = 'Emin misin?';
      return;
    }
    button.disabled = true;
    const result = await DS.messaging.send({ type: 'remove-starred', word: word, owner: savedOwner }, 15000);
    if (!result || !result.removed) {
      toast('Kelime silinemedi. Pencereyi kapatıp yeniden açın.', true);
    }
    await showSaved();
  }

  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type: type + ';charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  function renderSaved() {
    const words = savedWords;
    const list = $('savedList');
    list.textContent = '';
    const line = (tag, className, text) => {
      const element = document.createElement(tag);
      element.className = className;
      element.textContent = text;
      return element;
    };
    $('exportTsv').disabled = $('exportJson').disabled = !(words && words.length);
    if (!Array.isArray(words) || !words.length) {
      $('savedCount').textContent = '';
      list.appendChild(line('li', 'saved-empty', Array.isArray(words)
        ? 'Henüz kelime yok. Altyazıda bir kelimeye tıkla, sonra ☆ düğmesine bas.'
        : 'Kelimeler alınamadı. Pencereyi kapatıp yeniden aç.'));
      return;
    }
    $('savedCount').textContent = String(words.length);
    const found = DS.wordExport.select(words, $('savedSearch').value, $('savedSort').value);
    if (!found.length) {
      list.appendChild(line('li', 'saved-empty', 'Aramaya uyan kelime yok.'));
    }
    for (const [index, item] of found.slice(0, SAVED_LIMIT).entries()) {
      const row = document.createElement('li');
      row.style.setProperty('--order', index);
      const word = line('strong', '', item.word);
      word.lang = 'en';
      const head = line('div', 'saved-head', '');
      const remove = line('button', 'saved-remove', 'Sil');
      remove.type = 'button';
      remove.setAttribute('aria-label', item.word + ' kelimesini sil');
      remove.addEventListener('click', () => removeSaved(item.word, remove));
      head.append(word, remove);
      row.append(head, line('span', '', (item.meanings || []).join(', ') || 'Anlam kaydedilmemiş'));
      const sentence = item.source && item.source.sentence;
      if (sentence) {
        const quote = line('small', '', sentence);
        quote.lang = 'en';
        row.append(quote);
      }
      list.appendChild(row);
    }
    if (found.length > SAVED_LIMIT) {
      list.appendChild(line('li', 'saved-empty', SAVED_LIMIT + ' kelime gösteriliyor. Diğerleri için arama yapın; indirilen dosyada hepsi var.'));
    }
  }
  $('savedSearch').addEventListener('input', renderSaved);
  $('savedSort').addEventListener('change', renderSaved);
  $('exportTsv').addEventListener('click', () => {
    download('ciftsatir-kelimeler.tsv', DS.wordExport.toTsv(savedWords), 'text/tab-separated-values');
  });
  $('exportJson').addEventListener('click', () => {
    download('ciftsatir-kelimeler.json', DS.wordExport.toJson(savedWords), 'application/json');
  });
  showSaved().catch(() => {});
  $('openSite').addEventListener('click', openLearningSite);

  saveKeyButton.addEventListener('click', async () => {
    const key = apiKeyInput.value.trim();
    if (!key) {
      toast('Anahtar boş. Silmek için "Anahtarı sil" bağlantısını kullanın.', true);
      return;
    }

    saveKeyButton.disabled = true;
    const result = await DS.messaging.send({ type: 'set-api-key', key: key }, 15000);
    saveKeyButton.disabled = false;

    if (!result) {
      toast('Anahtar kaydedilemedi: ' + (DS.messaging.getLastError() || 'arka plan servisi yanıt vermedi'), true);
      return;
    }

    renderKey(Boolean(result.hasClaudeKey));
    apiKeyInput.value = '';
    toast('Anahtar kaydedildi. Ücretsiz kaynaklar yine öncelikli.');
  });

  clearKeyButton.addEventListener('click', async () => {
    const result = await DS.messaging.send({ type: 'set-api-key', key: '' }, 10000);
    if (!result) {
      toast('Anahtar silinemedi: ' + (DS.messaging.getLastError() || 'yanıt yok'), true);
      return;
    }
    renderKey(false);
    toast('Anahtar silindi.');
  });

  clearCacheButton.addEventListener('click', async () => {
    clearCacheButton.disabled = true;
    const result = await DS.messaging.send({ type: 'clear-cache' }, 15000);
    clearCacheButton.disabled = false;

    if (!result) {
      toast('Önbellek temizlenemedi: ' + (DS.messaging.getLastError() || 'yanıt yok'), true);
      return;
    }

    toast('Önbellek temizlendi: ' + (result.words || 0) + ' kelime, ' + (result.sentences || 0) + ' cümle. Kayıtlı kelimeler korundu.');
  });

  // Settings changed in another tab (or by the site bridge) should be visible
  // here without reopening the popup.
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') {
        return;
      }
      const settingKey = DS.constants && DS.constants.STORAGE_SETTINGS;
      const change = settingKey && changes[settingKey];
      if (!change || !change.newValue) {
        return;
      }

      const next = change.newValue;
      for (const key of ['enabled', 'englishOn', 'turkishOn', 'blurTurkish', 'enColor', 'trColor', 'hoverColor', 'hoverTextColor', 'hoverOpacity', 'bgOpacity', 'textShadow', 'fontSize', 'position', 'autoPause', 'disabledSites']) {
        if (Object.prototype.hasOwnProperty.call(next, key)) {
          state.settings[key] = next[key];
        }
      }
      renderAll();
    });
  } catch (error) {
    // Without the listener the popup still works for this session.
  }

  /* ---------- boot ---------- */

  (async () => {
    await readActiveTab();
    state.blocked = isBlockedPage(state.tabUrl);

    const loaded = await loadStoredSettings();
    if (loaded) {
      applyLoadedSettings(loaded);
      renderKey(Boolean(loaded.hasClaudeKey));
    } else {
      renderKey(false);
    }

    renderAll();
    await refreshPage();
    await checkServiceWorker();
  })();
});
