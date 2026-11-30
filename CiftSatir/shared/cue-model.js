(function (global) {
  'use strict';

  const DS = (global.DualSub = global.DualSub || {});
  const { MIN_CUE_DURATION } = DS.constants;

  let nextCueId = 1;

  function normalizeCue(raw) {
    const start = Number(raw.start);
    const end = Number(raw.end);
    const text = String(raw.text == null ? '' : raw.text).trim();

    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !text) {
      return null;
    }

    return {
      id: nextCueId++,
      start: start,
      end: Math.max(end, start + MIN_CUE_DURATION),
      text: text,
      words: Array.isArray(raw.words) ? raw.words : null
    };
  }

  function normalizeCues(rawCues) {
    if (!Array.isArray(rawCues)) {
      return [];
    }

    const cues = [];
    for (const raw of rawCues) {
      const cue = normalizeCue(raw);
      if (cue) {
        cues.push(cue);
      }
    }

    cues.sort((a, b) => a.start - b.start || a.end - b.end);

    // Resolve overlapping and back-to-back duplicate cues. YouTube ASR tracks
    // routinely keep a rolling cue's `end` 2-4 seconds past the next cue's
    // `start`; without clamping, binary search can land on an older cue during
    // fast speech and jump backwards/forwards between overlapping lines.
    const clean = [];
    for (const cue of cues) {
      const prev = clean.length ? clean[clean.length - 1] : null;
      if (!prev) {
        clean.push(cue);
        continue;
      }

      if (prev.text === cue.text && cue.start <= prev.end + 0.05) {
        prev.end = Math.max(prev.end, cue.end);
        continue;
      }

      if (cue.start === prev.start) {
        // Simultaneous distinct cues (e.g. two speakers in an SRT): combine
        // onto one clean cue so neither disappears and timings stay disjoint.
        if (!prev.text.includes(cue.text)) {
          prev.text = prev.text + ' ' + cue.text;
        }
        prev.end = Math.max(prev.end, cue.end);
        continue;
      }

      if (prev.end > cue.start) {
        prev.end = cue.start;
      }

      if (prev.end <= prev.start) {
        clean[clean.length - 1] = cue;
      } else {
        clean.push(cue);
      }
    }

    return clean;
  }

  // Binary search for the latest cue covering `time` (`start <= time < end`).
  // Called on every timeupdate (~4x/sec) against tracks that can hold >1500
  // cues, so a linear scan is worth avoiding. Using upper-bound search on
  // `start` guarantees deterministic results even if a caller passes raw
  // overlapping cues directly.
  function findIndexAt(cues, time) {
    if (!Array.isArray(cues) || !cues.length) {
      return -1;
    }

    let low = 0;
    let high = cues.length - 1;
    let candidate = -1;

    while (low <= high) {
      const mid = (low + high) >> 1;
      if (cues[mid].start <= time) {
        candidate = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    if (candidate === -1) {
      return -1;
    }

    if (time < cues[candidate].end) {
      return candidate;
    }

    // Fallback for callers that pass un-normalized overlapping cues: walk back
    // a couple of entries in case an earlier cue extends past a short cue.
    for (let i = candidate - 1; i >= 0 && i >= candidate - 4; i -= 1) {
      if (time >= cues[i].start && time < cues[i].end) {
        return i;
      }
    }

    return -1;
  }

  // Holds the two subtitle channels for one video and answers "what is showing
  // at time T" for each of them.
  class CueStore {
    constructor() {
      this.channels = { en: [], tr: [] };
      this.meta = { en: null, tr: null };
    }

    set(kind, rawCues, meta) {
      if (kind !== 'en' && kind !== 'tr') {
        return;
      }

      this.channels[kind] = normalizeCues(rawCues);
      this.meta[kind] = meta || null;
    }

    get(kind) {
      return this.channels[kind] || [];
    }

    metaFor(kind) {
      return this.meta[kind] || null;
    }

    has(kind) {
      return this.get(kind).length > 0;
    }

    isEmpty() {
      return !this.has('en') && !this.has('tr');
    }

    at(kind, time) {
      const cues = this.get(kind);
      const index = findIndexAt(cues, time);
      return index === -1 ? null : cues[index];
    }

    // Offset all cues in a channel, used by the [ / ] sync nudge.
    shift(kind, deltaSeconds) {
      const cues = this.get(kind);
      for (const cue of cues) {
        cue.start += deltaSeconds;
        cue.end += deltaSeconds;
      }
    }

    clear() {
      this.channels = { en: [], tr: [] };
      this.meta = { en: null, tr: null };
    }
  }

  DS.CueStore = CueStore;
  DS.cueModel = {
    CueStore: CueStore,
    normalizeCues: normalizeCues,
    findIndexAt: findIndexAt
  };
})(typeof self !== 'undefined' ? self : this);
