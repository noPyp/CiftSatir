(function (global) {
  'use strict';

  const DS = (global.DualSub = global.DualSub || {});

  // One motion language for the overlay: things settle, they do not bounce or
  // blink. Only opacity, translate and scale are animated, so a running film is
  // never re-laid out, and every effect ends in the element's normal style.
  // With "reduce motion" switched on nothing here runs.
  const SETTLE = 'cubic-bezier(.16, 1, .3, 1)';
  const FLIGHT_MS = 420;
  const LINE_GAP_MS = 450;

  function reduced() {
    return Boolean(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function play(element, frames, options) {
    if (!element || typeof element.animate !== 'function' || reduced()) {
      return null;
    }
    return element.animate(frames, Object.assign({ duration: 260, easing: SETTLE }, options));
  }

  // New text settles into place: the meaning, the word class, the IPA.
  function reveal(element, delay) {
    return play(element, [{ opacity: 0, translate: '0 6px' }, { opacity: 1, translate: '0 0' }],
      { duration: 320, delay: delay || 0, fill: 'backwards' });
  }

  // A subtitle line eases in instead of snapping. It is readable from the first
  // frame, and rolling captions that only grow by a word are left alone.
  function line(element, previous, next) {
    if (!element || !next || next === previous) {
      return;
    }
    const now = Date.now();
    const rolling = previous && (next.startsWith(previous) || previous.startsWith(next));
    const recent = now - (element.__dualsubLineAt || 0) < LINE_GAP_MS;
    element.__dualsubLineAt = now;
    if (!rolling && !recent) {
      play(element, [{ opacity: 0.3, translate: '0 5px' }, { translate: '0 0' }], { duration: 240 });
    }
  }

  // The clicked word leaves the subtitle and lands in the card's title.
  // `target` is the title's final box, since the card itself is still opening.
  function fly(from, title, target) {
    if (!from || !from.height || !target.height || reduced() || typeof title.animate !== 'function') {
      return;
    }
    const clone = title.cloneNode(true);
    clone.classList.add('dualsub-flying-word');
    clone.setAttribute('aria-hidden', 'true');
    clone.style.left = target.left + 'px';
    clone.style.top = target.top + 'px';
    target.host.appendChild(clone);

    // Same width and same centre line as the subtitle word, so the first frame
    // covers it exactly whatever the subtitle's size.
    const scale = from.width / (clone.offsetWidth || from.width);
    const x = from.left - target.left;
    const y = from.top + from.height / 2 - target.height * scale / 2 - target.top;
    const timing = { duration: FLIGHT_MS, easing: SETTLE };
    const flight = clone.animate([
      { translate: x + 'px ' + y + 'px', scale: String(scale) },
      { translate: '0 0', scale: '1' }
    ], timing);
    title.animate([{ opacity: 0 }, { opacity: 0 }], { duration: FLIGHT_MS });
    const done = () => clone.remove();
    flight.finished.then(done, done);
  }

  // Starring a word: the star presses in, springs back and throws a few sparks.
  function burst(button) {
    if (!play(button, [{ scale: '1' }, { scale: '.8', offset: 0.25 }, { scale: '1.18', offset: 0.6 }, { scale: '1' }],
      { duration: 420, easing: 'ease-out' })) {
      return;
    }
    for (let i = 0; i < 8; i += 1) {
      const spark = document.createElement('i');
      spark.className = 'dualsub-spark';
      spark.setAttribute('aria-hidden', 'true');
      button.appendChild(spark);
      const angle = (i * Math.PI) / 4;
      const reach = i % 2 ? 15 : 21;
      const flight = spark.animate([
        { translate: '0 0', scale: '1', opacity: 1 },
        { translate: Math.cos(angle) * reach + 'px ' + Math.sin(angle) * reach + 'px', scale: '.2', opacity: 0 }
      ], { duration: 520, delay: 90, easing: SETTLE, fill: 'both' });
      const done = () => spark.remove();
      flight.finished.then(done, done);
    }
  }

  DS.motion = { reduced, reveal, line, fly, burst };
})(typeof self !== 'undefined' ? self : this);
