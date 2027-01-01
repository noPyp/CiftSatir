(function (global) {
  'use strict';

  const DS = (global.DualSub = global.DualSub || {});

  // The popup can re-inject these files when a tab was already open before the
  // extension was installed or reloaded (Chrome does not retrofit content
  // scripts into existing tabs). Running the whole chain again must not create a
  // second overlay, a second keyboard handler or duplicate messages, so the
  // entry point is guarded on the shared namespace.
  if (DS.contentInstalled) {
    return;
  }
  DS.contentInstalled = true;

  // Readiness marker for the popup. It is set synchronously, before any await,
  // so the popup can tell "the script never ran" apart from "the script ran but
  // has not answered yet" when a tab was opened before an extension reload.
  global.__dualsubContentReady = true;

  const { EN, TR } = DS.constants;
  const youtube = DS.adaptors.youtube.isYouTube() ? DS.adaptors.youtube : null;
  let youtubeKey = youtube && youtube.videoKey();

  // Short clip sites are treated like Shorts: nothing starts there.
  const clipSite = DS.logoRules.siteKind(location.hostname) === 'clip';

  function onShorts() {
    return clipSite || (youtube && youtubeKey === null);
  }

  const state = {
    enabled: true,
    turkishOn: true,
    englishOn: true,
    blurTurkish: false,
    enColor: '#faf9f5',
    trColor: '#fff0b8',
    hoverColor: '#ffd23f',
    hoverTextColor: '#ffffff',
    hoverOpacity: 35,
    bgOpacity: 58,
    textShadow: 'soft',
    hideNativeSubtitles: true,
    fontSize: 100,
    position: 'bottom',
    // The dragged place, as a share of the picture (position === 'custom').
    posX: 0.5,
    posY: 0.9,
    starredKeys: new Set(),
    lastClickedSpan: null,
    pausedByPanel: false,
    autoPause: false,
    disabledSites: [],
    activeVideo: null,
    attachedVideos: new Set(),
    overlayByVideo: new WeakMap(),
    storeByVideo: new WeakMap(),
    detachByVideo: new WeakMap(),
    adaptorIdByVideo: new WeakMap(),
    resizeObservers: new Map(),
    observer: null,
    initialized: false,
    settingsLoaded: false,
    settingsTouchedAt: 0,
    pipelineRunning: false,
    scanTimer: 0,
    dropZone: null,
    lastError: '',
    lastRefused: '',
    capturedCount: 0,
    // A player can fetch its .vtt before this script has found/bound the
    // <video>. The capture layer dedupes by URL and will not send it again, so
    // "no store yet" used to mean those subtitles were lost for the whole
    // session. Payloads are held briefly and replayed once a store exists.
    pendingCaptures: [],
    // Every subtitle URL this store has used. A player that switches episode can
    // finish an in-flight request for the *previous* file after the new one has
    // already arrived; that late response must not put the old lines back.
    captureUrlsByStore: new WeakMap(),
    captureLastUrlByStore: new WeakMap(),
    // Line translation for English-only videos.
    autoTrByStore: new WeakMap(),
    autoTranslations: new Map(),
    // Per-text in-flight tracking + bounded concurrency per store. Blocking an
    // entire store on one in-flight request caused fast live sentences to be
    // dropped while the previous sentence was still translating, leaving the
    // Turkish line empty.
    inFlightTranslations: new Set(),
    inFlightCountByStore: new WeakMap(),
    failedTranslationAt: new Map(),
    lastTranslateAt: 0,
    translationError: '',
    // Diagnostics: one small record of "where the pipeline currently is".
    // Deliberately last-write-wins and deduplicated, so it never grows and the
    // console never fills with a repeating line every frame.
    debug: false,
    diag: {
      stage: 'idle',
      platform: '',
      adaptor: '',
      cueCount: 0,
      translated: false,
      error: '',
      errorStage: '',
      at: 0
    }
  };

  const loggedSignatures = new Set();

  function logOnce(signature, message) {
    if (!state.debug || loggedSignatures.has(signature)) {
      return;
    }
    loggedSignatures.add(signature);
    try {
      console.log('[ÇiftSatır] ' + message);
    } catch (error) {
      // Logging must never break the pipeline.
    }
  }

  // Records pipeline progress. `stage` is the machine-readable name used by the
  // popup, `message` the human explanation printed once in the console.
  function setStage(stage, extra) {
    const patch = extra || {};
    const next = {
      stage: stage,
      platform: patch.platform !== undefined ? patch.platform : state.diag.platform,
      adaptor: patch.adaptor !== undefined ? patch.adaptor : state.diag.adaptor,
      cueCount: patch.cueCount !== undefined ? patch.cueCount : state.diag.cueCount,
      translated: patch.translated !== undefined ? patch.translated : state.diag.translated,
      error: patch.error !== undefined ? patch.error : '',
      errorStage: patch.error !== undefined ? stage : '',
      at: Date.now()
    };

    state.diag = next;

    if (patch.error) {
      state.lastError = String(patch.error);
    }

    logOnce(
      'stage:' + stage + ':' + next.adaptor + ':' + (patch.error || ''),
      messageForStage(stage, next)
    );
  }

  const STAGE_TEXT = {
    idle: 'video aranıyor',
    video: 'video bulundu',
    'waiting-subtitle': 'altyazı kaynağı bekleniyor',
    'source-attached': 'altyazı kaynağı bağlandı',
    active: 'altyazı aktif',
    unsupported: 'bu oynatıcı henüz desteklenmiyor',
    shorts: 'kısa videolarda devre dışı',
    disabled: 'eklenti kapalı',
    error: 'hata'
  };

  function messageForStage(stage, diag) {
    const base = STAGE_TEXT[stage] || stage;
    const bits = ['aşama: ' + base];
    if (diag.platform) {
      bits.push('platform: ' + diag.platform);
    }
    if (diag.adaptor) {
      bits.push('kaynak: ' + diag.adaptor);
    }
    if (diag.cueCount) {
      bits.push('cue: ' + diag.cueCount);
    }
    if (stage === 'active') {
      bits.push('çeviri: ' + (diag.translated ? 'var' : 'yok (EN gösteriliyor)'));
    }
    if (diag.error) {
      bits.push('hata: ' + diag.error);
    }
    return bits.join(' | ');
  }

  function isVideoElement(value) {
    return value instanceof HTMLVideoElement && value.isConnected &&
      (!youtube || youtube.acceptsPlayer(value, youtubeKey));
  }

  // Human-readable platform label for the popup and the console line. Purely
  // diagnostic: no behaviour is keyed on the hostname here - adaptors decide
  // that themselves, so a site check cannot be mistaken for working support.
  function platformName() {
    const id = state.diag.adaptor || '';
    if (id === 'youtube' || id === 'youtube-dom') {
      return 'YouTube';
    }
    if (id === 'netflix') {
      return 'Netflix';
    }
    if (id === 'generic-track') {
      return 'HTML5 text track';
    }
    if (id === 'network-capture') {
      return 'ağdan yakalanan altyazı';
    }
    if (id === 'manual-file') {
      return 'elle yüklenen altyazı';
    }

    const host = String(location.hostname || '').replace(/^www\./, '');
    if (!host) {
      return location.protocol === 'file:' ? 'yerel dosya' : 'bilinmeyen';
    }
    if (/(^|\.)youtube\.com$/.test(host) || host === 'youtu.be') {
      return 'YouTube';
    }
    if (/(^|\.)netflix\.com$/.test(host)) {
      return 'Netflix';
    }
    return host;
  }

  function isVisibleVideo(video) {
    if (!isVideoElement(video)) {
      return false;
    }

    for (let element = video; element; element = element.parentElement) {
      const style = global.getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden' ||
        style.visibility === 'collapse' || style.contentVisibility === 'hidden' ||
        Number(style.opacity) === 0) {
        return false;
      }
    }

    return Boolean(DS.overlay.getVisibleVideoRect(video));
  }

  function pickBestVideo(videos) {
    const fullscreenElement = document.fullscreenElement;
    const candidates = Array.from(videos).filter((video) => isVideoElement(video) && isVisibleVideo(video));
    if (!candidates.length) {
      return null;
    }

    return candidates
      .map((video) => {
        const rect = DS.overlay.getVisibleVideoRect(video);
        return {
          video: video,
          isFullscreen: Boolean(fullscreenElement && (fullscreenElement === video || fullscreenElement.contains(video))),
          isPlaying: !video.paused && !video.ended,
          isActive: video === state.activeVideo,
          area: rect.width * rect.height
        };
      })
      .sort((a, b) =>
        Number(b.isFullscreen) - Number(a.isFullscreen) ||
        Number(b.isPlaying) - Number(a.isPlaying) ||
        Number(b.isActive) - Number(a.isActive) ||
        b.area - a.area
      )[0]?.video || null;
  }

  // The site the viewer sees, also for a player inside another site's frame.
  const siteHost = (() => {
    try {
      const above = location.ancestorOrigins;
      const origin = above && above.length ? above[above.length - 1] : location.href;
      return new URL(origin).hostname.replace(/^www\./, '');
    } catch (error) {
      return String(location.hostname || '').replace(/^www\./, '');
    }
  })();

  function siteOff() {
    return Boolean(siteHost) && state.disabledSites.includes(siteHost);
  }

  // Whether subtitles run here: the main switch, unless this site is excluded.
  function isOn() {
    return state.enabled && !siteOff();
  }

  // For the logo. Switching subtitles off drops the lines, but the logo has to
  // stay on that video so they can be switched on again.
  const subtitledVideos = new WeakMap();
  DS.subtitleFacts = (video) => {
    const store = state.storeByVideo.get(video);
    if (isOn() && store) {
      subtitledVideos.set(video, { english: store.has(EN), subtitles: store.has(EN) || store.has(TR) });
    }
    return Object.assign({ siteOff: siteOff() }, subtitledVideos.get(video));
  };

  function playing() {
    if (!isOn() || !state.pipelineRunning) return null;
    const video = state.activeVideo;
    const store = video && state.storeByVideo.get(video);
    return store ? { video: video, store: store } : null;
  }

  const autoPause = DS.autoPause.create(() => state.englishOn ? playing() : null);
  const transcript = DS.transcript.create(playing, (start) => {
    const context = playing();
    if (context) {
      context.video.currentTime = Math.max(0, start + 0.02);
      render(context.video);
    }
  });

  function settings() {
    return {
      enabled: isOn(),
      englishOn: state.englishOn,
      turkishOn: state.turkishOn,
      blurTurkish: state.blurTurkish,
      enColor: state.enColor,
      trColor: state.trColor,
      hoverColor: state.hoverColor,
      hoverTextColor: state.hoverTextColor,
      hoverOpacity: state.hoverOpacity,
      bgOpacity: state.bgOpacity,
      textShadow: state.textShadow,
      hideNativeSubtitles: state.hideNativeSubtitles,
      fontSize: state.fontSize,
      position: state.position,
      posX: state.posX,
      posY: state.posY,
      starredKeys: state.starredKeys
    };
  }

  function applySettings(patch) {
    const next = patch || {};
    const wasOn = isOn();

    if (['enabled', 'englishOn', 'turkishOn', 'blurTurkish', 'enColor', 'trColor', 'hoverColor', 'hoverTextColor', 'hoverOpacity', 'bgOpacity', 'textShadow', 'hideNativeSubtitles', 'fontSize', 'position']
      .some((key) => Object.prototype.hasOwnProperty.call(next, key))) {
      state.settingsTouchedAt = Date.now();
    }

    if (typeof next.enabled === 'boolean') {
      state.enabled = next.enabled;
    }
    if (typeof next.englishOn === 'boolean') {
      state.englishOn = next.englishOn;
    }
    if (typeof next.turkishOn === 'boolean') {
      state.turkishOn = next.turkishOn;
    }
    if (typeof next.blurTurkish === 'boolean') {
      state.blurTurkish = next.blurTurkish;
    }
    if (typeof next.enColor === 'string' && /^#[0-9a-f]{6}$/i.test(next.enColor)) {
      state.enColor = next.enColor;
    }
    if (typeof next.trColor === 'string' && /^#[0-9a-f]{6}$/i.test(next.trColor)) {
      state.trColor = next.trColor;
    }
    if (typeof next.hoverColor === 'string' && /^#[0-9a-f]{6}$/i.test(next.hoverColor)) {
      state.hoverColor = next.hoverColor;
    }
    if (typeof next.hoverTextColor === 'string' && /^#[0-9a-f]{6}$/i.test(next.hoverTextColor)) {
      state.hoverTextColor = next.hoverTextColor;
    }
    if (next.hoverOpacity !== undefined && Number.isFinite(Number(next.hoverOpacity))) {
      state.hoverOpacity = Math.min(100, Math.max(0, Number(next.hoverOpacity)));
    }
    if (next.bgOpacity !== undefined && Number.isFinite(Number(next.bgOpacity))) {
      state.bgOpacity = Math.min(100, Math.max(0, Number(next.bgOpacity)));
    }
    if (next.textShadow === 'none' || next.textShadow === 'soft' || next.textShadow === 'strong') {
      state.textShadow = next.textShadow;
    }
    if (typeof next.hideNativeSubtitles === 'boolean') {
      state.hideNativeSubtitles = next.hideNativeSubtitles;
    }
    if (Number.isFinite(Number(next.fontSize))) {
      state.fontSize = Math.min(180, Math.max(70, Number(next.fontSize)));
    }
    if (next.position === 'bottom' || next.position === 'middle' || next.position === 'top') {
      state.position = next.position;
    }
    if (Number.isFinite(next.posX) && Number.isFinite(next.posY)) {
      state.posX = Math.min(1, Math.max(0, next.posX));
      state.posY = Math.min(1, Math.max(0, next.posY));
    }
    if (next.position === 'custom') {
      state.position = 'custom';
    }
    if (Array.isArray(next.disabledSites)) {
      state.disabledSites = next.disabledSites.map(String);
    }
    if (typeof next.autoPause === 'boolean') {
      state.autoPause = next.autoPause;
    }
    autoPause.set(state.autoPause && isOn());
    if (typeof next.debug === 'boolean') {
      state.debug = next.debug;
    }

    // The setting has three consumers - popup toggle, content pipeline and
    // overlay - and they used to diverge because this function only re-rendered
    // whichever video happened to be "active". When the active video reference
    // was null (a player that hid its <video>), turning the extension off did
    // nothing at all and the last subtitle stayed on screen forever. Turning it
    // off is now a real teardown, not a CSS change.
    if (wasOn !== isOn()) {
      if (isOn()) {
        startPipeline();
      } else {
        transcript.close();
        stopPipeline();
      }
      return;
    }

    if (isOn()) {
      renderAllVideos();

      // Turning a line back on has to restore it even when nothing else in the
      // page moves. Rendering only draws what is already in the store; when the
      // line was switched off before its translation was fetched, nothing was
      // ever stored and no `timeupdate` may come (a paused video, a player that
      // does not tick), so the line stayed empty until the page was reloaded.
      // Ask for the missing translation explicitly, right now.
      const video = state.activeVideo;
      const store = video ? state.storeByVideo.get(video) : null;
      if (video && store) {
        maybeTranslateCues(video, store, true);
      }
    }
  }

  // The context object handed to adaptors. Adaptors push cues through emit()
  // rather than returning them, so a player that discovers tracks late (JW
  // Player, HLS) can still feed the store after attach() has returned.
  function createContext(video, store) {
    return {
      video: video,
      isCurrent: () => isCurrentStore(video, store),
      getSetting: (key) => settings()[key],
      // Lets a low-priority adaptor see whether a better source already owns a
      // channel and step aside (the DOM-caption adaptor does exactly that).
      cueSource: (kind) => {
        const meta = store.metaFor(kind);
        return meta && meta.source ? String(meta.source) : '';
      },
      emit: (event, payload) => {
        if (!isCurrentStore(video, store)) return;
        if (event === 'cues' && payload && payload.kind) {
          // Timed text is not always dialogue. Player metadata tracks carry
          // serialized HLS/ID3 tags, and one of them was rendered as a subtitle
          // (a wall of JSON over the film). Drop cues that cannot be a spoken
          // line, and treat a payload that had only such cues as "nothing to
          // say" instead of clearing the channel.
          if (Array.isArray(payload.cues) && payload.cues.length) {
            const dialogue = DS.parsers.filterDialogue(payload.cues);
            if (!dialogue.length) {
              return;
            }
            if (dialogue.length !== payload.cues.length) {
              payload = Object.assign({}, payload, { cues: dialogue });
            }
          }

          // Turkish must never be filed under English. This is the single entry
          // point every adaptor goes through, so the correction is made here
          // rather than in each reader.
          if (payload.kind === EN) {
            const corrected = correctSourceLanguage(store, EN, payload.cues);
            if (!corrected) {
              return;
            }
            if (corrected !== EN) {
              payload = Object.assign({}, payload, { kind: corrected });
            }
          }

          // A single-line DOM capture arrives one line at a time and can race a
          // complete track or a captured file for the same channel. The full
          // source is strictly better: never let a live line overwrite or clear
          // it. The same adaptor refreshing its own line is still allowed.
          const isLiveIncoming = payload.confidence === 'live' ||
            payload.source === 'youtube-dom' ||
            payload.source === 'dom-caption' ||
            payload.source === 'netflix-dom';
          const existingMeta = store.metaFor(payload.kind);
          if (youtube && payload.source === 'youtube-asr' && existingMeta?.source === 'network-capture' &&
              (!existingMeta.autoGenerated || existingMeta.wordTimed)) {
            return;
          }
          if (isLiveIncoming && existingMeta &&
              existingMeta.source !== payload.source &&
              existingMeta.confidence !== 'live') {
            return;
          }

          // A real Turkish track replaces generated lines and must stop the
          // translator from overwriting it on the next tick.
          if (payload.kind === TR && payload.source !== AUTO_TR_SOURCE) {
            state.autoTrByStore.set(store, false);
          }

          const hadAutoTurkish = payload.kind === EN && isAutoTranslated(store);
          store.set(payload.kind, payload.cues, {
            source: payload.source,
            confidence: payload.confidence || ''
          });

          // A cleared English channel (captions switched off, or a live source
          // that stopped) must take the generated Turkish line with it.
          // Otherwise the Turkish sentence stayed on screen under an empty
          // English line - visible, stale, and impossible to dismiss.
          if (payload.kind === EN && (!payload.cues || !payload.cues.length) && isAutoTranslated(store)) {
            store.set(TR, [], { source: AUTO_TR_SOURCE });
            state.autoTrByStore.delete(store);
          } else if (hadAutoTurkish) {
            // The English source changed (new video, new track, or a live
            // caption line). Drop the old generated Turkish sentences - they
            // belong to the previous English cues and timings - then rebuild
            // whatever is already in the translation cache.
            store.set(TR, [], { source: AUTO_TR_SOURCE });
            state.autoTrByStore.set(store, true);
            applyAutoTranslations(store);
          }

          if (payload.kind === EN) {
            setStage('active', {
              cueCount: payload.cues.length,
              adaptor: payload.source || state.diag.adaptor
            });
            maybeTranslateCues(video, store, true);
          }

          render(video);
        }
      }
    };
  }

  // Receives the click already narrowed to a word span by the overlay's
  // delegated listener.
  function onWordClick(event, span) {
    if (!span) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    const video = state.activeVideo;
    if (!video) {
      return;
    }

    const overlay = state.overlayByVideo.get(video);
    const panel = overlay && overlay.__dualsubPanel;
    if (!panel) {
      return;
    }

    // Clear previous phrase highlight on the current overlay.
    const allWords = Array.isArray(overlay.__dualsubWords) ? overlay.__dualsubWords : [];
    for (const el of allWords) {
      el.classList.remove('is-phrase-selected', 'is-active-word');
    }
    span.classList.add('is-active-word');

    // Shift+click selects a contiguous 2-4 word phrase (phrasal verbs / idioms
    // such as "give up", "figure out", "take for granted") between the previous
    // clicked word and the current word on the same line.
    let word = (span.textContent || span.dataset.word || '').trim();
    let wordRect = span.getBoundingClientRect();
    if (event.shiftKey && state.lastClickedSpan && state.lastClickedSpan !== span &&
      allWords.length && allWords.includes(state.lastClickedSpan) && allWords.includes(span)) {
      const a = allWords.indexOf(state.lastClickedSpan);
      const b = allWords.indexOf(span);
      const from = Math.min(a, b);
      const to = Math.max(a, b);
      if (to - from >= 1 && to - from <= 3) {
        const slice = allWords.slice(from, to + 1);
        slice.forEach((el) => el.classList.add('is-phrase-selected'));
        word = slice.map((el) => (el.textContent || el.dataset.word || '').trim()).filter(Boolean).join(' ');
        // The whole phrase takes off together, unless it wraps over two lines.
        const first = slice[0].getBoundingClientRect();
        const last = slice[slice.length - 1].getBoundingClientRect();
        wordRect = first.top === last.top
          ? new DOMRect(first.left, first.top, last.right - first.left, first.height)
          : null;
      }
    } else {
      state.lastClickedSpan = span;
    }
    const store = state.storeByVideo.get(video);
    const clickTime = Number(video.currentTime) || 0;
    const clickPair = store && typeof store.pairAt === 'function'
      ? store.pairAt(clickTime)
      : {
          en: store && store.has(EN) ? store.at(EN, clickTime) : null,
          tr: store && store.has(TR) ? store.at(TR, clickTime) : null
        };
    const cue = clickPair.en;
    const trCue = clickPair.tr;

    // Pause first, then open the panel. The user clicked a word to read about
    // it; letting the video keep running would move the subtitle out from under
    // the sentence being studied.
    if (!video.paused && !video.ended) {
      state.pausedByPanel = true;
      video.pause();
    } else {
      state.pausedByPanel = false;
    }

    // The panel's star action needs the sentence the word was found in, so the
    // source context is passed along with the lookup.
    const source = cue
      ? {
          sentence: cue.text,
          trSentence: trCue ? trCue.text : '',
          timestamp: Number(video.currentTime) || 0,
          url: location.href,
          title: document.title
        }
      : null;

    panel.__dualsubSource = source;
    panel.show(word, overlay.getBoundingClientRect(), source, wordRect);
  }

  function render(video) {
    const overlay = state.overlayByVideo.get(video);
    const store = state.storeByVideo.get(video);
    if (!overlay || !store) {
      return;
    }

    const appearance = settings();
    if (youtube && state.activeVideo === video && state.hideNativeSubtitles) {
      appearance.keepNativeHidden = [EN, TR].some((kind) =>
        store.has(kind) && store.metaFor(kind)?.confidence !== 'live' &&
        store.metaFor(kind)?.source !== 'auto-translate');
    }
    DS.overlay.updateOverlay(overlay, video, store, appearance, onWordClick);
    maybeTranslateCues(video, store);
  }

  /* ---- Turkish line for English-only videos ---- */

  const AUTO_TR_SOURCE = 'auto-translate';
  const LANGUAGE_FIX_SOURCE = 'language-fix';


  function isAutoTranslated(store) {
    return state.autoTrByStore.get(store) === true;
  }

  // A subtitle source can be Turkish even when it filled the English channel:
  // the site ships a single Turkish file, its track carries no language
  // metadata, or the first cues were too short for the file-name detector. The
  // translator then translated Turkish into Turkish and the viewer saw the same
  // sentence twice, the lower one machine-mangled ("...misin?" -> "...mi?").
  //
  // Returns the channel the cues actually belong to, or '' when they must be
  // dropped because a real Turkish track already owns the channel.
  function correctSourceLanguage(store, kind, cues) {
    if (kind !== EN || !cues || !cues.length) {
      return kind;
    }
    if (!DS.langDetect.looksTurkish(cues)) {
      return kind;
    }

    // Whatever reached the English channel before is the same Turkish text.
    // Leaving it there would keep the duplicate line on screen, even when a
    // real Turkish track already owns the other line.
    if (store.has(EN)) {
      store.set(EN, [], { source: LANGUAGE_FIX_SOURCE });
    }
    state.autoTrByStore.delete(store);

    const trMeta = store.metaFor(TR);
    if (trMeta && trMeta.source && trMeta.source !== AUTO_TR_SOURCE) {
      // A real Turkish track is already in place. This source is the same
      // language arriving twice; it is not the English line.
      return '';
    }

    return TR;
  }

  function buildTranslatedCues(store) {
    return DS.cueTranslate.build(store.get(EN), state.autoTranslations);
  }

  // Replaces the Turkish channel with the translations collected so far.
  // Returns true when the channel actually changed (count OR cue content/timing),
  // so live single-cue updates (1 -> 1) always re-render the Turkish line.
  function applyAutoTranslations(store) {
    const translated = buildTranslatedCues(store);
    if (!translated.length) {
      return false;
    }

    const prev = store.get(TR);
    let changed = translated.length !== prev.length;
    if (!changed) {
      for (let i = 0; i < translated.length; i += 1) {
        if (prev[i].text !== translated[i].text ||
            prev[i].start !== translated[i].start ||
            prev[i].end !== translated[i].end) {
          changed = true;
          break;
        }
      }
    }

    store.set(TR, translated, { source: AUTO_TR_SOURCE });
    state.autoTrByStore.set(store, true);
    return changed;
  }

  const MAX_CONCURRENT_TRANSLATIONS = 2;
  const FAILED_RETRY_MS = 4000;

  function buildTranslationSkipSet(now) {
    const skip = new Set(state.inFlightTranslations);
    for (const [text, failedAt] of state.failedTranslationAt.entries()) {
      if (now - failedAt < FAILED_RETRY_MS) {
        skip.add(text);
      } else {
        state.failedTranslationAt.delete(text);
      }
    }
    return skip;
  }

  // Current line plus upcoming lines in the 90s lookahead window so Turkish
  // translations are already cached before the audio reaches each English cue,
  // letting both lines appear on the exact same frame. When a real Turkish
  // track is present, only uncovered English cues (missing lines / delayed
  // segments) are queued so Turkish never goes blank while English is speaking.
  function translationCandidates(store, time, skipSet, gapFillOnly) {
    const sourceCues = gapFillOnly && typeof store.uncoveredEnglishCues === 'function'
      ? store.uncoveredEnglishCues()
      : store.get(EN);
    return DS.cueTranslate.pick(sourceCues, time, state.autoTranslations, 12, skipSet);
  }

  // True only while this store is still the one bound to that <video>. A late
  // translation response for a video that was already replaced must never
  // repaint the new video or overwrite its diagnostics.
  function isCurrentStore(video, store) {
    return Boolean(video && store && state.storeByVideo.get(video) === store);
  }

  function maybeTranslateCues(video, store, force) {
    if (!isOn() || !state.englishOn || !state.turkishOn) {
      return;
    }
    if (!store.has(EN)) {
      return;
    }

    // Never translate Turkish into Turkish. A single-language site can leave
    // Turkish cues in the English channel; translating them produced two
    // nearly identical lines. Move the cues to the Turkish line instead and
    // leave English empty - that is the honest state for such a page.
    const englishCues = store.get(EN);
    if (DS.langDetect.looksTurkish(englishCues)) {
      const corrected = correctSourceLanguage(store, EN, englishCues);
      if (corrected === TR) {
        store.set(TR, englishCues, { source: LANGUAGE_FIX_SOURCE });
        state.autoTrByStore.delete(store);
      }
      // One re-render shows the moved line and clears the English one. The next
      // pass exits at the `!store.has(EN)` check above, so this cannot loop.
      render(video);
      return;
    }

    // A real Turkish track keeps ownership of every cue it covers; only
    // uncovered English cues (gaps in the Turkish track) are translated as
    // exact [en.start, en.end] fallbacks.
    const gapFillOnly = Boolean(store.has(TR) && !isAutoTranslated(store));

    const inFlightForStore = state.inFlightCountByStore.get(store) || 0;
    if (inFlightForStore >= MAX_CONCURRENT_TRANSLATIONS) {
      return;
    }

    const now = Date.now();
    const time = Number(video && video.currentTime) || 0;
    const skipSet = buildTranslationSkipSet(now);
    const pair = typeof store.pairAt === 'function' ? store.pairAt(time) : { en: store.at(EN, time), tr: null };
    const activeCue = pair.en;
    const activeText = activeCue ? String(activeCue.text || '').trim() : '';
    const urgent = Boolean(
      activeText &&
      (!gapFillOnly || !pair.tr) &&
      !state.autoTranslations.has(activeText) &&
      !skipSet.has(activeText)
    );

    if (!force && !urgent && now - state.lastTranslateAt < 250) {
      return;
    }

    const texts = translationCandidates(store, time, skipSet, gapFillOnly);
    if (!texts.length) {
      return;
    }

    state.lastTranslateAt = now;
    state.inFlightCountByStore.set(store, inFlightForStore + 1);
    for (const text of texts) {
      state.inFlightTranslations.add(text);
    }

    const releaseInFlight = () => {
      for (const text of texts) {
        state.inFlightTranslations.delete(text);
      }
      const remaining = Math.max(0, (state.inFlightCountByStore.get(store) || 1) - 1);
      state.inFlightCountByStore.set(store, remaining);
    };

    DS.messaging.send({ type: 'translate-cues', texts: texts }, 20000)
      .then((result) => {
        releaseInFlight();

        const rows = result && Array.isArray(result.translations) ? result.translations : [];
        let added = 0;
        const doneAt = Date.now();

        for (const row of rows) {
          const text = String((row && row.text) || '').trim();
          const tr = String((row && row.tr) || '').trim();
          if (text && tr) {
            state.failedTranslationAt.delete(text);
            if (!state.autoTranslations.has(text)) {
              // Bounded cache: a long session across many videos must not grow
              // this map without limit. Oldest entries are dropped first, and
              // anything still on screen is re-requested if it comes back.
              if (state.autoTranslations.size >= 4000) {
                const oldest = state.autoTranslations.keys().next();
                if (!oldest.done) {
                  state.autoTranslations.delete(oldest.value);
                }
              }
              state.autoTranslations.set(text, tr);
              added += 1;
            }
          } else if (text) {
            state.failedTranslationAt.set(text, doneAt);
          }
        }

        if (!isCurrentStore(video, store)) {
          return;
        }

        if (!added) {
          state.translationError = rows.length
            ? 'Türkçe çeviri alınamadı.'
            : '';
          // A translation failure is reported but never escalated: the English
          // line keeps rendering and the next tick retries after backoff.
          setStage(store.has(EN) ? 'active' : 'waiting-subtitle', {
            error: state.translationError,
            translated: store.has(TR)
          });
          return;
        }

        state.translationError = '';
        setStage('active', { translated: true, error: '' });
        const currentlyGapFill = Boolean(store.has(TR) && !isAutoTranslated(store));
        if (currentlyGapFill) {
          render(video);
        } else if ((!store.has(TR) || isAutoTranslated(store)) && applyAutoTranslations(store)) {
          render(video);
        }

        // Keep proactively filling the lookahead window until upcoming lines
        // are already translated before playback reaches them, so English and
        // Turkish appear simultaneously with zero translation pop-in lag.
        const nowTime = Number(video.currentTime) || 0;
        const nextSkip = buildTranslationSkipSet(Date.now());
        if (translationCandidates(store, nowTime, nextSkip, currentlyGapFill).length > 0) {
          maybeTranslateCues(video, store, true);
        }
      })
      .catch((error) => {
        releaseInFlight();
        const failAt = Date.now();
        for (const text of texts) {
          state.failedTranslationAt.set(text, failAt);
        }
        if (!isCurrentStore(video, store)) {
          return;
        }
        state.translationError = String(error && error.message ? error.message : error);
        setStage('active', { error: state.translationError, translated: store.has(TR) });
      });
  }

  function cleanupVideo(video) {
    if (!(video instanceof HTMLVideoElement)) {
      return;
    }

    const overlay = state.overlayByVideo.get(video);
    if (overlay) {
      if (youtube && state.activeVideo === video) DS.overlay.hideOverlay(overlay);
      if (overlay.__dualsubPanel) {
        overlay.__dualsubPanel.hide();
      }
      if (overlay.parentNode) {
        overlay.parentNode.removeChild(overlay);
      }
      const panelEl = overlay.__dualsubPanel && overlay.__dualsubPanel.el;
      if (panelEl && panelEl.parentNode) {
        panelEl.parentNode.removeChild(panelEl);
      }
    }

    const detach = state.detachByVideo.get(video);
    if (typeof detach === 'function') {
      try {
        detach();
      } catch (error) {
        // Teardown is best-effort.
      }
    }

    if (typeof video.__dualsubStopFrameSync === 'function') {
      try {
        video.__dualsubStopFrameSync();
      } catch (error) {
        // Teardown is best-effort.
      }
      delete video.__dualsubStopFrameSync;
    }

    if (video.__dualsubHandlers) {
      for (const [eventName, handler] of Object.entries(video.__dualsubHandlers)) {
        video.removeEventListener(eventName, handler);
      }
      delete video.__dualsubHandlers;
    }

    if (typeof video.__dualsubRetryTeardown === 'function') {
      try {
        video.__dualsubRetryTeardown();
      } catch (error) {
        // Teardown is best-effort.
      }
      delete video.__dualsubRetryTeardown;
    }

    state.overlayByVideo.delete(video);
    state.storeByVideo.delete(video);
    state.detachByVideo.delete(video);
    state.adaptorIdByVideo.delete(video);
    state.attachedVideos.delete(video);

    const resizeObserver = state.resizeObservers.get(video);
    if (resizeObserver) {
      resizeObserver.disconnect();
      state.resizeObservers.delete(video);
    }

    if (state.activeVideo === video) {
      state.activeVideo = null;
    }
  }

  // Removes every element this extension owns in the current document.
  // Called at start-up as well: reloading the extension leaves the previous
  // content script's overlay in the page with a dead JS context, so it can never
  // hide itself. That orphaned layer is why subtitles could stay on screen while
  // the extension looked off.
  function removeExtensionUi() {
    if (youtube) document.documentElement.classList.remove('dualsub-own-captions');
    const selectors = [
      '.' + DS.constants.LAYER_CLASS,
      '.' + DS.constants.PANEL_CLASS,
      '.dualsub-dropzone'
    ].join(',');

    let nodes = [];
    try {
      nodes = Array.from(document.querySelectorAll(selectors));
    } catch (error) {
      nodes = [];
    }

    for (const node of nodes) {
      if (node && node.parentNode) {
        node.parentNode.removeChild(node);
      }
    }

    if (state.dropZone) {
      if (typeof state.dropZone.destroy === 'function') {
        try {
          state.dropZone.destroy();
        } catch (error) {
          // Best-effort teardown.
        }
      }
      state.dropZone = null;
    }
  }

  // Turning the extension off tears the pipeline down. Keeping the adaptors
  // alive but hidden was the old behaviour; it left stale stores and DOM layers
  // behind, and it broke completely when `activeVideo` was null because nothing
  // re-rendered. Turning it back on rebuilds a fresh session instead of trying
  // to salvage the old one.
  function stopPipeline() {
    if (visibilityTimer) {
      global.clearTimeout(visibilityTimer);
      visibilityTimer = 0;
    }
    if (state.scanTimer) {
      global.clearTimeout(state.scanTimer);
      state.scanTimer = 0;
    }

    for (const video of Array.from(state.attachedVideos)) {
      cleanupVideo(video);
    }

    if (state.observer) {
      state.observer.disconnect();
      state.observer = null;
    }

    removeExtensionUi();
    state.activeVideo = null;
    state.pipelineRunning = false;
    state.lastRefused = '';
    state.capturedCount = 0;
    state.pendingCaptures = [];
    state.captureUrlsByStore = new WeakMap();
    state.translationError = '';
    setStage('disabled', { cueCount: 0, translated: false, adaptor: '', error: '' });
  }

  // Idempotent: opening the popup, changing a language and toggling the master
  // switch in quick succession must not create a second observer, drop zone or
  // adaptor set.
  function startPipeline() {
    if (!isOn() || state.pipelineRunning || onShorts()) {
      return;
    }

    state.pipelineRunning = true;
    installObserver();
    setStage('idle', { cueCount: 0, translated: false, adaptor: '', error: '' });

    if (!state.dropZone) {
      state.dropZone = DS.adaptors.manualFile.createDropZone(handleFileDrop);
      document.documentElement.appendChild(state.dropZone.el);
    }

    scanAndConnect();
  }

  // YouTube often reuses both the video element and its blob URL. Give each
  // video its own store, observers and outstanding translations. Keep the
  // user's master switch intact while the Shorts route is suspended.
  function syncYouTubePage() {
    const key = youtube.videoKey();
    if (key === youtubeKey) return;
    youtubeKey = key;
    stopPipeline();
    if (state.settingsLoaded) startPipeline();
  }

  function renderAllVideos() {
    if (!isOn()) {
      return;
    }
    for (const video of Array.from(state.attachedVideos)) {
      if (!video.isConnected) {
        cleanupVideo(video);
        continue;
      }
      render(video);
    }
  }

  function bindVideo(video) {
    if (!isVideoElement(video) || state.attachedVideos.has(video)) {
      return;
    }

    const store = new DS.CueStore();
    if (typeof store.setFallbackTranslations === 'function') {
      store.setFallbackTranslations(state.autoTranslations);
    }
    const overlay = DS.overlay.createOverlay();
    const context = createContext(video, store);

    overlay.__dualsubOnMove = (point, done) => {
      const moved = point && DS.overlay.positionFromPoint(video, point);
      if (moved) {
        // Not applySettings: that also asks for translations, on every move.
        Object.assign(state, moved);
        state.settingsTouchedAt = Date.now();
        render(video);
      }
      if (done) {
        DS.messaging.saveSettings({ position: state.position, posX: state.posX, posY: state.posY });
      }
    };

    setStage('video', { platform: platformName(), error: '' });

    const panel = DS.overlay.attachPanelToOverlay(overlay, {
      lookup: (word, context) => DS.messaging.lookup(word, context),
      refine: (word, context) => DS.messaging.send({
        type: 'refine-word',
        word: word,
        context: context || ''
      }, 30000),
      sentences: (word, context) => {
        return DS.messaging.send({
          type: 'word-sentences',
          word: word,
          context: context || ''
        }, 60000);
      },
      isStarred: (word) => DS.messaging.isStarred(word),
      setStarred: (word, starred, source, examples, owner) =>
        DS.messaging.setStarred(word, starred, source, examples, owner),
      onHide: () => {
        for (const el of overlay.__dualsubWords || []) {
          el.classList.remove('is-active-word');
        }
      },
      onPlay: () => {
        if (video.isConnected) {
          Promise.resolve(video.play()).catch(() => {});
        }
      }
    });
    const panelEl = panel.el;

    // The panel element lives beside the layer so the layer's measurement loop
    // is unaffected by panel size. `documentElement` matches the layer's own
    // fullscreen reparenting target.
    document.documentElement.appendChild(overlay);
    document.documentElement.appendChild(panelEl);

    state.overlayByVideo.set(video, overlay);
    state.storeByVideo.set(video, store);
    state.attachedVideos.add(video);

    // Frame-accurate playback sync. HTML5 `timeupdate` only fires ~4x/sec
    // (250-350 ms jitter), which made subtitles lag noticeably behind audio.
    // Checking active cue IDs on each animation frame while playing works on
    // every video (including low-fps/static-image podcasts), costs two binary
    // searches, and triggers a full render only on the exact frame a cue
    // starts or ends (<16 ms precision).
    let frameSyncActive = false;
    let frameHandle = 0;
    let lastFrameKey = '';

    const stopFrameSync = () => {
      frameSyncActive = false;
      if (frameHandle) {
        try {
          if (typeof global.cancelAnimationFrame === 'function') {
            global.cancelAnimationFrame(frameHandle);
          }
        } catch (error) {
          // Best-effort.
        }
        frameHandle = 0;
      }
    };

    const scheduleFrameTick = () => {
      if (!frameSyncActive || typeof global.requestAnimationFrame !== 'function') {
        return;
      }
      frameHandle = global.requestAnimationFrame(onFrameTick);
    };

    const frameKeyAt = (time) => {
      const pair = typeof store.pairAt === 'function'
        ? store.pairAt(time)
        : { en: store.has(EN) ? store.at(EN, time) : null, tr: store.has(TR) ? store.at(TR, time) : null };
      const enId = pair.en ? pair.en.id : 0;
      const trPart = pair.tr ? pair.tr.id + ':' + pair.tr.text : '0';
      return enId + '|' + trPart;
    };

    const onFrameTick = () => {
      frameHandle = 0;
      if (!frameSyncActive || !isOn() || !video.isConnected || video.paused || video.ended) {
        frameSyncActive = false;
        return;
      }

      const time = Number(video.currentTime) || 0;
      const key = frameKeyAt(time);

      if (key !== lastFrameKey) {
        lastFrameKey = key;
        render(video);
      }

      scheduleFrameTick();
    };

    const startFrameSync = () => {
      if (frameSyncActive || !isOn() || !video.isConnected || video.paused || video.ended) {
        return;
      }
      frameSyncActive = true;
      scheduleFrameTick();
    };

    video.__dualsubStopFrameSync = stopFrameSync;

    const sync = () => {
      const time = Number(video.currentTime) || 0;
      lastFrameKey = frameKeyAt(time);
      render(video);
      if (!video.paused && !video.ended) {
        startFrameSync();
      }
    };

    const onPlay = () => {
      sync();
      startFrameSync();
    };

    const onPauseOrEnd = () => {
      stopFrameSync();
      sync();
    };

    const handlers = {
      timeupdate: sync,
      play: () => {
        // Resumed with Space or the player's own button: the reader is done, and
        // in a small window an open card would keep covering the picture.
        if (panel.isOpen()) {
          panel.hide();
        }
        onPlay();
      },
      playing: onPlay,
      pause: onPauseOrEnd,
      seeking: sync,
      seeked: onPlay,
      ratechange: sync,
      ended: onPauseOrEnd,
      loadedmetadata: sync,
      fullscreenchange: sync,
      resize: sync
    };

    Object.entries(handlers).forEach(([eventName, handler]) => {
      video.addEventListener(eventName, handler);
    });
    video.__dualsubHandlers = handlers;

    if (!video.paused && !video.ended) {
      startFrameSync();
    }

    if (typeof ResizeObserver === 'function') {
      const resizeObserver = new ResizeObserver(() => render(video));
      resizeObserver.observe(video);
      state.resizeObservers.set(video, resizeObserver);
    }

    // ---- subtitle session -------------------------------------------------
    //
    // A "session" is one adaptor set reading one subtitle source. It exists
    // because a <video> element is not one video for its whole life: YouTube
    // reuses the element and swaps its track/source when the user opens the
    // next video, HLS players attach tracks seconds after playback starts, and
    // some players replace the cue list on quality switches. The previous
    // generation of this code treated "the store has cues" as "we are done",
    // so a swapped source kept the old line on screen forever (or, when the
    // old cues were rejected, showed nothing at all).
    //
    // Every attempt therefore compares a source key. When it changes, the old
    // adaptor is detached, both channels are cleared and the session starts
    // over. When it does not change, an attempt is a no-op, so the retries
    // below stay cheap.
    const RETRY_DELAYS = [400, 800, 1500, 2500, 4000, 6000, 8000];

    let retryTimer = 0;
    let retryIndex = 0;
    let attachedKey = null;
    let running = false;
    let again = false;
    let disposed = false;
    const trackList = video.textTracks || null;
    const trackLoadBindings = [];

    // Describes the subtitle source behind this video, split into parts so a
    // lazily growing cue list can be told apart from a genuinely new video.
    // `media` catches a new film in the same element, `structure` catches a
    // new/removed/repointed track, and `first` catches the same track file
    // being reused for different content.
    function sourceInfo() {
      let media = '';
      try {
        media = String(video.currentSrc || video.src || '');
      } catch (error) {
        media = '';
      }

      // SPA players (YouTube especially) can keep the same blob/MSE element and
      // the same <video> for the next title, so the media URL alone is not a
      // reliable "this is a different video" signal. The page URL is: query is
      // kept, the hash is dropped because it often only means "scroll here".
      try {
        media += '::' + (youtube ? youtubeKey : location.pathname + location.search);
      } catch (error) {
        // Sandboxed frames can throw; media alone still works.
      }

      const parts = [];
      let count = 0;
      let first = '';
      try {
        for (const track of Array.from(video.textTracks || [])) {
          const cues = track && track.cues ? track.cues : null;
          const trackCount = cues ? cues.length : 0;
          const trackFirst = trackCount ? String(cues[0].text || '').slice(0, 24) : '';
          count += trackCount;
          if (!first && trackFirst) {
            first = trackFirst;
          }
          parts.push([
            track.kind,
            track.language,
            track.label,
            track.src || '',
            trackCount > 0 ? 'c' : 'e'
          ].join('~'));
        }
      } catch (error) {
        // A read-only textTracks implementation still leaves `media` usable.
      }

      const structure = parts.join('|');
      return {
        media: media,
        structure: structure,
        count: count,
        first: first,
        key: media + '#' + structure
      };
    }

    function sameFile(previous, next) {
      if (!previous) {
        return false;
      }
      if (previous.media !== next.media || previous.structure !== next.structure) {
        return false;
      }
      // Same media and same track layout. A cue list that only grew (HLS or a
      // player loading more of the file) is the same subtitle, not a new video;
      // replacing content while keeping the first line is not a new video
      // either. Anything else - fewer cues, different first line - means the
      // file behind the same track URL changed and must be re-read.
      return next.count >= previous.count && next.first === previous.first;
    }

    function cuesReady() {
      return store.has(EN) || store.has(TR);
    }

    // Drops everything belonging to the previous source. Called only when the
    // key really changed, never on a plain re-render.
    function resetSession() {
      const previous = state.detachByVideo.get(video);
      if (typeof previous === 'function') {
        try {
          previous();
        } catch (error) {
          // Replacing a stale adaptor is best-effort.
        }
      }
      state.detachByVideo.delete(video);
      store.clear();
      state.autoTrByStore.delete(store);
      attachedKey = null;
      // Clearing is not the same as hiding: the next source may only have a
      // Turkish track, and leaving the old English sentence in the DOM made it
      // reappear underneath the new Turkish line.
      DS.overlay.clearOverlay(overlay);
      setStage('waiting-subtitle', { cueCount: 0, translated: false, adaptor: '', error: '' });

      // A player that swaps episodes often has the new subtitle file in flight
      // before this reset runs; without a replay those cues were cleared with
      // the old session and never arrived again.
      if (DS.captureBridge && typeof DS.captureBridge.replay === 'function') {
        DS.captureBridge.replay();
      }
    }

    function scheduleNext() {
      if (disposed || retryTimer || retryIndex >= RETRY_DELAYS.length) {
        if (!disposed && retryIndex >= RETRY_DELAYS.length && !cuesReady()) {
          setStage('unsupported');
        }
        return;
      }
      if (!cuesReady()) {
        setStage('waiting-subtitle');
      }
      const delay = RETRY_DELAYS[retryIndex];
      retryIndex += 1;
      retryTimer = global.setTimeout(() => {
        retryTimer = 0;
        attempt();
      }, delay);
    }

    // Runs one attach attempt. Concurrent calls are folded into one follow-up
    // run so a burst of DOM mutations cannot start two adaptors at once (which
    // used to duplicate listeners and cuechange work).
    function attempt() {
      if (disposed || !video.isConnected) {
        return;
      }

      if (running) {
        again = true;
        return;
      }

      const info = sourceInfo();
      if (attachedKey !== null) {
        if (sameFile(attachedKey, info)) {
          // Same subtitle file. A cue list that grew is already handled by the
          // adaptor's own cuechange listener; re-attaching would restart it.
          attachedKey = info;
          if (cuesReady() || state.detachByVideo.has(video)) {
            return;
          }
        } else {
          // Cues and the adaptor belong to a source that is no longer there.
          resetSession();
        }
      }

      running = true;
      DS.adaptorRegistry.attachBest(video, context)
        .then(finish)
        .catch((error) => {
          state.lastError = String(error && error.message ? error.message : error);
          finish(null);
        });

      function finish(attached) {
        running = false;

        if (disposed || !video.isConnected) {
          if (attached) {
            attached.detach();
          }
          return;
        }

        if (attached) {
          const previous = state.detachByVideo.get(video);
          if (typeof previous === 'function' && previous !== attached.detach) {
            try {
              previous();
            } catch (error) {
              // Replacing a stale adaptor is best-effort.
            }
          }

          state.detachByVideo.set(video, attached.detach);
          state.adaptorIdByVideo.set(video, attached.adaptorId || '');
          setStage(cuesReady() ? 'active' : 'source-attached', {
            adaptor: attached.adaptorId || '',
            platform: platformName(),
            error: ''
          });
          attachedKey = sourceInfo();
          render(video);
        }

        if (again) {
          again = false;
          attempt();
          return;
        }

        if (!cuesReady()) {
          // A live adaptor (YouTube/Netflix/DOM capture) is already watching
          // and will emit when a line appears. Scheduling retries for it would
          // re-attach the same observer every few seconds and end up wrongly
          // reporting "unsupported" before the user even turns captions on.
          if (state.detachByVideo.has(video)) {
            setStage('waiting-subtitle');
            return;
          }
          scheduleNext();
        }
      }
    }

    // A new track, a removed track or a track that finished loading means the
    // source may be usable now. The retry budget is reset because this is a
    // genuinely new source, not a periodic poll.
    function onSourceSignal() {
      if (disposed) {
        return;
      }
      if (retryTimer) {
        global.clearTimeout(retryTimer);
        retryTimer = 0;
      }
      retryIndex = 0;
      attempt();
    }

    // Cheap check used by media events: no budget reset, and a no-op when the
    // current source is already settled.
    function requestCheck() {
      if (disposed) {
        return;
      }
      if (retryTimer) {
        global.clearTimeout(retryTimer);
        retryTimer = 0;
      }
      attempt();
    }

    // `addtrack` is the event that makes the late-track case work without
    // polling: the browser tells us the moment the player adds a subtitle
    // track. Track `load` covers cues arriving on an already-existing track.
    function watchTrack(track) {
      if (!track || typeof track.addEventListener !== 'function') {
        return;
      }
      const onLoad = () => onSourceSignal();
      track.addEventListener('load', onLoad);
      trackLoadBindings.push(() => track.removeEventListener('load', onLoad));
    }

    try {
      Array.from(video.textTracks || []).forEach(watchTrack);
      if (trackList && typeof trackList.addEventListener === 'function') {
        trackList.addEventListener('addtrack', onSourceSignal);
        trackList.addEventListener('removetrack', onSourceSignal);
      }
    } catch (error) {
      // A player with a read-only textTracks implementation still gets the
      // bounded retries below.
    }

    const mediaChecks = ['loadedmetadata', 'play', 'seeked'];
    for (const eventName of mediaChecks) {
      video.addEventListener(eventName, requestCheck);
    }

    // Teardown for the retry machinery, so cleanupVideo removes these along
    // with the sync handlers instead of leaving them on a detached element.
    video.__dualsubRetryTeardown = () => {
      disposed = true;
      if (retryTimer) {
        global.clearTimeout(retryTimer);
        retryTimer = 0;
      }
      for (const eventName of mediaChecks) {
        video.removeEventListener(eventName, requestCheck);
      }
      for (const off of trackLoadBindings) {
        try {
          off();
        } catch (error) {
          // Best-effort.
        }
      }
      trackLoadBindings.length = 0;
      try {
        if (trackList && typeof trackList.removeEventListener === 'function') {
          trackList.removeEventListener('addtrack', onSourceSignal);
          trackList.removeEventListener('removetrack', onSourceSignal);
        }
      } catch (error) {
        // Best-effort.
      }
      delete video.__dualsubCheckSource;
    };

    // Used by the page MutationObserver when a <track>/<source> is inserted or
    // its src attribute changes.
    video.__dualsubCheckSource = onSourceSignal;

    attempt();
    if (youtube && video === state.activeVideo) DS.captureBridge.replay();

    render(video);
  }

  function pruneDetachedVideos() {
    Array.from(state.attachedVideos).forEach((video) => {
      if (!isVideoElement(video)) {
        cleanupVideo(video);
      }
    });
  }

  function refreshActiveVideo() {
    const nextVideo = pickBestVideo(document.querySelectorAll('video'));

    if (state.activeVideo && state.activeVideo !== nextVideo) {
      if (!state.activeVideo.isConnected) {
        cleanupVideo(state.activeVideo);
      } else {
        // Hide and close the panel of the video we are leaving. The overlay of a
        // player that became invisible must not keep floating over the page.
        const overlay = state.overlayByVideo.get(state.activeVideo);
        if (overlay) {
          if (overlay.__dualsubPanel && overlay.__dualsubPanel.isOpen()) {
            overlay.__dualsubPanel.hide();
          }
          DS.overlay.hideOverlay(overlay);
        }
      }
    }

    if (nextVideo && state.activeVideo !== nextVideo) {
      state.activeVideo = nextVideo;
      if (!state.attachedVideos.has(nextVideo)) {
        bindVideo(nextVideo);
      }
    } else if (!nextVideo && state.activeVideo) {
      // The old code dropped the reference without hiding the layer, so the
      // last subtitle stayed on screen with no video behind it - and a later
      // "off" command rendered nothing because activeVideo was null.
      const overlay = state.overlayByVideo.get(state.activeVideo);
      if (overlay) {
        if (overlay.__dualsubPanel && overlay.__dualsubPanel.isOpen()) {
          overlay.__dualsubPanel.hide();
        }
        DS.overlay.hideOverlay(overlay);
      }
      state.activeVideo = null;
    }
  }

  function scanAndConnect() {
    if (!isOn() || !state.pipelineRunning) {
      return;
    }

    refreshActiveVideo();

    for (const video of document.querySelectorAll('video')) {
      if (!state.attachedVideos.has(video)) {
        bindVideo(video);
      }
    }

    if (state.activeVideo) {
      render(state.activeVideo);
    }

    pruneDetachedVideos();
    flushPendingCaptures();
  }

  // A busy page mutates class/style attributes for its own UI constantly. Each
  // of those used to trigger a full video scan and an overlay re-render. One
  // debounced pass keeps the same correctness without the churn.
  function scheduleScan() {
    if (state.scanTimer) {
      return;
    }
    state.scanTimer = global.setTimeout(() => {
      state.scanTimer = 0;
      scanAndConnect();
    }, 150);
  }

  // Translates a page mutation into "this video's subtitle source may have
  // changed". Deliberately narrow: only <track>/<source> insertion-removal and
  // a `src` change matter, so a busy page cannot reset the retry budget on
  // every unrelated DOM write.
  function signalSourceForRecord(record) {
    const check = (video) => {
      if (video && typeof video.__dualsubCheckSource === 'function') {
        video.__dualsubCheckSource();
      }
    };

    if (record.type === 'childList') {
      const isSourceNode = (node) => Boolean(node) && node.nodeType === 1 &&
        (node.tagName === 'TRACK' || node.tagName === 'SOURCE');
      const touched = Array.from(record.addedNodes).some(isSourceNode) ||
        Array.from(record.removedNodes).some(isSourceNode);
      if (!touched) {
        return;
      }

      const target = record.target;
      if (target instanceof HTMLVideoElement) {
        check(target);
      } else if (target instanceof Element && typeof target.closest === 'function') {
        check(target.closest('video'));
      }
      return;
    }

    if (record.type === 'attributes' && record.attributeName === 'src') {
      const target = record.target;
      if (target instanceof HTMLVideoElement) {
        check(target);
      } else if (target instanceof HTMLTrackElement || target instanceof HTMLSourceElement) {
        const parent = target.parentElement;
        if (parent instanceof HTMLVideoElement) {
          check(parent);
        }
      }
    }
  }

  // True when a class/hidden change on an element that is (or contains) the
  // active video could have changed whether it is visible.
  function isVisibilityMutation(records) {
    const video = state.activeVideo;
    if (!video) {
      return false;
    }

    return records.some((record) => {
      if (record.type !== 'attributes') {
        return false;
      }
      if (record.attributeName !== 'class' && record.attributeName !== 'hidden') {
        return false;
      }
      const target = record.target;
      if (target === video) {
        return true;
      }
      return target instanceof Element && typeof target.contains === 'function' && target.contains(video);
    });
  }

  let visibilityTimer = 0;

  function scheduleVisibilityCheck() {
    if (visibilityTimer) {
      return;
    }
    visibilityTimer = global.setTimeout(() => {
      visibilityTimer = 0;
      if (!state.pipelineRunning) {
        return;
      }
      refreshActiveVideo();
      if (state.activeVideo) {
        render(state.activeVideo);
      }
    }, 200);
  }

  function installObserver() {
    if (state.observer) {
      return;
    }

    state.observer = new MutationObserver((records) => {
      // A <track>/<source> being inserted, removed or repointed is the moment a
      // player decided which subtitles exist. The global scan below ignores
      // those (the element list did not change), so the owning video is asked
      // directly to re-check its source.
      for (const record of records) {
        signalSourceForRecord(record);
      }

      const hasPageMutation = records.some((record) => {
        const target = record.target instanceof Element ? record.target : record.target.parentElement;
        if (!target) {
          return true;
        }
        // Ignore our own overlay/panel/drop-zone mutations, or the observer
        // would feed itself in a loop.
        return !target.closest('.' + DS.constants.LAYER_CLASS) &&
          !target.closest('.' + DS.constants.PANEL_CLASS) &&
          !target.closest('.dualsub-dropzone') &&
          !target.closest('[data-dualsub-menu]');
      });

      if (hasPageMutation) {
        scheduleScan();
      }

      // A player commonly hides or shows its <video> by toggling a class or the
      // `hidden` attribute on the video or one of its wrappers. Treating that
      // as a normal page mutation would run a full scan on every class write,
      // which is far too often on YouTube; only the active video's visibility
      // is re-checked, debounced to one pass.
      if (isVisibilityMutation(records)) {
        scheduleVisibilityCheck();
      }
    });

    state.observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src', 'srcset', 'poster', 'controls', 'style', 'class', 'hidden']
        .concat(youtube ? ['video-id', 'id'] : [])
    });
  }

  function currentStore() {
    if (!state.pipelineRunning) return null;
    const video = state.activeVideo || pickBestVideo(document.querySelectorAll('video'));
    return video ? state.storeByVideo.get(video) || null : null;
  }

  function currentPanel() {
    const video = state.activeVideo;
    if (!video) {
      return null;
    }
    const overlay = state.overlayByVideo.get(video);
    return overlay ? overlay.__dualsubPanel : null;
  }

  // Answers "why does this site not work?" without a debugger.
  //
  // On an unfamiliar player the useful facts are: is there a <video> at all, is
  // the player inside another frame (invisible from here), did a text track
  // exist, and did the network capture see anything. Reported through the popup
  // and printed to the console for the case where the popup itself is not
  // reachable.
  function diagnose() {
    const store = currentStore();
    const videos = Array.from(document.querySelectorAll('video'));
    const trackCount = videos.reduce((total, video) => {
      return total + (video.textTracks ? video.textTracks.length : 0);
    }, 0);

    const report = {
      url: location.href,
      frame: global.top === global.self ? 'top' : 'child',
      videos: videos.length,
      textTracks: trackCount,
      englishCues: store ? store.get(EN).length : 0,
      turkishCues: store ? store.get(TR).length : 0,
      capturedTracks: state.capturedCount || 0,
      refusedTrack: state.lastRefused || '',
      adaptors: DS.adaptorRegistry.list().map((adaptor) => adaptor.id),
      iframes: Array.from(document.querySelectorAll('iframe'))
        .map((frame) => frame.getAttribute('src') || '(no src)')
        .slice(0, 8),
      // Pipeline stage: which step is actually stuck, instead of guessing.
      stage: state.diag.stage,
      stageText: STAGE_TEXT[state.diag.stage] || state.diag.stage,
      platform: platformName(),
      renderer: state.diag.adaptor || '',
      layer: (() => {
        const overlay = state.activeVideo ? state.overlayByVideo.get(state.activeVideo) : null;
        if (!overlay) {
          return 'yok';
        }
        return overlay.classList.contains(DS.constants.HIDDEN_CLASS) ? 'gizli' : 'görünür';
      })(),
      translated: state.diag.translated,
      errorStage: state.diag.errorStage || '',
      lastError: state.diag.error || state.lastError || ''
    };

    return report;
  }

  function collectState() {
    const video = state.activeVideo;
    const store = currentStore();
    const stage = onShorts() ? 'shorts' : state.diag.stage;
    const statusText = !state.settingsLoaded
      ? 'Ayarlar yükleniyor'
      : !state.enabled
        ? 'Eklenti kapalı'
        : siteOff()
          ? 'Bu sitede kapalı'
          : STAGE_TEXT[stage] || 'Durum bilinmiyor';

    const time = video ? Number(video.currentTime) || 0 : 0;
    const statePair = store && typeof store.pairAt === 'function'
      ? store.pairAt(time)
      : { en: store ? store.at(EN, time) : null, tr: store ? store.at(TR, time) : null };
    const enCue = statePair.en;
    const trCue = statePair.tr;

    return {
      // User preference. This is the same value the popup switch and the
      // stored setting use.
      enabled: state.enabled,
      hasVideo: Boolean(video),
      videoDetected: Boolean(video),
      // Preferences, not "what is on screen right now".
      englishOn: state.englishOn,
      turkishOn: state.turkishOn,
      // Actual rendering state. A preference can be on while no cue exists for
      // this video; the popup shows those as separate facts.
      siteHost: siteHost,
      siteOff: siteOff(),
      englishVisible: Boolean(isOn() && state.englishOn && enCue),
      turkishVisible: Boolean(isOn() && state.turkishOn && trCue),
      englishLineOn: Boolean(isOn() && state.englishOn),
      turkishLineOn: Boolean(isOn() && state.turkishOn),
      hasEnglishCues: Boolean(store && store.has(EN)),
      hasTurkishCues: Boolean(store && store.has(TR)),
      enSource: store ? String((store.metaFor(EN) || {}).source || '') : '',
      trSource: store ? String((store.metaFor(TR) || {}).source || '') : '',
      fontSize: state.fontSize,
      position: state.position,
      isSite: Boolean(DS.siteBridge && DS.siteBridge.available()),
      autoTranslated: Boolean(store && state.autoTrByStore.get(store)),
      translationError: state.translationError,
      activeWords: document.querySelectorAll('.' + DS.constants.WORD_CLASS).length,
      inFrame: global.top !== global.self,
      // Set when a captured track was dropped for being the wrong language, so
      // the popup can explain a page that has subtitles but shows none.
      refusedTrack: state.lastRefused,
      // Diagnostics shown as a small line in the popup.
      settingsLoaded: state.settingsLoaded,
      pipelineRunning: state.pipelineRunning,
      stage: stage,
      stageText: statusText,
      platform: platformName(),
      adaptor: state.diag.adaptor || '',
      cueCount: state.diag.cueCount || 0,
      translated: Boolean(state.diag.translated),
      errorStage: state.diag.errorStage || '',
      lastError: state.diag.error || state.lastError || '',
      message: state.lastError
        ? 'Hata: ' + state.lastError
        : (video ? 'Video bulundu.' : 'Bu sayfada video bulunamadı.')
    };
  }

  function handleFileDrop(files) {
    if (!isOn() || !state.pipelineRunning) {
      return;
    }

    // A drop can arrive before the video has been picked (or after the active
    // one was cleaned up), so the best candidate is resolved again here rather
    // than trusting state.activeVideo.
    const video = state.activeVideo || pickBestVideo(document.querySelectorAll('video'));
    if (!video) {
      return;
    }

    if (!state.attachedVideos.has(video)) {
      bindVideo(video);
    }

    const store = state.storeByVideo.get(video);
    if (!store) {
      return;
    }

    state.activeVideo = video;

    // loadFiles emits 'cues' through the context, which already triggers a
    // render for this video; no extra render call is needed here.
    DS.adaptors.manualFile.loadFiles(files, store, createContext(video, store)).then((result) => {
      if (result && result.loaded) {
        render(video);
      }
    });
  }

  function jumpToCue(video, store, direction) {
    if (!video || !store) {
      return false;
    }
    const cues = store.has(EN) ? store.get(EN) : (store.has(TR) ? store.get(TR) : []);
    if (!cues || cues.length < 2) {
      return false;
    }
    const now = Number(video.currentTime) || 0;
    let index = -1;
    let speaking = false;
    for (let i = 0; i < cues.length; i += 1) {
      if (now >= cues[i].start && now < cues[i].end) {
        index = i;
        speaking = true;
        break;
      }
      if (cues[i].start > now) {
        index = i - 1;
        break;
      }
    }
    if (index === -1 && now >= cues[cues.length - 1].start) {
      index = cues.length - 1;
    }

    let targetIdx = index;
    if (direction === 'repeat') {
      targetIdx = Math.max(0, index);
    } else if (direction === 'prev') {
      // In a silent gap `index` is the line that was just heard, so that line is
      // the previous one.
      targetIdx = Math.max(0, speaking ? index - 1 : index);
    } else if (direction === 'next') {
      targetIdx = Math.min(cues.length - 1, index + 1);
    }

    const cue = cues[targetIdx];
    if (!cue || !Number.isFinite(cue.start)) {
      return false;
    }
    video.currentTime = Math.max(0, cue.start + 0.02);
    render(video);
    return true;
  }

  function installKeyboardShortcuts() {
    document.addEventListener('keydown', (event) => {
      const target = event.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable)) {
        return;
      }

      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }

      const store = currentStore();
      if (!store) {
        return;
      }

      // [ / ] nudge audio sync by ±0.10s (Shift+{ / } for ±0.50s), \ resets to 0.00s.
      if (event.key === '[' || event.key === ']' || event.key === '{' || event.key === '}' || event.key === '\\') {
        if (event.key === '\\') {
          if (typeof store.resetShift === 'function') {
            store.resetShift();
          }
        } else {
          const step = (event.key === '{' || event.key === '}') ? 0.5 : 0.1;
          const delta = (event.key === '[' || event.key === '{') ? -step : step;
          store.shift(EN, delta);
          store.shift(TR, delta);
        }
        if (state.activeVideo) {
          render(state.activeVideo);
          const overlay = state.overlayByVideo.get(state.activeVideo);
          if (overlay && typeof DS.overlay.showSyncBadge === 'function') {
            const offset = typeof store.getOffset === 'function' ? store.getOffset(EN) : 0;
            DS.overlay.showSyncBadge(overlay, offset);
          }
        }
        event.preventDefault();
        return;
      }

      // Active-watching / shadowing shortcuts:
      //   A or Shift+ArrowLeft  -> previous subtitle sentence
      //   R                     -> repeat current subtitle sentence
      //   D or Shift+ArrowRight -> next subtitle sentence
      //   B                     -> toggle Turkish blur mode
      if (isOn() && state.activeVideo) {
        const key = String(event.key || '').toLowerCase();
        if ((key === 'a' && !event.shiftKey) || (event.shiftKey && event.key === 'ArrowLeft')) {
          if (jumpToCue(state.activeVideo, store, 'prev')) {
            event.preventDefault();
            return;
          }
        } else if (key === 'r' && !event.shiftKey) {
          if (jumpToCue(state.activeVideo, store, 'repeat')) {
            event.preventDefault();
            return;
          }
        } else if ((key === 'd' && !event.shiftKey) || (event.shiftKey && event.key === 'ArrowRight')) {
          if (jumpToCue(state.activeVideo, store, 'next')) {
            event.preventDefault();
            return;
          }
        } else if (key === 'p' && !event.shiftKey) {
          const autoPauseNext = !state.autoPause;
          applySettings({ autoPause: autoPauseNext });
          DS.messaging.saveSettings({ autoPause: autoPauseNext });
          event.preventDefault();
          return;
        } else if (key === 'v' && !event.shiftKey) {
          transcript.toggle();
          event.preventDefault();
          return;
        } else if (key === 'b' && !event.shiftKey) {
          const nextBlur = !state.blurTurkish;
          applySettings({ blurTurkish: nextBlur });
          try {
            if (DS.messaging && DS.messaging.saveSettings) {
              DS.messaging.saveSettings({ blurTurkish: nextBlur });
            }
          } catch (error) {
            // Persistence is best-effort.
          }
          event.preventDefault();
          return;
        }
      }

      if (event.key === 'Escape') {
        const panel = currentPanel();
        if (panel && panel.isOpen()) {
          panel.hide();
          event.preventDefault();
        }
      }
    });
  }

  function attachRuntimeMessages() {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (!message || typeof message !== 'object') {
        return false;
      }

      if (message.type === 'toggle-subtitles') {
        applySettings({ enabled: !state.enabled });
        sendResponse(collectState());
        return true;
      }

      if (message.type === 'set-enabled') {
        applySettings({ enabled: Boolean(message.value) });
        sendResponse(collectState());
        return true;
      }

      if (message.type === 'apply-settings') {
        applySettings(message.patch || {});
        sendResponse(collectState());
        return true;
      }

      if (message.type === 'set-language') {
        if (message.kind === EN) {
          applySettings({ englishOn: Boolean(message.value) });
        } else if (message.kind === TR) {
          applySettings({ turkishOn: Boolean(message.value) });
        }
        sendResponse(collectState());
        return true;
      }

      if (message.type === 'get-state') {
        // Every frame receives this. Chrome delivers whichever frame answers
        // first, so a top frame with no video would win the race on a site that
        // embeds its player in an iframe (the common case on streaming sites)
        // and the popup would report "no video" for a page that is playing one.
        //
        // Frames that actually have a video answer immediately. A frame with
        // nothing to report stays quiet; the top frame only answers after a
        // short delay so a player frame gets its chance first.
        if (state.activeVideo || global.top === global.self) {
          const delay = state.activeVideo ? 0 : 250;
          setTimeout(() => {
            try {
              sendResponse(collectState());
            } catch (error) {
              // The popup may already have been answered by another frame.
            }
          }, delay);
          return true;
        }
        return false;
      }

      if (message.type === 'toggle-transcript') {
        // As with get-state: only the frame with the player should answer.
        if (state.activeVideo) {
          sendResponse({ open: transcript.toggle() });
          return true;
        }
        if (global.top === global.self) {
          setTimeout(() => {
            try {
              sendResponse({ open: false });
            } catch (error) {
              // The player frame answered first.
            }
          }, 250);
          return true;
        }
        return false;
      }

      if (message.type === 'diagnose') {
        // Same "which frame has the player" issue as get-state: only a frame
        // that can see a video, or the top frame, is worth reporting.
        if (state.activeVideo || global.top === global.self) {
          setTimeout(() => {
            try {
              sendResponse(diagnose());
            } catch (error) {
              // Already answered elsewhere.
            }
          }, state.activeVideo ? 0 : 250);
          return true;
        }
        return false;
      }

      return false;
    });
  }

  // Routes a captured subtitle payload into a channel.
  //
  // A player like JW Player fetches French, Portuguese and Spanish tracks for
  // the same film, and an earlier version of this function filed every
  // unrecognised track into whichever channel was still empty - so Spanish text
  // landed in the English line and was translated to Turkish underneath. So a
  // track that is confidently some other language is dropped.
  //
  // Anything less clear-cut is used, though. Dialogue frequently lacks the
  // common words the language check looks for, and refusing those left the user
  // with a single line or none at all. The confidence level decides: an
  // unidentified track fills an empty channel provisionally, and a track that is
  // positively identified replaces it.
  function bufferCapture(payload) {
    if (!payload || !payload.cues || !payload.cues.length) {
      return;
    }

    const key = String(payload.url || '') + '|' +
      payload.cues.slice(0, 3).map((cue) => String(cue.text || '')).join('|');
    const duplicate = state.pendingCaptures.some((entry) => entry.key === key);
    if (duplicate) {
      return;
    }

    state.pendingCaptures.push({ key: key, payload: payload, at: Date.now() });
    while (state.pendingCaptures.length > 12) {
      state.pendingCaptures.shift();
    }
  }

  function flushPendingCaptures() {
    if (!state.pendingCaptures.length || !currentStore()) {
      return;
    }

    const pending = state.pendingCaptures;
    state.pendingCaptures = [];
    const now = Date.now();

    for (const entry of pending) {
      // Older than a minute: repainting a completely different scene would be
      // worse than waiting for the player to fetch its next track.
      if (now - entry.at <= 60000) {
        routeCapture(entry.payload);
      }
    }
  }

  function routeCapture(payload) {
    if (!payload || !payload.cues || !payload.cues.length) {
      return;
    }
    if (youtube) {
      syncYouTubePage();
      if (!youtubeKey || payload.videoKey !== youtubeKey) return;
    }

    const store = currentStore();
    if (!store) {
      bufferCapture(payload);
      return;
    }

    // A replay after an episode change can include the previous episode's
    // subtitle file. The capture script tags every payload with the media URL
    // that was playing when it arrived, so a stale file is dropped instead of
    // landing in the new session.
    const media = String(payload.media || '');
    if (!youtube && !payload.replay && media && state.activeVideo) {
      // Any video this store is attached to can legitimately fetch a subtitle.
      // Comparing only against the active video dropped real captures when a
      // page had more than one <video> (an ad frame, a preview, a second
      // player), which looked like "the extension stopped working on this
      // site". A source that matches no attached player at all is the stale
      // previous-episode fetch this check exists to reject.
      const sources = new Set();
      state.attachedVideos.forEach((video) => {
        try {
          const source = String(video.currentSrc || video.src || '');
          if (source) {
            sources.add(source);
          }
        } catch (error) {
          // A detached video has no source; ignore it.
        }
      });
      try {
        const activeSource = String(state.activeVideo.currentSrc || state.activeVideo.src || '');
        if (activeSource) {
          sources.add(activeSource);
        }
      } catch (error) {
        // Same.
      }
      if (sources.size && !sources.has(media)) {
        return;
      }
    }

    // Counted before any decision, so the diagnostic can tell "the player never
    // exposed subtitles" apart from "they arrived and were rejected".
    state.capturedCount += 1;

    // Sample up to 16 cues so opening sound tags ("[Music]", "[Sighs]") do not
    // mask the real language, and consult declared header/URL language metadata
    // (TTML xml:lang, VTT Language:, YouTube timedtext lang/tlang) when present.
    const sample = payload.cues
      .slice(0, 16)
      .map((cue) => cue.text || '')
      .join(' ');

    let verdict = DS.langDetect.classify(payload.url, sample);
    if (payload.lang) {
      const langBase = String(payload.lang).trim().toLowerCase().split(/[-_]/)[0];
      if ((langBase === 'en' || langBase === 'eng') && verdict.confidence !== 'foreign') {
        verdict = { lang: 'en', confidence: 'certain' };
      } else if ((langBase === 'tr' || langBase === 'tur') && verdict.confidence !== 'foreign') {
        verdict = { lang: 'tr', confidence: 'certain' };
      } else if (langBase && verdict.confidence === 'unknown') {
        const declared = DS.langDetect.classify(langBase + '.vtt', '');
        if (declared.confidence === 'foreign') {
          verdict = declared;
        }
      }
    }
    const certain = verdict.confidence === 'certain';
    let kind = verdict.lang;

    if (verdict.confidence === 'foreign') {
      // Reported so the popup can explain a page that has subtitles but shows
      // none of them.
      state.lastRefused = payload.url || '(isimsiz)';
      return;
    }

    if (!kind) {
      // Unidentified. Used only to fill a gap, never to displace anything -
      // with one exception: when the player fetched a *different* file from the
      // one currently feeding the English channel, this is the next episode's
      // subtitle, not a language variant. Rejecting it was how a series player
      // kept showing the previous episode's lines after the source changed.
      const enMeta = store.metaFor(EN);
      const replacesCapturedEnglish = Boolean(enMeta) &&
        enMeta.source === 'network-capture' &&
        String(enMeta.url || '') !== String(payload.url || '');
      const provisional = Boolean(enMeta && enMeta.confidence === 'live');

      if (replacesCapturedEnglish || provisional || !store.has(EN)) {
        // A single-line DOM capture is provisional; a complete file is better
        // even when its language had to be guessed.
        kind = EN;
      } else if (!store.has(TR)) {
        kind = TR;
      } else {
        return;
      }
    }

    // An unidentified file was put in the English channel above, which is how a
    // Turkish-only site ended up "translating" Turkish to Turkish. If the cues
    // are Turkish, they belong to the Turkish line (or nowhere).
    const correctedKind = correctSourceLanguage(store, kind, payload.cues);
    if (!correctedKind) {
      state.lastRefused = payload.url || '(isimsiz)';
      return;
    }
    kind = correctedKind;

    // A player that reuses the same <video> for the next episode often fetches
    // a *different* .vtt for the same language. The old code treated any
    // already-filled channel as final, so the previous film's cues stayed and
    // the new file was silently thrown away. A different URL or different first
    // lines means this is a different subtitle file for the same channel and
    // must win; an identical refetch only wins when its confidence is higher.
    const fingerprint = payload.cues
      .slice(0, 3)
      .map((cue) => String(cue.text || '').trim())
      .join('|');
    const existing = store.metaFor(kind);
    const sameFile = Boolean(existing) &&
      existing.source === 'network-capture' &&
      String(existing.url || '') === String(payload.url || '') &&
      (!existing.fingerprint || existing.fingerprint === fingerprint);

    // On YouTube, never let an auto-generated (`kind=asr`) timedtext response
    // overwrite a human-timed track already loaded for the same video.
    const existingUrl = String((existing && existing.url) || '');
    const payloadUrl = String(payload.url || '');
    const isYouTubeAutoTranslatedUrl = (u) => /\/api\/timedtext\b/i.test(u) && /[?&]tlang=/i.test(u);

    // YouTube's machine-translated `tlang=tr` track uses different cue
    // boundaries than the English track (often 4-5s rolling blocks). When
    // English owns the timeline, let 1:1 per-cue auto-translation drive
    // Turkish on exact [en.start, en.end] instead of mismatched `tlang=tr`.
    if (kind === TR && isYouTubeAutoTranslatedUrl(payloadUrl) && store.has(EN)) {
      return;
    }

    // The player and our own request can finish in either order. Never let
    // rolling ASR windows replace author timing or precise word offsets.
    if (youtube && payload.autoGenerated && existing) {
      if (existing.source === 'youtube') return;
      if (existing.source === 'network-capture' &&
          (!existing.autoGenerated || (existing.wordTimed && !payload.wordTimed))) return;
    }

    // A late response for a file that was already superseded by a newer one
    // (the player finished loading the previous episode's .vtt after the next
    // episode's) must not restore the old lines. Comparing against the file that
    // last fed the English channel catches it even after a pipeline reset.
    let seenUrls = state.captureUrlsByStore.get(store);
    if (!seenUrls) {
      seenUrls = new Set();
      state.captureUrlsByStore.set(store, seenUrls);
    }
    const lastUrl = state.captureLastUrlByStore.get(store) || '';
    const staleRefetch = kind === EN && payloadUrl !== lastUrl && seenUrls.has(payloadUrl);

    if (staleRefetch) {
      return;
    }
    seenUrls.add(payloadUrl);
    if (kind === EN) {
      state.captureLastUrlByStore.set(store, payloadUrl);
    }

    if (existing && sameFile && !(certain && existing.confidence !== 'certain')) {
      return;
    }

    // HLS players stream segmented `.vtt` chunks (`seg001.vtt`, `seg002.vtt`).
    // If a new non-overlapping chunk arrives from the same directory, merge it
    // with the existing cues instead of discarding the currently playing segment.
    let nextCues = payload.cues;
    if (existing && existing.source === 'network-capture' && !sameFile &&
        existingUrl && payloadUrl && /\.vtt(?:[?#]|$)/i.test(existingUrl) && /\.vtt(?:[?#]|$)/i.test(payloadUrl)) {
      const dirOf = (u) => String(u).split(/[?#]/)[0].replace(/\/[^/]*$/, '');
      const existingCues = store.rawChannels && Array.isArray(store.rawChannels[kind])
        ? store.rawChannels[kind]
        : store.get(kind);
      if (dirOf(existingUrl) === dirOf(payloadUrl) && existingCues.length && payload.cues.length) {
        const savedOff = typeof store.getOffset === 'function' ? store.getOffset(kind) : 0;
        const unshiftedExisting = savedOff
          ? existingCues.map((c) => ({ start: c.start - savedOff, end: c.end - savedOff, text: c.text }))
          : existingCues;
        const exEnd = unshiftedExisting[unshiftedExisting.length - 1].end;
        const exStart = unshiftedExisting[0].start;
        const inStart = payload.cues[0].start;
        const inEnd = payload.cues[payload.cues.length - 1].end;
        if (inStart >= exEnd - 0.5 || inEnd <= exStart + 0.5) {
          nextCues = unshiftedExisting.concat(payload.cues);
        }
      }
    }

    if (kind === TR) {
      state.autoTrByStore.set(store, false);
    }

    const existingTrMeta = kind === EN ? store.metaFor(TR) : null;
    const replacingMismatchedYtTr = Boolean(
      kind === EN &&
      existingTrMeta &&
      existingTrMeta.source === 'network-capture' &&
      isYouTubeAutoTranslatedUrl(String(existingTrMeta.url || ''))
    );

    const rebuildAutoTurkish = kind === EN && ((!sameFile && isAutoTranslated(store)) || replacingMismatchedYtTr);
    if (rebuildAutoTurkish) {
      // The generated or mismatched Turkish lines belong to the old cue list.
      store.set(TR, [], { source: AUTO_TR_SOURCE });
      state.autoTrByStore.set(store, true);
    }

    store.set(kind, nextCues, {
      source: 'network-capture',
      url: payload.url,
      autoGenerated: payload.autoGenerated,
      wordTimed: payload.wordTimed,
      confidence: verdict.confidence,
      fingerprint: fingerprint
    });

    if (rebuildAutoTurkish) {
      applyAutoTranslations(store);
    }

    // A captured track is the whole session on pages where the player keeps
    // textTracks empty. Without this the popup kept showing "unsupported" while
    // the subtitle was already rendering on screen.
    if (kind === EN) {
      setStage('active', {
        cueCount: payload.cues.length,
        adaptor: 'network-capture',
        translated: store.has(TR),
        error: ''
      });
      maybeTranslateCues(state.activeVideo, store, true);
    } else if (kind === TR && store.has(EN)) {
      setStage('active', { translated: true, error: '' });
      maybeTranslateCues(state.activeVideo, store, false);
    }

    if (state.activeVideo) {
      render(state.activeVideo);
    }
  }

  // Reads the saved settings with a hard time limit. The callback of
  // chrome.storage.get normally fires in milliseconds, but a reloaded extension
  // can leave the old context with no callback at all; waiting on it used to
  // mean "no subtitles ever" or "subtitles despite the extension being off".
  function loadStoredSettings() {
    return new Promise((resolve) => {
      let settled = false;
      let timer = 0;

      const finish = (value) => {
        if (settled) {
          return;
        }
        settled = true;
        if (timer) {
          global.clearTimeout(timer);
        }
        resolve(value && typeof value === 'object' ? value : null);
      };

      timer = global.setTimeout(() => finish(null), 1500);

      try {
        chrome.storage.local.get(DS.constants.STORAGE_SETTINGS, (stored) => {
          if (chrome.runtime && chrome.runtime.lastError) {
            finish(null);
            return;
          }
          const saved = stored && stored[DS.constants.STORAGE_SETTINGS];
          finish(saved);
        });
      } catch (error) {
        finish(null);
      }
    });
  }

  function refreshStarredKeys(entries) {
    const next = new Set();
    for (const entry of Array.isArray(entries) ? entries : []) {
      if (!entry) {
        continue;
      }
      const key = DS.library && DS.library.keyOf ? DS.library.keyOf(entry.word) : '';
      if (key) {
        next.add(key);
      }
      if (entry.lemma) {
        next.add(String(entry.lemma).toLowerCase());
      }
    }
    state.starredKeys = next;
    if (isOn()) {
      renderAllVideos();
    }
  }

  function installStarredListener() {
    if (!DS.library) {
      return;
    }
    DS.library.visible().then(refreshStarredKeys).catch(() => {});
    DS.library.subscribe(refreshStarredKeys);
  }

  function installSettingsListener() {
    try {
      if (!chrome.storage.onChanged) {
        return;
      }
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local' || !changes[DS.constants.STORAGE_SETTINGS]) {
          return;
        }
        const next = changes[DS.constants.STORAGE_SETTINGS].newValue;
        if (next && typeof next === 'object') {
          applySettings(next);
        }
      });
    } catch (error) {
      // Without the listener the page still works for this session.
    }
  }

  async function initialize() {
    if (state.initialized) {
      return;
    }

    state.initialized = true;
    state.debug = (() => {
      try {
        return /[?&]dualsub-debug=1/.test(location.search);
      } catch (error) {
        return false;
      }
    })();

    // The message listener is attached before anything else. If the cleanup
    // below ever throws, a content script that is present but deaf is far worse
    // than a leftover overlay: the popup can reopen it, hide it, or turn the
    // extension off, but it can never make a deaf script answer.
    attachRuntimeMessages();
    installKeyboardShortcuts();
    installSettingsListener();
    installStarredListener();

    // Remove an overlay left behind by a previous extension instance *before*
    // doing anything else. Its content script context is dead after a reload and
    // can never hide itself, so it would otherwise sit on top of the video
    // forever even though the extension now reports itself as off.
    try {
      removeExtensionUi();
      if (youtube) document.documentElement.classList.remove('dualsub-youtube-dom');
    } catch (error) {
      state.lastError = String(error && error.message ? error.message : error);
    }

    // Listen for captured subtitle bodies before waiting for settings. A player
    // that fetches its .vtt during page startup would otherwise post before this
    // frame had a listener; the MAIN-world capture dedupes the URL, so it would
    // never be offered again.
    if (youtube) {
      global.navigation?.addEventListener('currententrychange', syncYouTubePage);
      global.addEventListener('yt-navigate-finish', syncYouTubePage, true);
      global.addEventListener('popstate', syncYouTubePage);
      if (!global.navigation) global.setInterval(syncYouTubePage, 250);
      syncYouTubePage();
    }
    DS.captureBridge.install(routeCapture);

    // Settings are read before the first adaptor is attached. Previously the
    // pipeline started with the default `enabled: true` and was corrected only
    // when the asynchronous read returned; a slow or failed read left subtitles
    // running while the popup showed the saved "off" state.
    const loadStartedAt = Date.now();
    const saved = await loadStoredSettings();
    if (saved && state.settingsTouchedAt < loadStartedAt) {
      applySettings(saved);
    }
    state.settingsLoaded = true;

    if (isOn()) {
      startPipeline();
    } else {
      stopPipeline();
    }

    const boundRefresh = () => scanAndConnect();
    global.addEventListener('load', boundRefresh, { once: true });
    document.addEventListener('fullscreenchange', boundRefresh);
    global.addEventListener('resize', boundRefresh);

    // The layer is position:fixed, so it does not move when the page scrolls.
    // While a video is playing, `timeupdate` happened to re-render often enough
    // to hide this; on a paused video, or before playback, the subtitles stayed
    // glued to the old screen position while the player scrolled away. Scroll
    // events are coalesced into one layout pass per frame.
    let repositionQueued = false;
    const onViewportScroll = () => {
      if (repositionQueued) {
        return;
      }
      repositionQueued = true;
      const run = () => {
        repositionQueued = false;
        if (isOn() && state.activeVideo && state.attachedVideos.has(state.activeVideo)) {
          render(state.activeVideo);
        }
      };
      if (typeof global.requestAnimationFrame === 'function') {
        global.requestAnimationFrame(run);
      } else {
        global.setTimeout(run, 16);
      }
    };
    document.addEventListener('scroll', onViewportScroll, { capture: true, passive: true });
    if (global.visualViewport) {
      global.visualViewport.addEventListener('resize', boundRefresh);
    }
  }

  DS.state = state;
  DS.collectState = collectState;

  const boot = () => {
    Promise.resolve()
      .then(initialize)
      .catch((error) => {
        state.lastError = String(error && error.message ? error.message : error);
        try {
          setStage('error', { error: state.lastError });
        } catch (stageError) {
          // The diagnostics record is best-effort.
        }
      });
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})(typeof self !== 'undefined' ? self : this);
