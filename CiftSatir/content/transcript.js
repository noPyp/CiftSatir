(function (global) {
  'use strict';

  const DS = (global.DualSub = global.DualSub || {});

  // Every subtitle line in a list beside the picture. Clicking a line jumps to
  // it. It lives in a closed shadow root, like the settings menu, so the page's
  // styles stay out and player shortcuts do not see the clicks.

  const CSS =
    ':host{all:initial;position:fixed;z-index:2147483646;display:flex;flex-direction:column;' +
    'background:rgba(16,16,16,.95);color:#faf9f5;border-radius:12px;overflow:hidden;' +
    'box-shadow:0 14px 40px rgba(0,0,0,.6);font:13px/1.4 "Segoe UI",Arial,sans-serif}' +
    'header{display:flex;align-items:center;justify-content:space-between;padding:8px 8px 8px 12px;' +
    'border-bottom:1px solid #343432;font-weight:700}' +
    'button{all:unset;box-sizing:border-box;cursor:pointer}' +
    'header button{width:28px;height:28px;text-align:center;border-radius:7px;font-size:18px}' +
    'p{margin:0;padding:8px 12px;color:#b4b3ac;font-size:12px}' +
    'p[hidden]{display:none}' +
    'ol{flex:1;overflow-y:auto;margin:0;padding:4px;list-style:none;position:relative;' +
    'scrollbar-width:thin;scrollbar-color:#50504c transparent}' +
    'li button{display:block;width:100%;padding:6px 8px;border-radius:8px;border-left:3px solid transparent}' +
    'button:hover{background:#282826}' +
    'button:focus-visible{outline:2px solid #ffd23f;outline-offset:-2px}' +
    'li button[aria-current=true]{background:#3c3217;border-left-color:#ffd23f}' +
    'time{color:#ffd23f;font-size:11px;margin-right:6px;font-variant-numeric:tabular-nums}' +
    'small{display:block;color:#fff0b8;opacity:.8;font-size:12px}';

  function clock(seconds) {
    const total = Math.max(0, Math.floor(seconds));
    const two = (value) => String(value).padStart(2, '0');
    const hours = Math.floor(total / 3600);
    return (hours ? hours + ':' + two(Math.floor(total / 60) % 60) : Math.floor(total / 60)) + ':' + two(total % 60);
  }

  function create(getContext, onJump) {
    let host = null;
    let list = null;
    let note = null;
    let timer = 0;
    let rows = [];
    let signature = '';
    let current = -1;
    let ticks = 0;

    function cuesOf(store) {
      return store.has('en') ? store.get('en') : store.get('tr');
    }

    function fillTurkish(store) {
      if (!store.has('en')) return;
      for (const row of rows) {
        const pair = store.pairAt((row.cue.start + row.cue.end) / 2);
        const text = pair.tr ? pair.tr.text : '';
        if (row.tr.textContent !== text) row.tr.textContent = text;
      }
    }

    function build(store, cues) {
      list.textContent = '';
      current = -1;
      rows = cues.map((cue) => {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        const time = document.createElement('time');
        time.textContent = clock(cue.start);
        const text = document.createElement('span');
        text.textContent = cue.text;
        const tr = document.createElement('small');
        button.append(time, text, tr);
        button.addEventListener('click', () => onJump(cue.start));
        item.appendChild(button);
        list.appendChild(item);
        return { cue: cue, button: button, tr: tr };
      });
      fillTurkish(store);
    }

    function place(video) {
      const parent = DS.overlay.resolveOverlayHost(video);
      if (host.parentNode !== parent) parent.appendChild(host);
      const rect = DS.overlay.getVisibleVideoRect(video);
      if (!rect) return;
      const width = Math.min(340, Math.max(220, rect.width * 0.4), global.innerWidth - 16);
      const height = Math.min(Math.max(220, rect.height - 16), global.innerHeight - 16);
      host.style.width = width + 'px';
      host.style.height = height + 'px';
      host.style.left = Math.max(8, Math.min(rect.left + rect.width - width - 8, global.innerWidth - width - 8)) + 'px';
      host.style.top = Math.max(8, Math.min(rect.top + 8, global.innerHeight - height - 8)) + 'px';
    }

    function update() {
      const context = getContext();
      if (!context) {
        close();
        return;
      }
      const store = context.store;
      const cues = cuesOf(store);
      place(context.video);

      const first = cues[0];
      const last = cues[cues.length - 1];
      const next = cues.length
        ? [cues.length, first.start, first.text, last.start, last.text].join('|')
        : 'empty';
      if (next !== signature) {
        signature = next;
        build(store, cues);
      } else if (ticks % 4 === 0) {
        // Translated lines arrive while the list is already open.
        fillTurkish(store);
      }
      ticks += 1;

      const meta = store.metaFor('en');
      const message = !cues.length
        ? 'Bu videoda henüz altyazı yok.'
        : meta && meta.confidence === 'live'
          ? 'Bu kaynak altyazıyı satır satır veriyor; dökümün tamamı alınamıyor.'
          : '';
      note.textContent = message;
      note.hidden = !message;

      const now = Number(context.video.currentTime) || 0;
      let index = -1;
      for (let i = 0; i < rows.length && rows[i].cue.start <= now + 0.01; i += 1) index = i;
      if (index !== current) {
        rows[current]?.button.removeAttribute('aria-current');
        current = index;
        const row = rows[index];
        if (row) {
          row.button.setAttribute('aria-current', 'true');
          // Only the list scrolls; scrollIntoView would move the page as well.
          if (!list.matches(':hover')) {
            list.scrollTop = row.button.parentElement.offsetTop - list.clientHeight / 2 + row.button.offsetHeight / 2;
          }
        }
      }
    }

    function open() {
      if (host || !getContext()) return Boolean(host);
      host = document.createElement('div');
      host.setAttribute('data-dualsub-menu', 'transcript');
      const root = host.attachShadow({ mode: 'closed' });
      const style = document.createElement('style');
      style.textContent = CSS;
      const header = document.createElement('header');
      const title = document.createElement('span');
      title.textContent = 'Altyazı dökümü';
      const shut = document.createElement('button');
      shut.type = 'button';
      shut.textContent = '×';
      shut.setAttribute('aria-label', 'Dökümü kapat');
      shut.addEventListener('click', close);
      header.append(title, shut);
      note = document.createElement('p');
      note.hidden = true;
      list = document.createElement('ol');
      root.append(style, header, note, list);
      for (const name of ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'keyup', 'wheel']) {
        host.addEventListener(name, (event) => event.stopPropagation());
      }
      // Enter and space belong to the focused line, not to the player. Other
      // keys go on, so the subtitle shortcuts keep working.
      host.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') close();
        if (event.key === 'Escape' || event.key === 'Enter' || event.key === ' ') event.stopPropagation();
      });
      signature = '';
      rows = [];
      ticks = 0;
      update();
      timer = global.setInterval(update, 250);
      return true;
    }

    function close() {
      if (timer) global.clearInterval(timer);
      timer = 0;
      host?.remove();
      host = list = note = null;
      rows = [];
    }

    return {
      open: open,
      close: close,
      isOpen: () => Boolean(host),
      toggle() {
        if (host) {
          close();
          return false;
        }
        return open();
      }
    };
  }

  DS.transcript = { create: create };
})(typeof self !== 'undefined' ? self : this);
