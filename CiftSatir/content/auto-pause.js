(function (global) {
  'use strict';

  const DS = (global.DualSub = global.DualSub || {});

  // Pauses the video just before each English line ends, so the line is still on
  // screen while it is read. Pressing play continues to the next line.
  //
  // A line is "armed" while it is being spoken and fires once. After the pause
  // the time is already past the firing point, so the same line cannot arm
  // again; going back to its start arms it again.

  const TICK_MS = 30;
  // How early to pause, in seconds of video at normal speed.
  const LEAD = 0.1;
  // Further past the end than this is a jump, not playback.
  const LATE = 0.6;

  function create(getContext) {
    let timer = 0;
    let armed = null;

    function tick() {
      const context = getContext();
      if (!context) {
        armed = null;
        return;
      }
      const video = context.video;
      const store = context.store;
      if (video.paused || video.ended || video.seeking) {
        return;
      }

      // A line read off the screen as it appears has no known end.
      const meta = store.metaFor('en');
      if (!store.has('en') || (meta && meta.confidence === 'live')) {
        armed = null;
        return;
      }

      const now = Number(video.currentTime) || 0;
      const rate = Math.max(1, Number(video.playbackRate) || 1);
      const lead = LEAD * rate;

      if (armed) {
        if (armed.video !== video || now < armed.start - 0.2 || now > armed.end + LATE * rate) {
          armed = null;
        } else if (now >= armed.end - lead) {
          armed = null;
          video.pause();
          return;
        }
      }

      const cue = store.at('en', now);
      if (cue && now < cue.end - lead) {
        armed = { video: video, start: cue.start, end: cue.end };
      }
    }

    return {
      set(on) {
        if (on && !timer) {
          timer = global.setInterval(tick, TICK_MS);
        } else if (!on && timer) {
          global.clearInterval(timer);
          timer = 0;
          armed = null;
        }
      },
      tick: tick
    };
  }

  DS.autoPause = { create: create };
})(typeof self !== 'undefined' ? self : this);
