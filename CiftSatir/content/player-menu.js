/* The ÇiftSatır logo on the video player, and the settings menu it opens.

   The menu is ui/popup.html in an iframe, so there is one settings screen and
   one piece of code behind it. It lives apart from the subtitle pipeline: the
   logo has to stay when subtitles are switched off, or they could not be
   switched on again. */
(function (global) {
  'use strict';

  const DS = (global.DualSub = global.DualSub || {});
  // Not global.chrome: in Firefox content scripts the API is not on window.
  if (DS.menuInstalled || typeof chrome === 'undefined' || !chrome.runtime?.getURL) {
    return;
  }
  DS.menuInstalled = true;

  const MARK = 'data-dualsub-menu';
  const WIDTH = 362;
  const BUTTON = 40;
  const IDLE_MS = 2500;
  const youtube = /(^|\.)youtube(-nocookie)?\.com$/.test(global.location.hostname);
  const siteKind = DS.logoRules.siteKind(global.location.hostname);
  if (siteKind === 'clip') {
    return;
  }

  let video = null;
  let launcher = null;
  let button = null;
  let panel = null;
  let frame = null;
  let contentHeight = 620;
  let movedAt = 0;
  let hovering = false;
  let opening = false;

  // A closed shadow root keeps the page's styles out and the menu's address
  // private. Player shortcuts must not see the clicks.
  function createHost(kind, css) {
    const host = document.createElement('div');
    host.setAttribute(MARK, kind);
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = css;
    root.appendChild(style);
    for (const name of ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'keydown', 'keyup', 'wheel']) {
      host.addEventListener(name, (event) => event.stopPropagation());
    }
    return { host: host, root: root };
  }

  function createLauncher(inControls) {
    const css = inControls
      ? ':host{all:initial;display:inline-block;width:48px;height:100%;vertical-align:top}' +
        'button{all:unset;box-sizing:border-box;width:100%;height:100%;display:grid;place-items:center;cursor:pointer;opacity:.92}' +
        'img{width:24px;height:24px;border-radius:6px}'
      : ':host{all:initial;position:fixed;z-index:2147483647;width:' + BUTTON + 'px;height:' + BUTTON + 'px;transition:opacity .2s}' +
        'button{all:unset;box-sizing:border-box;width:100%;height:100%;display:grid;place-items:center;cursor:pointer;' +
        'border-radius:11px;background:rgba(16,16,16,.72);box-shadow:0 2px 10px rgba(0,0,0,.45)}' +
        'img{width:28px;height:28px;border-radius:7px}';
    const made = createHost(inControls ? 'controls' : 'floating', css + 'button:hover{opacity:1}button:focus-visible{outline:2px solid #ffd23f;outline-offset:-2px}');

    button = document.createElement('button');
    button.type = 'button';
    button.title = 'ÇiftSatır altyazı ayarları';
    button.setAttribute('aria-label', 'ÇiftSatır altyazı ayarları');
    button.setAttribute('aria-expanded', 'false');
    const logo = document.createElement('img');
    logo.alt = '';
    logo.src = chrome.runtime.getURL('ui/logo.svg');
    button.appendChild(logo);
    button.addEventListener('click', (event) => {
      event.preventDefault();
      if (panel) {
        close();
      } else {
        open();
      }
    });
    made.root.appendChild(button);
    made.host.addEventListener('pointerenter', () => { hovering = true; });
    made.host.addEventListener('pointerleave', () => { hovering = false; movedAt = Date.now(); });
    return made.host;
  }

  async function open() {
    // The Android app shows its own settings panel outside the page.
    if (DS.externalMenu) {
      DS.externalMenu();
      return;
    }
    if (opening || panel || !video) {
      return;
    }
    opening = true;
    const answer = await DS.messaging.send({ type: 'menu-ticket' }, 5000);
    opening = false;
    if (!answer?.ticket || panel || !video) {
      return;
    }

    const made = createHost('panel',
      ':host{all:initial;position:fixed;z-index:2147483647}' +
      'iframe{display:block;width:100%;height:100%;border:0;border-radius:14px;background:#101010;' +
      'box-shadow:0 14px 40px rgba(0,0,0,.6);color-scheme:dark}');
    frame = document.createElement('iframe');
    frame.title = 'ÇiftSatır ayarları';
    frame.src = chrome.runtime.getURL('ui/popup.html') + '?menu=' + encodeURIComponent(answer.ticket);
    made.root.appendChild(frame);
    panel = made.host;
    DS.overlay.resolveOverlayHost(video).appendChild(panel);
    button.setAttribute('aria-expanded', 'true');
    place();
  }

  function close() {
    panel?.remove();
    panel = null;
    frame = null;
    button?.setAttribute('aria-expanded', 'false');
    movedAt = Date.now();
  }

  function remove() {
    close();
    launcher?.remove();
    launcher = null;
    button = null;
    hovering = false;
  }

  function wantsLogo(candidate) {
    const lines = DS.subtitleFacts ? DS.subtitleFacts(candidate) : {};
    return DS.logoRules.wantsLogo(siteKind, {
      english: lines.english,
      subtitles: lines.subtitles || Array.from(candidate.textTracks || [])
        .some((track) => track.kind === 'subtitles' || track.kind === 'captions'),
      siteOff: lines.siteOff,
      stream: typeof MediaStream === 'function' && candidate.srcObject instanceof MediaStream,
      width: candidate.videoWidth,
      height: candidate.videoHeight,
      duration: candidate.duration
    });
  }

  function findVideo() {
    if (youtube && !/^\/(watch|embed|live)(\/|$)/.test(global.location.pathname)) {
      return null;
    }
    let best = null;
    let bestArea = 0;
    for (const candidate of document.querySelectorAll('video')) {
      // Decorative background loops are not players.
      if (candidate.loop && candidate.muted && !candidate.controls) {
        continue;
      }
      const rect = DS.overlay.getVisibleVideoRect(candidate);
      if (!rect || rect.width < 240 || rect.height < 135) {
        continue;
      }
      const style = global.getComputedStyle(candidate);
      if (style.visibility === 'hidden' || style.display === 'none') {
        continue;
      }
      if (!youtube && !wantsLogo(candidate)) {
        continue;
      }
      if (rect.width * rect.height > bestArea) {
        best = candidate;
        bestArea = rect.width * rect.height;
      }
    }
    return best;
  }

  // YouTube has room in its own control bar; everywhere else the logo floats on
  // the top left corner of the picture, where players rarely put anything.
  function mount() {
    const controls = youtube ? video.closest('.html5-video-player')?.querySelector('.ytp-right-controls') : null;
    const parent = controls || DS.overlay.resolveOverlayHost(video);
    const kind = controls ? 'controls' : 'floating';

    if (launcher && launcher.getAttribute(MARK) !== kind) {
      remove();
    }
    if (!launcher) {
      launcher = createLauncher(Boolean(controls));
      movedAt = Date.now();
    }
    if (launcher.parentNode !== parent) {
      if (controls) {
        parent.prepend(launcher);
      } else {
        parent.appendChild(launcher);
      }
    }
  }

  function place() {
    if (!video || !launcher) {
      return;
    }
    const rect = DS.overlay.getVisibleVideoRect(video);
    if (!rect) {
      return;
    }
    const inControls = launcher.getAttribute(MARK) === 'controls';

    if (!inControls) {
      launcher.style.left = rect.left + 12 + 'px';
      launcher.style.top = rect.top + 12 + 'px';
      const visible = Boolean(panel) || hovering || video.paused || Date.now() - movedAt < IDLE_MS;
      // Firefox keeps touches on a video with native controls from the page, so
      // a hidden logo could never be brought back there: dim it instead.
      const dimmed = !visible && video.controls && global.matchMedia('(hover: none)').matches;
      launcher.style.opacity = visible ? '1' : dimmed ? '0.45' : '0';
      launcher.style.pointerEvents = visible || dimmed ? 'auto' : 'none';
    }

    if (!panel) {
      return;
    }
    const width = Math.min(WIDTH, global.innerWidth - 16);
    const anchor = launcher.getBoundingClientRect();
    let left;
    let top;
    let height;
    if (inControls) {
      height = Math.min(contentHeight, Math.max(200, anchor.top - 16));
      top = Math.max(8, anchor.top - 8 - height);
      left = anchor.right - width;
    } else {
      top = anchor.bottom + 8;
      // A small embedded player has no room under the logo, so cover it.
      if (global.innerHeight - top - 8 < Math.min(contentHeight, 320)) {
        top = 8;
      }
      height = Math.min(contentHeight, global.innerHeight - top - 8);
      left = anchor.left;
    }
    panel.style.left = Math.max(8, Math.min(left, global.innerWidth - width - 8)) + 'px';
    panel.style.top = top + 'px';
    panel.style.width = width + 'px';
    panel.style.height = height + 'px';
  }

  function update() {
    if (!chrome.runtime?.id) {
      // The extension was reloaded; this instance can no longer serve the menu.
      global.clearInterval(timer);
      remove();
      return;
    }
    const next = findVideo();
    if (next !== video) {
      close();
      video = next;
    }
    if (!video) {
      remove();
      return;
    }
    mount();
    place();
  }

  for (const stale of document.querySelectorAll('[' + MARK + ']')) {
    stale.remove();
  }

  function wake(event) {
    if (!video || !launcher) {
      return;
    }
    const rect = video.getBoundingClientRect();
    if (event.clientX >= rect.left && event.clientX <= rect.right &&
        event.clientY >= rect.top && event.clientY <= rect.bottom) {
      movedAt = Date.now();
      place();
    }
  }
  document.addEventListener('pointermove', wake, { capture: true, passive: true });
  // A tap on a touch screen has no pointermove. Waiting for pointerup keeps the
  // same tap from landing on the logo it has just revealed.
  document.addEventListener('pointerup', (event) => {
    if (event.pointerType === 'touch') {
      global.setTimeout(() => wake(event), 50);
    }
  }, { capture: true, passive: true });

  document.addEventListener('pointerdown', (event) => {
    if (!panel) {
      return;
    }
    const path = event.composedPath();
    if (!path.includes(panel) && !path.includes(launcher)) {
      close();
    }
  }, true);

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && panel) {
      close();
    }
  });

  // Moving an iframe reloads it, so the menu closes when the screen mode changes.
  document.addEventListener('fullscreenchange', () => {
    close();
    update();
  });
  document.addEventListener('scroll', place, { capture: true, passive: true });
  global.addEventListener('resize', place);

  global.addEventListener('message', (event) => {
    if (!frame || event.source !== frame.contentWindow) {
      return;
    }
    if (event.data?.dualsubMenu === 'close') {
      close();
    } else if (event.data?.dualsubMenu === 'height' && Number.isFinite(event.data.value)) {
      contentHeight = Math.max(200, event.data.value);
      place();
    }
  });

  const timer = global.setInterval(update, 500);
  update();
})(typeof self !== 'undefined' ? self : this);
