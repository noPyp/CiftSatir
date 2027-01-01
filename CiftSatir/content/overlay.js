(function (global) {
  'use strict';

  const DS = (global.DualSub = global.DualSub || {});
  const { LAYER_CLASS, LINE_CLASS, PANEL_CLASS, HIDDEN_CLASS, EN, TR } = DS.constants;

  // While our two lines are actually on screen, the player's own caption layer
  // must be hidden or the same sentence appears twice, one over the other. The
  // class is only applied to known player caption containers (see styles.css),
  // and only while a line is visible, so a player whose subtitle capture failed
  // still shows its own captions instead of nothing.
  const NATIVE_CAPTIONS_CLASS = 'dualsub-own-captions';

  function setNativeCaptionsHidden(hidden) {
    try {
      global.document.documentElement.classList.toggle(NATIVE_CAPTIONS_CLASS, Boolean(hidden));
    } catch (error) {
      // Cosmetic only.
    }
  }

  function hideOverlay(overlay, keepNativeHidden = false) {
    if (!overlay) {
      return;
    }

    if (!overlay.classList.contains(HIDDEN_CLASS)) {
      overlay.classList.add(HIDDEN_CLASS);
    }

    setNativeCaptionsHidden(keepNativeHidden);
    overlay.__dualsubSignature = '';
  }

  // Removes the rendered text as well as hiding the layer. Hiding alone left the
  // previous source's sentence in the DOM: when the next subtitle source had no
  // English channel (for example a Turkish-only track), the English line was
  // shown again unchanged because its signature was still the empty string.
  function clearOverlay(overlay) {
    if (!overlay) {
      return;
    }

    if (overlay.__dualsubEnglishLine) {
      overlay.__dualsubEnglishLine.textContent = '';
    }
    if (overlay.__dualsubTurkishLine) {
      overlay.__dualsubTurkishLine.textContent = '';
    }
    overlay.__dualsubSignature = '';
    overlay.__dualsubTurkishText = '';
    overlay.__dualsubWords = [];
    hideOverlay(overlay);
  }

  // Moves the overlay into whichever element is actually rendering in
  // fullscreen. On streaming sites the fullscreen request is made by the
  // player, so `fullscreenElement` is the player wrapper (which contains the
  // video), not the <video> itself. When the <video> really is the fullscreen
  // element, appending into it fails (it is a replaced element), so its parent
  // is used instead.
  function resolveOverlayHost(video) {
    const fullscreenRoot = document.fullscreenElement;

    if (!fullscreenRoot) {
      return document.documentElement;
    }

    if (fullscreenRoot === video) {
      return video.parentElement || document.documentElement;
    }

    if (fullscreenRoot.contains(video)) {
      return fullscreenRoot;
    }

    return document.documentElement;
  }

  function getVisibleVideoRect(video) {
    const rect = video.getBoundingClientRect();
    const left = Math.max(0, rect.left);
    const top = Math.max(0, rect.top);
    const right = Math.min(global.innerWidth, rect.right);
    const bottom = Math.min(global.innerHeight, rect.bottom);
    const width = right - left;
    const height = bottom - top;

    if (width <= 20 || height <= 20) {
      return null;
    }

    return { left, top, right, bottom, width, height };
  }

  function positionOverlay(overlay, video, forceMeasure, settings) {
    const target = resolveOverlayHost(video);

    if (overlay.parentElement !== target) {
      target.appendChild(overlay);
      forceMeasure = true;
    }

    const videoRect = getVisibleVideoRect(video);
    if (!videoRect) {
      return false;
    }

    const fontScale = Math.min(1.8, Math.max(0.6, (Number(settings && settings.fontSize) || 100) / 100));
    const baseFontSize = Math.max(10, Math.min(36, videoRect.width * 0.045, videoRect.height * 0.1));
    const fontSize = Math.max(10, Math.min(48, baseFontSize * fontScale));
    const controlSpace = Math.min(72, Math.max(24, videoRect.height * 0.2));

    // Vertical position: the subtitle block normally sits just above the player
    // controls; "middle" and "top" lift it further for videos whose controls
    // cover the bottom of the frame.
    const position = String((settings && settings.position) || 'bottom');
    const lift = position === 'middle'
      ? videoRect.height * 0.28
      : position === 'top' ? videoRect.height * 0.55 : 0;

    // Dragged by the user: a point of the picture, so it fits every video size
    // and fullscreen. The block shrinks to its text there; at its usual width it
    // could hardly move sideways.
    const custom = position === 'custom';
    const baseWidth = Math.min(videoRect.width * 0.9, 720);
    const posX = custom ? Number(settings.posX) : 0.5;
    const posY = custom ? Number(settings.posY) : 0;

    const layout = {
      target: target,
      custom: custom,
      left: videoRect.left + videoRect.width * posX,
      bottom: custom
        ? global.innerHeight - videoRect.top - videoRect.height * posY
        : Math.max(12, global.innerHeight - videoRect.bottom + controlSpace + lift),
      width: baseWidth,
      fontSize: fontSize,
      top: videoRect.top,
      height: videoRect.height,
      viewportHeight: global.innerHeight
    };

    const previousLayout = overlay.__dualsubLayout;
    const layoutUnchanged = previousLayout &&
      Object.keys(layout).every((key) => layout[key] === previousLayout[key]) &&
      overlay.parentElement === target;

    if (layoutUnchanged && !forceMeasure) {
      return true;
    }

    overlay.style.setProperty('left', layout.left + 'px');
    overlay.style.setProperty('bottom', layout.bottom + 'px');
    overlay.style.setProperty('width', custom ? 'max-content' : layout.width + 'px');
    overlay.style.setProperty('max-width', custom ? layout.width + 'px' : 'none');
    overlay.style.setProperty('--dualsub-font-size', fontSize + 'px');

    const panel = overlay.__dualsubPanel;

    // The panel must follow the layer into the fullscreen element. In
    // fullscreen, only the fullscreen element's own subtree is rendered, so a
    // panel left behind in documentElement would simply disappear.
    if (panel && panel.el.parentElement !== target) {
      target.appendChild(panel.el);
    }

    // Measure only the layer. The panel is position:fixed and unrelated, but
    // hiding it during measurement keeps this loop from churning its layout on
    // every one of the ~26 iterations.
    const panelWasVisible = panel && !panel.el.classList.contains(HIDDEN_CLASS);
    if (panelWasVisible) {
      panel.el.style.visibility = 'hidden';
    }

    let fittedFontSize = fontSize;
    let overlayRect = overlay.getBoundingClientRect();
    let iterations = 0;

    // On a small player the raised positions can push the block past the top
    // edge. Lower it into the picture first; shrinking the text is the last
    // resort, or "top" would undo the chosen font size.
    const above = videoRect.top + 5 - overlayRect.top;
    if (!custom && lift > 0 && above > 0) {
      overlay.style.setProperty('bottom', layout.bottom - Math.min(above, lift) + 'px');
      overlayRect = overlay.getBoundingClientRect();
    }

    while (
      fittedFontSize > 10 &&
      iterations < 26 &&
      (custom
        ? overlayRect.height > videoRect.height - 8
        : overlayRect.top < videoRect.top + 4 ||
          overlayRect.left < videoRect.left + 4 ||
          overlayRect.right > videoRect.right - 4)
    ) {
      fittedFontSize = Math.max(10, fittedFontSize - 1);
      overlay.style.setProperty('--dualsub-font-size', fittedFontSize + 'px');
      overlayRect = overlay.getBoundingClientRect();
      iterations += 1;
    }

    // If the block still does not sit where it belongs, move it instead of
    // hiding it. Embedded players are often ~150px tall, and the old code hid
    // the whole layer whenever the two lines did not clear the (guessed)
    // control area. A subtitle that overlaps the controls is readable; a
    // subtitle that disappears looks like a broken extension.
    const viewportHeight = global.innerHeight;
    const upper = viewportHeight - videoRect.top - 4 - overlayRect.height;
    const lowerWithControls = viewportHeight - videoRect.bottom + controlSpace - 1;
    const lowerInside = viewportHeight - videoRect.bottom + 4;
    const lower = custom || lowerWithControls > upper ? lowerInside : lowerWithControls;

    let placedBottom = layout.bottom;
    if (placedBottom < lower) {
      placedBottom = lower;
    }
    if (placedBottom > upper && upper > 0) {
      placedBottom = Math.max(lower, upper);
    }

    if (custom) {
      // A long line slides inward instead of leaving the picture. The layout
      // keeps the chosen point, so the next short line returns to it.
      const half = overlayRect.width / 2 + 4;
      const placedLeft = Math.max(videoRect.left + half, Math.min(layout.left, videoRect.right - half));
      overlay.style.setProperty('left', placedLeft + 'px');
      overlay.style.setProperty('bottom', placedBottom + 'px');
      overlayRect = overlay.getBoundingClientRect();
    } else if (placedBottom !== layout.bottom) {
      layout.bottom = placedBottom;
      overlay.style.setProperty('bottom', placedBottom + 'px');
      overlayRect = overlay.getBoundingClientRect();
    }

    if (panelWasVisible) {
      panel.el.style.visibility = '';
      // While paused the reader is looking at the card, so a late Turkish line
      // that only changes the subtitle's height must not move it. It still
      // follows the video when that moves, resizes or enters fullscreen.
      if (!layoutUnchanged || !video.paused) {
        panel.position(overlayRect);
      }
    }

    overlay.__dualsubLayout = layout;
    return true;
  }

  const SHADOW_VALUES = {
    none: 'none',
    soft: '0 2px 4px rgba(0, 0, 0, 0.8)',
    strong: '-1px -1px 0 rgba(0, 0, 0, 0.95), 1px -1px 0 rgba(0, 0, 0, 0.95), -1px 1px 0 rgba(0, 0, 0, 0.95), 1px 1px 0 rgba(0, 0, 0, 0.95), 0 2px 6px rgba(0, 0, 0, 0.95)'
  };

  function hexToRgb(hex) {
    const clean = String(hex || '').replace(/^#/, '');
    if (!/^[0-9a-f]{6}$/i.test(clean)) {
      return '255, 210, 63';
    }
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return r + ', ' + g + ', ' + b;
  }

  function applyAppearance(overlay, settings) {
    if (!overlay || !settings) {
      return;
    }
    const enColor = /^#[0-9a-f]{6}$/i.test(String(settings.enColor || ''))
      ? settings.enColor
      : '#faf9f5';
    const trColor = /^#[0-9a-f]{6}$/i.test(String(settings.trColor || ''))
      ? settings.trColor
      : '#fff0b8';
    const hoverColor = /^#[0-9a-f]{6}$/i.test(String(settings.hoverColor || ''))
      ? settings.hoverColor
      : '#ffd23f';
    const hoverTextColor = /^#[0-9a-f]{6}$/i.test(String(settings.hoverTextColor || ''))
      ? settings.hoverTextColor
      : '#ffffff';
    const rawHoverOpacity = Number(settings.hoverOpacity);
    const hoverOpacity = Number.isFinite(rawHoverOpacity)
      ? Math.min(100, Math.max(0, rawHoverOpacity)) / 100
      : 0.35;
    const rawOpacity = Number(settings.bgOpacity);
    const bgOpacity = Number.isFinite(rawOpacity)
      ? Math.min(100, Math.max(0, rawOpacity)) / 100
      : 0.58;
    const shadow = SHADOW_VALUES[settings.textShadow] || SHADOW_VALUES.soft;

    overlay.style.setProperty('--dualsub-en-color', enColor);
    overlay.style.setProperty('--dualsub-tr-color', trColor);
    overlay.style.setProperty('--dualsub-hover-color', hoverColor);
    overlay.style.setProperty('--dualsub-hover-rgb', hexToRgb(hoverColor));
    overlay.style.setProperty('--dualsub-hover-text', hoverTextColor);
    overlay.style.setProperty('--dualsub-hover-opacity', String(hoverOpacity));
    overlay.style.setProperty('--dualsub-bg-opacity', String(bgOpacity));
    overlay.style.setProperty('--dualsub-text-shadow', shadow);
  }

  function markStarredWords(words, starredKeys) {
    if (!Array.isArray(words) || !words.length) {
      return;
    }
    const hasSet = starredKeys && typeof starredKeys.has === 'function' && starredKeys.size > 0;
    for (const span of words) {
      const w = span && span.dataset && span.dataset.word;
      const l = span && span.dataset && span.dataset.lemma;
      // "headaches" stems to "headach" first; the plain "-s" form covers it.
      const singular = w && /es$/.test(w) ? w.slice(0, -1) : '';
      const starred = Boolean(hasSet && [w, l, singular].some((form) => form && starredKeys.has(form)));
      span.classList.toggle('is-starred-word', starred);
    }
  }

  function renderEnglish(lineEl, cue, starredKeys) {
    const { fragment, words } = DS.words.buildWordSpans(cue.text);
    markStarredWords(words, starredKeys);
    lineEl.textContent = '';
    lineEl.appendChild(fragment);
    return words;
  }

  function renderTurkish(lineEl, text) {
    lineEl.textContent = text || '';
  }

  const DRAG_THRESHOLD = 5;

  // Hold the subtitle and move it anywhere on the picture. A press that does not
  // move stays a click, so words still open their card.
  function makeDraggable(overlay) {
    let drag = null;
    let swallowClick = false;

    overlay.addEventListener('pointerdown', (event) => {
      swallowClick = false;
      if (event.button !== 0 || !event.isPrimary || !overlay.__dualsubOnMove) {
        return;
      }
      const rect = overlay.getBoundingClientRect();
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY,
        center: rect.left + rect.width / 2, bottom: rect.bottom, moving: false };
    });

    overlay.addEventListener('pointermove', (event) => {
      if (!drag || event.pointerId !== drag.id) {
        return;
      }
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (!drag.moving) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD) {
          return;
        }
        drag.moving = true;
        overlay.classList.add('is-dragging');
        // Captured only now: capturing on press would take the click away from
        // the word.
        overlay.setPointerCapture(event.pointerId);
      }
      event.stopPropagation();
      overlay.__dualsubOnMove({ center: drag.center + dx, bottom: drag.bottom + dy }, false);
    });

    const finish = (event) => {
      if (!drag || event.pointerId !== drag.id) {
        return;
      }
      const moved = drag.moving;
      drag = null;
      overlay.classList.remove('is-dragging');
      if (moved) {
        swallowClick = true;
        overlay.__dualsubOnMove(null, true);
      }
    };
    overlay.addEventListener('pointerup', finish);
    overlay.addEventListener('pointercancel', finish);
    overlay.addEventListener('lostpointercapture', finish);

    // The click that ends a drag must not open a word.
    overlay.addEventListener('click', (event) => {
      if (swallowClick) {
        swallowClick = false;
        event.preventDefault();
        event.stopPropagation();
      }
    }, true);
  }

  // Turns a dragged block's place on the screen into a point of the picture.
  function positionFromPoint(video, point) {
    const rect = getVisibleVideoRect(video);
    if (!rect) {
      return null;
    }
    const share = (value) => Math.round(Math.min(1, Math.max(0, value)) * 10000) / 10000;
    return {
      position: 'custom',
      posX: share((point.center - rect.left) / rect.width),
      posY: share((point.bottom - rect.top) / rect.height)
    };
  }

  function createOverlay() {
    const overlay = document.createElement('div');
    overlay.className = LAYER_CLASS + ' ' + HIDDEN_CLASS;

    const englishLine = document.createElement('div');
    englishLine.className = LINE_CLASS + ' ' + EN;
    englishLine.setAttribute('aria-live', 'polite');

    const turkishLine = document.createElement('div');
    turkishLine.className = LINE_CLASS + ' ' + TR;
    turkishLine.setAttribute('aria-live', 'polite');

    overlay.appendChild(englishLine);
    overlay.appendChild(turkishLine);

    overlay.__dualsubEnglishLine = englishLine;
    overlay.__dualsubTurkishLine = turkishLine;
    overlay.__dualsubSignature = '';
    overlay.__dualsubWords = [];
    overlay.__dualsubOnWordClick = null;
    overlay.__dualsubOnMove = null;
    makeDraggable(overlay);

    // One delegated listener per overlay rather than one per word span: the
    // English line is rebuilt whenever the cue changes, and per-span listeners
    // would have to be re-attached on every one of those rebuilds.
    englishLine.addEventListener('click', (event) => {
      const handler = overlay.__dualsubOnWordClick;
      if (!handler) {
        return;
      }

      const span = event.target instanceof Element
        ? event.target.closest('.' + DS.constants.WORD_CLASS)
        : null;
      if (!span || !englishLine.contains(span)) {
        return;
      }

      handler(event, span);
    });

    // In fullscreen the layer lives inside the player. The rest of the gesture
    // must not reach it either: a double click on a word toggled fullscreen.
    DS.panel.keepFromPlayer(overlay);

    // Keyboard access for the word spans, which are focusable.
    englishLine.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') {
        return;
      }

      const handler = overlay.__dualsubOnWordClick;
      const span = event.target instanceof Element
        ? event.target.closest('.' + DS.constants.WORD_CLASS)
        : null;
      if (!handler || !span) {
        return;
      }

      event.preventDefault();
      handler(event, span);
    });

    return overlay;
  }

  function attachPanelToOverlay(overlay, handlers) {
    const panel = DS.panel.createPanel();
    panel.el.classList.add('is-hidden');
    // The panel is a sibling of the layer and positioned independently, so it
    // never participates in the layer's font-fitting measurement.
    overlay.__dualsubPanel = DS.panel.attachPanel(panel, handlers || {});
    return overlay.__dualsubPanel;
  }

  // Renders one frame. The expensive part (span building) runs only when the
  // cue identity actually changes; timeupdate fires ~4x/sec within a single cue.
  function updateOverlay(overlay, video, store, settings, onWordClick) {
    if (!overlay || !video || !store) {
      return;
    }

    const panel = overlay.__dualsubPanel;
    const enabled = !settings || settings.enabled !== false;

    if (!enabled) {
      hideOverlay(overlay);
      if (panel && panel.isOpen()) {
        panel.hide();
      }
      return;
    }

    const time = Number(video.currentTime) || 0;
    let enCue = null;
    let trCue = null;

    if (typeof store.pairAt === 'function') {
      const pair = store.pairAt(time);
      enCue = pair.en;
      trCue = pair.tr;
    } else {
      enCue = store.has(EN) ? store.at(EN, time) : null;
      trCue = store.has(TR) ? store.at(TR, time) : null;
      if (!enCue && trCue && store.has(EN)) {
        trCue = null;
      }
    }

    const enText = enCue ? enCue.text : '';
    const trText = trCue ? trCue.text : '';

    if (!enText && !trText) {
      // YouTube can keep its last rolling line painted through a real pause.
      // Keep that layer out of the gaps of a loaded, timed subtitle track.
      hideOverlay(overlay, Boolean(settings && settings.keepNativeHidden));
      // An empty gap in the subtitles shouldn't close a panel the user is
      // reading, for the same reason a cue change doesn't.
      return;
    }

    const signature = DS.words.cueSignature(enCue);
    const cueChanged = signature !== overlay.__dualsubSignature;
    const trChanged = trText !== overlay.__dualsubTurkishText;
    const wasHidden = overlay.classList.contains(HIDDEN_CLASS);

    overlay.__dualsubOnWordClick = onWordClick || null;

    if (cueChanged) {
      const spoken = overlay.__dualsubEnglishLine.textContent;
      // Rebuilding the line would destroy the span the panel is anchored to, so
      // an open panel would lose its word. The panel is left open instead: the
      // user is reading a definition or the example sentences, and yanking it
      // away two seconds later would make the feature unusable. It closes on
      // Escape, the Kapat button, or a click on a different word.
      if (enCue && enText) {
        overlay.__dualsubWords = renderEnglish(overlay.__dualsubEnglishLine, enCue, settings && settings.starredKeys);
        DS.motion?.line(overlay.__dualsubEnglishLine, spoken, enText);
      } else {
        // Turkish-only source or a gap in English. Explicitly clear the old
        // sentence instead of leaving it under the new Turkish line.
        overlay.__dualsubEnglishLine.textContent = '';
        overlay.__dualsubWords = [];
      }
      overlay.__dualsubSignature = signature;
    } else if (settings && settings.starredKeys && overlay.__dualsubWords && overlay.__dualsubWords.length) {
      markStarredWords(overlay.__dualsubWords, settings.starredKeys);
    }

    if (trChanged) {
      renderTurkish(overlay.__dualsubTurkishLine, trText);
      DS.motion?.line(overlay.__dualsubTurkishLine, overlay.__dualsubTurkishText, trText);
      overlay.__dualsubTurkishText = trText;
    }

    if (settings && settings.englishOn === false) {
      overlay.__dualsubEnglishLine.classList.add(HIDDEN_CLASS);
    } else {
      overlay.__dualsubEnglishLine.classList.remove(HIDDEN_CLASS);
    }

    if (settings && settings.turkishOn === false) {
      overlay.__dualsubTurkishLine.classList.add(HIDDEN_CLASS);
    } else {
      overlay.__dualsubTurkishLine.classList.remove(HIDDEN_CLASS);
    }

    overlay.__dualsubTurkishLine.classList.toggle('is-blurred', Boolean(settings && settings.blurTurkish));
    applyAppearance(overlay, settings);

    overlay.classList.remove(HIDDEN_CLASS);

    if (!positionOverlay(overlay, video, cueChanged || trChanged || wasHidden, settings)) {
      hideOverlay(overlay);
      return;
    }

    setNativeCaptionsHidden(true);
  }

  // Brief on-screen indicator when the user adjusts audio sync via [ / ] / \.
  function showSyncBadge(overlay, offsetSeconds) {
    if (!overlay) {
      return;
    }
    let badge = overlay.__dualsubSyncBadge;
    if (!badge) {
      badge = document.createElement('div');
      badge.className = 'dualsub-sync-badge ' + HIDDEN_CLASS;
      overlay.insertBefore(badge, overlay.firstChild);
      overlay.__dualsubSyncBadge = badge;
    }
    const rounded = Math.round((Number(offsetSeconds) || 0) * 100) / 100;
    const sign = rounded > 0 ? '+' : '';
    badge.textContent = 'Senkron: ' + sign + rounded.toFixed(2) + 's';
    badge.classList.remove(HIDDEN_CLASS);
    if (overlay.__dualsubSyncTimer) {
      global.clearTimeout(overlay.__dualsubSyncTimer);
    }
    overlay.__dualsubSyncTimer = global.setTimeout(() => {
      overlay.__dualsubSyncTimer = 0;
      badge.classList.add(HIDDEN_CLASS);
    }, 1500);
  }

  DS.overlay = {
    createOverlay: createOverlay,
    updateOverlay: updateOverlay,
    hideOverlay: hideOverlay,
    clearOverlay: clearOverlay,
    positionOverlay: positionOverlay,
    positionFromPoint: positionFromPoint,
    resolveOverlayHost: resolveOverlayHost,
    getVisibleVideoRect: getVisibleVideoRect,
    attachPanelToOverlay: attachPanelToOverlay,
    showSyncBadge: showSyncBadge
  };
})(typeof self !== 'undefined' ? self : this);
