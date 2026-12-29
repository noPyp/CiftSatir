(function (global) {
  'use strict';

  const DS = (global.DualSub = global.DualSub || {});
  const { PANEL_CLASS, SENTENCE_COUNT } = DS.constants;

  // Fixed card size, in px: tall enough to read, never taller than the window.
  const CARD_HEIGHT = 380;
  const CARD_MIN_HEIGHT = 320;
  // Below this height the card drops its footer and tightens its spacing.
  const COMPACT_BELOW = 340;

  // The word panel. It mirrors the learning site's word analysis card:
  // word + part of speech + IPA, Turkish meaning(s), the real subtitle line the
  // word came from, American/British pronunciation, starring, and three example
  // sentences with translations.

  // `button` shows a small pulse for as long as the voice is talking.
  function speak(text, lang, button) {
    const phrase = String(text || '').trim();
    if (!global.speechSynthesis || !phrase) {
      return false;
    }

    try {
      global.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(phrase);
      utterance.lang = lang === 'en-GB' ? 'en-GB' : 'en-US';
      utterance.rate = 0.9;
      utterance.pitch = 1;

      // Prefer an installed voice for the requested accent, when one exists.
      const voices = global.speechSynthesis.getVoices ? global.speechSynthesis.getVoices() : [];
      const match = voices.find((voice) => voice && voice.lang === utterance.lang) ||
        voices.find((voice) => voice && String(voice.lang || '').toLowerCase().indexOf(
          utterance.lang.slice(0, 2)) === 0);
      if (match) {
        utterance.voice = match;
      }

      if (button) {
        const talking = (on) => () => button.classList.toggle('is-speaking', on);
        utterance.onstart = talking(true);
        utterance.onend = talking(false);
        utterance.onerror = talking(false);
      }

      global.speechSynthesis.speak(utterance);
      return true;
    } catch (error) {
      return false;
    }
  }

  // Players toggle playback or fullscreen on clicks that bubble up to them.
  function keepFromPlayer(element) {
    const stop = (event) => event.stopPropagation();
    ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup'].forEach((name) =>
      element.addEventListener(name, stop));
    ['touchstart', 'touchend'].forEach((name) =>
      element.addEventListener(name, stop, { passive: true }));
  }

  function sayButton(text) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'dualsub-panel-btn dualsub-say-btn';
    button.title = 'Cümleyi dinle';
    button.setAttribute('aria-label', 'Cümleyi dinle');
    button.textContent = '🔊';
    button.addEventListener('click', () => speak(text(), 'en-US', button));
    return button;
  }

  function createPanel() {
    const panel = document.createElement('div');
    panel.className = PANEL_CLASS + ' is-hidden';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Kelime anlamı');

    panel.innerHTML = [
      '<div class="dualsub-panel-head">',
      '  <div class="dualsub-panel-title">',
      '    <span class="dualsub-panel-word"></span>',
      '    <span class="dualsub-panel-ipa"></span>',
      '  </div>',
      '  <div class="dualsub-panel-actions">',
      '    <button type="button" class="dualsub-panel-btn dualsub-play-btn dualsub-play-mini" title="Videoyu sürdür" aria-label="Videoyu sürdür">▶</button>',
      '    <button type="button" class="dualsub-panel-btn dualsub-us-btn" title="Amerikan telaffuzu" aria-label="Amerikan telaffuzu">US</button>',
      '    <button type="button" class="dualsub-panel-btn dualsub-uk-btn" title="İngiliz telaffuzu" aria-label="İngiliz telaffuzu">UK</button>',
      '    <button type="button" class="dualsub-panel-btn dualsub-star-btn" title="Kelimeyi kütüphaneye kaydet" aria-pressed="false">☆</button>',
      '    <button type="button" class="dualsub-panel-btn dualsub-close-btn" title="Kapat" aria-label="Kapat">×</button>',
      '  </div>',
      '</div>',
      '<div class="dualsub-panel-meaning is-loading">Anlam yükleniyor…</div>',
      '<div class="dualsub-panel-meta">',
      '  <span class="dualsub-panel-pos"></span>',
      '  <span class="dualsub-panel-source"></span>',
      '</div>',
      '<div class="dualsub-panel-context is-hidden">',
      '  <div class="dualsub-panel-context-label">Geçtiği cümle</div>',
      '  <div class="dualsub-panel-context-en"></div>',
      '  <div class="dualsub-panel-context-tr"></div>',
      '</div>',
      '<div class="dualsub-panel-sentences">',
      '  <div class="dualsub-panel-sentences-head">',
      '    <span>' + SENTENCE_COUNT + ' örnek cümle</span>',
      '    <button type="button" class="dualsub-panel-btn dualsub-refresh-btn" title="Yeni cümleler getir">↻ Yeni</button>',
      '  </div>',
      '  <div class="dualsub-panel-sentences-body"></div>',
      '</div>',
      '<div class="dualsub-panel-foot">',
      '  <button type="button" class="dualsub-panel-btn dualsub-play-btn">▶ Videoyu sürdür</button>',
      '</div>'
    ].join('');

    const find = (selector) => panel.querySelector(selector);

    keepFromPlayer(panel);
    // A mouse click must not leave focus on a card button: the next Space would
    // press it again (removing a star) instead of resuming the video.
    panel.addEventListener('mousedown', (event) => {
      if (event.target.closest('button')) {
        event.preventDefault();
      }
    });
    // Space and Enter press the focused card button; the player must not also
    // read them as play/pause. Escape still has to reach the page listener.
    panel.addEventListener('keydown', (event) => {
      if (event.key === ' ' || event.key === 'Enter') {
        event.stopPropagation();
      }
    });
    find('.dualsub-panel-context-label').appendChild(
      sayButton(() => find('.dualsub-panel-context-en').textContent));

    return {
      el: panel,
      wordEl: find('.dualsub-panel-word'),
      ipaEl: find('.dualsub-panel-ipa'),
      meaningEl: find('.dualsub-panel-meaning'),
      posEl: find('.dualsub-panel-pos'),
      sourceEl: find('.dualsub-panel-source'),
      contextEl: find('.dualsub-panel-context'),
      contextEn: find('.dualsub-panel-context-en'),
      contextTr: find('.dualsub-panel-context-tr'),
      sentencesEl: find('.dualsub-panel-sentences'),
      sentencesBody: find('.dualsub-panel-sentences-body'),
      sentencesBtn: find('.dualsub-refresh-btn'),
      starBtn: find('.dualsub-star-btn'),
      usBtn: find('.dualsub-us-btn'),
      ukBtn: find('.dualsub-uk-btn'),
      playBtns: panel.querySelectorAll('.dualsub-play-btn'),
      closeBtn: find('.dualsub-close-btn')
    };
  }

  function renderSentences(container, sentences, customMessage) {
    container.textContent = '';

    if (!Array.isArray(sentences) || !sentences.length) {
      const empty = document.createElement('div');
      empty.className = 'dualsub-sentence-empty';
      empty.textContent = customMessage || 'Cümle bulunamadı.';
      container.appendChild(empty);
      return;
    }

    const list = document.createElement('ol');
    list.className = 'dualsub-sentence-list';

    for (const [index, sentence] of sentences.entries()) {
      const item = document.createElement('li');
      item.className = 'dualsub-sentence';
      // The sentences arrive one after another; see styles.css.
      item.style.setProperty('--dualsub-order', index);

      const en = document.createElement('div');
      en.className = 'dualsub-sentence-en';
      en.textContent = sentence.en || '';

      const tr = document.createElement('div');
      tr.className = 'dualsub-sentence-tr';
      tr.textContent = sentence.tr || '';

      item.appendChild(en);
      item.appendChild(tr);
      item.appendChild(sayButton(() => sentence.en || ''));

      if (sentence.level) {
        const level = document.createElement('span');
        level.className = 'dualsub-sentence-level';
        level.textContent = sentence.level;
        item.appendChild(level);
      }

      list.appendChild(item);
    }

    if (sentences.length < SENTENCE_COUNT) {
      const note = document.createElement('div');
      note.className = 'dualsub-sentence-note';
      note.textContent = 'Yalnızca ' + sentences.length + ' cümle doğrulanabildi.';
      list.appendChild(note);
    }

    container.appendChild(list);
  }

  function attachPanel(panel, handlers) {
    const state = {
      word: null,
      starred: false,
      sentences: [],
      sentencesLoaded: false,
      sentencesToken: 0,
      lookupToken: 0,
      source: null,
      aiDone: false
    };

    function setStarred(isStarred) {
      state.starred = Boolean(isStarred);
      panel.starBtn.textContent = state.starred ? '★' : '☆';
      panel.starBtn.classList.toggle('is-starred', state.starred);
      panel.starBtn.setAttribute('aria-pressed', String(state.starred));
    }

    function setSentencesLoading(message) {
      panel.sentencesBody.textContent = '';
      const loading = document.createElement('div');
      loading.className = 'dualsub-sentence-loading';
      loading.textContent = message || 'Örnek cümleler hazırlanıyor…';
      panel.sentencesBody.appendChild(loading);
      for (let i = 0; i < SENTENCE_COUNT; i += 1) {
        const row = document.createElement('div');
        row.className = 'dualsub-skeleton';
        row.setAttribute('aria-hidden', 'true');
        panel.sentencesBody.appendChild(row);
      }
    }

    function showSentenceFailure(message, canRetry) {
      panel.sentencesBody.textContent = '';
      const box = document.createElement('div');
      box.className = 'dualsub-sentence-error';
      box.textContent = message;
      panel.sentencesBody.appendChild(box);

      if (canRetry) {
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'dualsub-panel-btn dualsub-retry-btn';
        retry.textContent = 'Tekrar dene';
        retry.addEventListener('click', () => loadSentences());
        panel.sentencesBody.appendChild(retry);
      }
    }

    function loadSentences() {
      const word = state.word;
      if (!word) {
        return;
      }

      const token = ++state.sentencesToken;
      panel.sentencesBtn.disabled = true;
      setSentencesLoading();

      Promise.resolve(handlers.sentences
        ? handlers.sentences(word, state.source && state.source.sentence)
        : null)
        .then((response) => {
          if (token !== state.sentencesToken || state.word !== word) {
            return;
          }

          const sentences = Array.isArray(response) ? response : (response && response.sentences);
          const warning = (response && response.warning) || '';
          const reason = (response && response.error) || '';
          const transport = DS.messaging.getLastError && DS.messaging.getLastError();

          if (Array.isArray(sentences) && sentences.length) {
            state.sentences = sentences;
            state.sentencesLoaded = true;
            renderSentences(panel.sentencesBody, sentences);
            panel.sentencesBtn.textContent = '↻ Yeni';

            if (warning) {
              const note = document.createElement('div');
              note.className = 'dualsub-sentence-note';
              note.textContent = warning;
              panel.sentencesBody.appendChild(note);
            }
            return;
          }

          state.sentences = [];
          state.sentencesLoaded = false;

          const message = transport
            ? 'Arka plan servisine ulaşılamadı: ' + transport
            : (warning || reason || 'Örnek cümleler şu an alınamadı. Ücretsiz kaynaklar yanıt vermiyor olabilir.');
          showSentenceFailure(message, true);
        })
        .catch((error) => {
          if (token !== state.sentencesToken || state.word !== word) {
            return;
          }
          showSentenceFailure(
            String(error && error.message ? error.message : error),
            true
          );
        })
        .then(() => {
          if (token === state.sentencesToken) {
            panel.sentencesBtn.disabled = false;
          }
        });
    }

    function setMeaning(text, className) {
      const changed = panel.meaningEl.textContent !== text;
      panel.meaningEl.textContent = text;
      panel.meaningEl.className = 'dualsub-panel-meaning' + (className || '');
      if (changed) {
        DS.motion.reveal(panel.meaningEl);
      }
    }

    // The card opens out of the clicked word, and the word flies to the title.
    // Boxes come from layout values, not from getBoundingClientRect: the card is
    // already scaling at this point and would report a moving target.
    function openFrom(wordRect) {
      if (!wordRect || !wordRect.width) {
        panel.el.style.transformOrigin = '';
        return;
      }
      const left = parseFloat(panel.el.style.left) - panel.el.offsetWidth / 2;
      const top = global.innerHeight - parseFloat(panel.el.style.bottom) - panel.el.offsetHeight;
      panel.el.style.transformOrigin = (wordRect.left + wordRect.width / 2 - left) + 'px ' +
        (wordRect.top + wordRect.height / 2 - top) + 'px';

      const target = { left: left + panel.el.clientLeft, top: top + panel.el.clientTop, height: panel.wordEl.offsetHeight,
        host: panel.el.parentElement };
      for (let el = panel.wordEl; el && el !== panel.el; el = el.offsetParent) {
        target.left += el.offsetLeft;
        target.top += el.offsetTop;
      }
      DS.motion.fly(wordRect, panel.wordEl, target);
    }

    function show(word, anchorRect, source, wordRect) {
      state.word = word;
      state.sentences = [];
      state.sentencesLoaded = false;
      state.sentencesToken += 1;
      state.source = source || null;
      state.aiDone = false;
      const lookupToken = ++state.lookupToken;

      panel.wordEl.textContent = word;
      panel.ipaEl.textContent = '';
      panel.meaningEl.textContent = 'Anlam yükleniyor…';
      panel.meaningEl.className = 'dualsub-panel-meaning is-loading';
      panel.posEl.textContent = '';
      panel.sourceEl.textContent = '';
      setStarred(false);
      state.owner=undefined;
      panel.starBtn.disabled=!!handlers.isStarred;

      if (source && source.sentence) {
        panel.contextEl.classList.remove('is-hidden');
        panel.contextEn.textContent = source.sentence;
        panel.contextTr.textContent = source.trSentence || '';
        panel.contextTr.classList.toggle('is-hidden', !source.trSentence);
      } else {
        panel.contextEl.classList.add('is-hidden');
      }

      panel.el.classList.remove('is-hidden');
      setSentencesLoading();
      position(anchorRect);
      panel.el.scrollTop = 0;
      openFrom(wordRect);

      Promise.resolve()
        .then(() => (handlers.lookup ? handlers.lookup(word, source && source.sentence) : null))
        .then((result) => {
          if (lookupToken !== state.lookupToken || state.word !== word) {
            return;
          }

          if (result && !result.error) {
            const meanings = DS.stemmer.uniqueMeanings(result.meanings);
            setMeaning(meanings.length ? meanings.join(' · ') : 'Anlam bulunamadı.',
              meanings.length ? '' : ' is-empty');
            panel.posEl.textContent = result.partOfSpeech || '';
            panel.ipaEl.textContent = result.ipa || '';
            DS.motion.reveal(panel.posEl.parentElement, 60);
            DS.motion.reveal(panel.ipaEl, 60);
            panel.sourceEl.textContent = result.matchedForm
              ? '(' + result.matchedForm + ' kökünden)'
              : '';
            return;
          }

          const failure = DS.messaging.getLastError && DS.messaging.getLastError();
          panel.meaningEl.textContent = failure
            ? 'Sözlüğe ulaşılamadı.'
            : 'Anlam bulunamadı.';
          panel.meaningEl.className = 'dualsub-panel-meaning is-empty';
          panel.posEl.textContent = failure || '';
        })
        .catch((error) => {
          if (lookupToken !== state.lookupToken || state.word !== word) {
            return;
          }
          panel.meaningEl.textContent = 'Anlam alınamadı.';
          panel.meaningEl.className = 'dualsub-panel-meaning is-empty';
          panel.posEl.textContent = String(error && error.message ? error.message : error);
        });

      // Context-aware meanings arrive after the fast lookup and upgrade the
      // card in place. This is the same two-stage pattern the learning site
      // uses, so a slow free AI never blocks the first answer.
      if (source && source.sentence && handlers.refine) {
        Promise.resolve(handlers.refine(word, source.sentence))
          .then((refined) => {
            if (!refined || lookupToken !== state.lookupToken || state.word !== word ||
              state.aiDone) {
              return;
            }
            if (Array.isArray(refined.meanings) && refined.meanings.length) {
              state.aiDone = true;
              setMeaning(DS.stemmer.uniqueMeanings(refined.meanings).join(' · '));
              if (refined.partOfSpeech && !panel.posEl.textContent) {
                panel.posEl.textContent = refined.partOfSpeech;
              }
              panel.sourceEl.textContent = 'bağlama göre';
            }
          })
          .catch(() => {});
      }

      if (handlers.isStarred) {
        Promise.resolve(handlers.isStarred(word))
          .then((isStarred) => {
            if (state.lookupToken === lookupToken) {
              state.owner=isStarred?.owner ?? null;
              panel.starBtn.disabled=false;
              setStarred(isStarred?.starred ?? isStarred);
            }
          })
          .catch(() => {});
      }

      // The sentences load immediately: they are the main learning content of
      // this panel. The worker rotates them, so reopening a word shows new ones.
      loadSentences();

      return state;
    }

    function hide() {
      state.word = null;
      state.sentencesToken += 1;
      panel.el.classList.add('is-hidden');
      if (handlers.onHide) {
        handlers.onHide();
      }
    }

    // The card is placed from the subtitle block's rectangle only. It used to
    // fall back to its own rectangle when the sentences arrived, which moved it
    // up by its full height. The height is also reserved when the card opens, so
    // late content (the sentences, a refined meaning) fills the card and
    // scrolls inside it instead of pushing the word away from the reader.
    function position(anchorRect) {
      if (!anchorRect || !anchorRect.width) {
        return;
      }

      const gap = 8;
      const margin = 8;
      const viewportHeight = global.innerHeight;
      const viewportWidth = global.innerWidth;
      const available = Math.max(0, viewportHeight - margin * 2);
      const above = anchorRect.top - gap - margin;

      // Small windows leave little room above the subtitle. Rather than a card
      // that is cut off at the top, let it cover the subtitle that was clicked.
      const height = Math.min(CARD_HEIGHT, available, Math.max(above, CARD_MIN_HEIGHT));
      const bottom = Math.max(margin, Math.min(
        viewportHeight - anchorRect.top + gap,
        viewportHeight - margin - height
      ));

      panel.el.classList.toggle('is-compact', height < COMPACT_BELOW);
      panel.el.style.height = height + 'px';
      panel.el.style.bottom = bottom + 'px';

      const half = panel.el.offsetWidth / 2;
      const center = anchorRect.left + anchorRect.width / 2;
      panel.el.style.left = Math.max(
        half + margin,
        Math.min(center, viewportWidth - half - margin)
      ) + 'px';
    }

    panel.closeBtn.addEventListener('click', hide);

    panel.usBtn.addEventListener('click', () => {
      if (state.word) {
        speak(state.word, 'en-US', panel.usBtn);
      }
    });

    panel.ukBtn.addEventListener('click', () => {
      if (state.word) {
        speak(state.word, 'en-GB', panel.ukBtn);
      }
    });

    panel.sentencesBtn.addEventListener('click', () => {
      if (state.word) {
        loadSentences();
      }
    });

    panel.playBtns.forEach((button) => button.addEventListener('click', () => {
      hide();
      if (handlers.onPlay) {
        handlers.onPlay();
      }
    }));

    panel.starBtn.addEventListener('click', () => {
      const word = state.word;
      if (!word) {
        return;
      }

      const next = !state.starred;
      const starToken = state.lookupToken;
      setStarred(next);
      if (next) {
        DS.motion.burst(panel.starBtn);
      }

      if (handlers.setStarred) {
        panel.starBtn.disabled=true;
        Promise.resolve(handlers.setStarred(word, next, state.source, state.sentences, state.owner))
          .then((result) => {
            if (!result && state.lookupToken === starToken) {
              panel.sourceEl.textContent = DS.messaging.getLastError() || "Kelime kaydedilemedi.";
              setStarred(!next);
            }
          })
          .catch(() => {
            if (state.lookupToken === starToken) {
              setStarred(!next);
            }
          }).finally(()=>{ if(state.lookupToken === starToken) panel.starBtn.disabled=false; });
      }
    });

    return {
      el: panel.el,
      show: show,
      hide: hide,
      position: position,
      isOpen: () => !panel.el.classList.contains('is-hidden'),
      currentWord: () => state.word
    };
  }

  DS.panel = {
    createPanel: createPanel,
    attachPanel: attachPanel,
    keepFromPlayer: keepFromPlayer,
    speak: speak,
    renderSentences: renderSentences
  };
})(typeof self !== 'undefined' ? self : this);
