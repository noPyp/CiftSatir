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

  // Aligns a secondary subtitle track (Turkish) onto the exact [start, end]
  // intervals of the primary anchor track (English), so both lines appear and
  // disappear simultaneously instead of flickering out of sync.
  //
  // Handles:
  //   - slight per-cue offset (+/- 0.1..1.2s) via maximum overlap matching
  //   - large constant systematic shift (up to +/- 8.0s) via coarse+fine drift estimation
  //   - gradual FPS/ad-break drift across long videos via windowed local refinement
  //   - multiple short TR cues inside one EN cue (joined cleanly)
  //   - one long TR cue spanning two adjacent EN cues (carried across both)
  //   - small non-overlapping gaps (snapped to the nearest unassigned EN cue)
  //
  // Runs in O(N + M) using a two-pointer sweep over the sorted cue lists.
  function scoreOffsetWindow(anchorCues, samples, offset) {
    let totalRatio = 0;
    let matched = 0;
    let aIdx = 0;
    for (let i = 0; i < samples.length; i += 1) {
      const tStart = samples[i].start + offset;
      const tEnd = samples[i].end + offset;
      const tDur = Math.max(0.05, tEnd - tStart);
      while (aIdx < anchorCues.length && anchorCues[aIdx].end <= tStart) {
        aIdx += 1;
      }
      let best = 0;
      for (let j = aIdx; j < anchorCues.length && anchorCues[j].start < tEnd; j += 1) {
        const ov = Math.min(anchorCues[j].end, tEnd) - Math.max(anchorCues[j].start, tStart);
        if (ov > best) {
          best = ov;
        }
      }
      if (best > 0) {
        matched += 1;
        totalRatio += Math.min(1, best / tDur);
      }
    }
    return { matched: matched, avgRatio: samples.length ? totalRatio / samples.length : 0 };
  }

  function estimateDrift(anchorCues, targetCues, baseOffset, maxSearch) {
    if (anchorCues.length < 5 || targetCues.length < 5) {
      return baseOffset || 0;
    }

    const center = Number(baseOffset) || 0;
    const radius = Number(maxSearch) > 0 ? Number(maxSearch) : 8.0;

    const step = Math.max(1, Math.floor(targetCues.length / 90));
    const samples = [];
    for (let i = 0; i < targetCues.length; i += step) {
      samples.push(targetCues[i]);
    }

    // If the two tracks already align well at the baseline offset, keep it.
    const baseline = scoreOffsetWindow(anchorCues, samples, center);
    if (baseline.matched >= samples.length * 0.75 && baseline.avgRatio >= 0.62) {
      return center;
    }

    // Build candidate offsets from pairs within +/- radius (binned to 0.2s).
    const bins = new Map();
    let aStartIdx = 0;
    for (let i = 0; i < samples.length; i += 1) {
      const tMid = (samples[i].start + samples[i].end) * 0.5 + center;
      while (aStartIdx < anchorCues.length && (anchorCues[aStartIdx].start + anchorCues[aStartIdx].end) * 0.5 < tMid - radius - 0.3) {
        aStartIdx += 1;
      }
      for (let j = aStartIdx; j < anchorCues.length; j += 1) {
        const aMid = (anchorCues[j].start + anchorCues[j].end) * 0.5;
        const delta = aMid - tMid;
        if (delta > radius + 0.3) {
          break;
        }
        if (Math.abs(delta) >= 0.15 && Math.abs(delta) <= radius) {
          const bucket = Math.round((center + delta) * 5) / 5;
          bins.set(bucket, (bins.get(bucket) || 0) + 1);
        }
      }
    }

    if (!bins.size) {
      return center;
    }

    // Evaluate the top 8 densest coarse buckets, then fine-tune in 0.05s steps.
    const topBuckets = Array.from(bins.entries())
      .sort((a, b) => b[1] - a[1] || Math.abs(a[0] - center) - Math.abs(b[0] - center))
      .slice(0, 8);

    let bestOffset = center;
    let bestScore = baseline.avgRatio;
    for (const [candidate] of topBuckets) {
      const res = scoreOffsetWindow(anchorCues, samples, candidate);
      if (res.matched >= samples.length * 0.55 && res.avgRatio > bestScore + 0.12) {
        bestScore = res.avgRatio;
        bestOffset = candidate;
      }
    }

    if (bestOffset !== center) {
      for (let fine = -0.15; fine <= 0.151; fine += 0.05) {
        const probe = Math.round((bestOffset + fine) * 100) / 100;
        const res = scoreOffsetWindow(anchorCues, samples, probe);
        if (res.matched >= samples.length * 0.55 && res.avgRatio > bestScore + 0.01) {
          bestScore = res.avgRatio;
          bestOffset = probe;
        }
      }
    }

    return bestOffset;
  }

  // Computes per-cue drift offsets for long videos where Turkish subtitles
  // gradually drift relative to English (e.g. 23.976 vs 25 fps or ad-cut
  // differences), falling back to globalDrift when a section already aligns.
  function computeTargetDrifts(anchorCues, targetCues, globalDrift) {
    const count = targetCues.length;
    const drifts = new Array(count).fill(globalDrift);
    if (count < 40 || anchorCues.length < 40) {
      return drifts;
    }

    const windowSize = 40;
    for (let start = 0; start < count; start += windowSize) {
      const end = Math.min(count, start + windowSize);
      if (end - start < 10) {
        break;
      }
      const slice = targetCues.slice(start, end);
      const local = estimateDrift(anchorCues, slice, globalDrift, 2.5);
      if (local !== globalDrift) {
        for (let i = start; i < end; i += 1) {
          drifts[i] = local;
        }
      }
    }

    return drifts;
  }

  function alignToAnchor(anchorCues, targetCues) {
    if (!Array.isArray(anchorCues) || !anchorCues.length || !Array.isArray(targetCues) || !targetCues.length) {
      return Array.isArray(targetCues) ? targetCues : [];
    }

    // Fast path: already locked to anchor timings (e.g. auto-translate output).
    let alreadyExact = true;
    let checkIdx = 0;
    for (let i = 0; i < targetCues.length; i += 1) {
      const t = targetCues[i];
      while (checkIdx < anchorCues.length && anchorCues[checkIdx].start < t.start - 0.002) {
        checkIdx += 1;
      }
      const a = anchorCues[checkIdx];
      if (!a || Math.abs(a.start - t.start) > 0.002 || Math.abs(a.end - t.end) > 0.002) {
        alreadyExact = false;
        break;
      }
    }
    if (alreadyExact) {
      return targetCues.map((cue) => ({
        id: cue.id,
        start: cue.start,
        end: cue.end,
        text: cue.text,
        words: cue.words || null
      }));
    }

    const globalDrift = estimateDrift(anchorCues, targetCues, 0, 20.0);
    const targetDrifts = computeTargetDrifts(anchorCues, targetCues, globalDrift);
    const primary = new Array(anchorCues.length);
    const spanning = new Array(anchorCues.length);
    const unmatched = [];

    let aCursor = 0;
    for (let ti = 0; ti < targetCues.length; ti += 1) {
      const t = targetCues[ti];
      const drift = targetDrifts[ti];
      const tStart = t.start + drift;
      const tEnd = t.end + drift;
      const tMid = (tStart + tEnd) * 0.5;

      // Reset cursor backwards if local drift jumped slightly earlier.
      while (aCursor > 0 && anchorCues[aCursor - 1].end > tStart) {
        aCursor -= 1;
      }
      while (aCursor < anchorCues.length && anchorCues[aCursor].end <= tStart) {
        aCursor += 1;
      }

      let bestAnchor = -1;
      let bestOverlap = 0;
      let bestMidDist = Infinity;
      const overlaps = [];

      for (let ai = aCursor; ai < anchorCues.length && anchorCues[ai].start < tEnd; ai += 1) {
        const a = anchorCues[ai];
        const ov = Math.min(a.end, tEnd) - Math.max(a.start, tStart);
        if (ov <= 0) {
          continue;
        }
        const aDur = Math.max(0.05, a.end - a.start);
        const aMid = (a.start + a.end) * 0.5;
        const midDist = Math.abs(aMid - tMid);
        overlaps.push({ ai: ai, ov: ov, aRatio: ov / aDur });

        if (ov > bestOverlap + 0.001 || (Math.abs(ov - bestOverlap) <= 0.001 && midDist < bestMidDist)) {
          bestOverlap = ov;
          bestMidDist = midDist;
          bestAnchor = ai;
        }
      }

      if (bestAnchor !== -1) {
        if (!primary[bestAnchor]) {
          primary[bestAnchor] = [];
        }
        primary[bestAnchor].push(t);

        // If one long Turkish cue spans adjacent English cues, carry it as a
        // fallback for those cues when they have no cue of their own so every
        // English cue stays paired with its Turkish translation.
        for (const item of overlaps) {
          if (item.ai !== bestAnchor && item.aRatio >= 0.20 && item.ov >= 0.15) {
            if (!spanning[item.ai] || item.ov > spanning[item.ai].ov) {
              spanning[item.ai] = { cue: t, ov: item.ov };
            }
          }
        }
      } else {
        unmatched.push({ cue: t, tStart: tStart, tEnd: tEnd, tMid: tMid });
      }
    }

    // Second pass: snap slightly-offset non-overlapping TR cues (<= 1.8s gap)
    // to the nearest unassigned EN cue so short lines never drop out. Never
    // emit standalone TR cues into English silence: TR is strictly locked to
    // EN's [start, end] schedule so both lines appear and disappear together.
    let snapCursor = 0;
    for (let ui = 0; ui < unmatched.length; ui += 1) {
      const item = unmatched[ui];
      while (snapCursor > 0 && anchorCues[snapCursor - 1].end >= item.tStart - 2.2) {
        snapCursor -= 1;
      }
      while (snapCursor < anchorCues.length && anchorCues[snapCursor].end < item.tStart - 2.2) {
        snapCursor += 1;
      }

      let bestFreeIdx = -1;
      let bestFreeDist = Infinity;

      for (let ai = snapCursor; ai < anchorCues.length && anchorCues[ai].start <= item.tEnd + 2.2; ai += 1) {
        const a = anchorCues[ai];
        const gap = item.tEnd <= a.start
          ? a.start - item.tEnd
          : (item.tStart >= a.end ? item.tStart - a.end : 0);
        if (gap <= 1.8 && !primary[ai] && !spanning[ai]) {
          const midDist = Math.abs(((a.start + a.end) * 0.5) - item.tMid);
          if (midDist < bestFreeDist) {
            bestFreeDist = midDist;
            bestFreeIdx = ai;
          }
        }
      }

      if (bestFreeIdx !== -1) {
        primary[bestFreeIdx] = [item.cue];
      }
    }

    const aligned = [];
    for (let ai = 0; ai < anchorCues.length; ai += 1) {
      const a = anchorCues[ai];
      let text = '';
      if (primary[ai] && primary[ai].length) {
        const seen = new Set();
        const parts = [];
        for (const item of primary[ai]) {
          const piece = String(item.text || '').trim();
          if (piece && !seen.has(piece)) {
            seen.add(piece);
            parts.push(piece);
          }
        }
        text = parts.join(' ');
      } else if (spanning[ai] && spanning[ai].cue) {
        text = String(spanning[ai].cue.text || '').trim();
      }

      if (text) {
        aligned.push({
          start: a.start,
          end: a.end,
          text: text
        });
      }
    }

    return normalizeCues(aligned);
  }

  // Locks a single live Turkish DOM cue onto the currently active (or imminent)
  // English cue when a full timed English track owns the EN channel, so the
  // Turkish line ends when the English line ends instead of hanging for 3600s.
  function lockLiveToAnchor(anchorCues, liveCues) {
    if (!Array.isArray(anchorCues) || !anchorCues.length || !Array.isArray(liveCues) || !liveCues.length) {
      return liveCues;
    }

    const out = [];
    for (const cue of liveCues) {
      const probe = cue.start + 0.25;
      let idx = findIndexAt(anchorCues, probe);
      if (idx === -1) {
        idx = findIndexAt(anchorCues, cue.start);
      }
      if (idx === -1) {
        // Check if an English cue starts within 0.6s of the live paint.
        for (let i = 0; i < anchorCues.length; i += 1) {
          if (anchorCues[i].start >= cue.start && anchorCues[i].start <= cue.start + 0.6) {
            idx = i;
            break;
          }
          if (anchorCues[i].start > cue.start + 0.6) {
            break;
          }
        }
      }
      if (idx !== -1) {
        out.push({
          start: anchorCues[idx].start,
          end: anchorCues[idx].end,
          text: cue.text
        });
      }
    }

    return normalizeCues(out);
  }

  // Locks a timed Turkish track onto live English cues (e.g. Netflix DOM or
  // dom-caption) so Turkish strictly starts and ends with the English cue even
  // when English arrives live. Open-ended live cues (>30s) match only the
  // single Turkish cue at the live cue's start rather than swallowing the rest
  // of the track.
  function alignToLiveAnchor(liveEnCues, targetCues) {
    if (!Array.isArray(liveEnCues) || !liveEnCues.length || !Array.isArray(targetCues) || !targetCues.length) {
      return [];
    }

    const hasOpenEnded = liveEnCues.some((cue) => cue && (cue.end - cue.start) > 30);
    if (!hasOpenEnded) {
      return alignToAnchor(liveEnCues, targetCues);
    }

    const out = [];
    for (const en of liveEnCues) {
      if (!en) {
        continue;
      }
      if ((en.end - en.start) <= 30) {
        const sub = alignToAnchor([en], targetCues);
        for (const item of sub) {
          out.push(item);
        }
        continue;
      }

      let idx = findIndexAt(targetCues, en.start + 0.25);
      if (idx === -1) {
        idx = findIndexAt(targetCues, en.start);
      }
      if (idx === -1) {
        let bestDist = Infinity;
        for (let i = 0; i < targetCues.length; i += 1) {
          const t = targetCues[i];
          const gap = t.end <= en.start
            ? en.start - t.end
            : (t.start >= en.start ? t.start - en.start : 0);
          if (gap <= 1.2 && gap < bestDist) {
            bestDist = gap;
            idx = i;
          }
          if (t.start > en.start + 1.5) {
            break;
          }
        }
      }
      if (idx !== -1) {
        out.push({
          start: en.start,
          end: en.end,
          text: targetCues[idx].text
        });
      }
    }

    return normalizeCues(out);
  }

  // Holds the two subtitle channels for one video and answers "what is showing
  // at time T" for each of them.
  class CueStore {
    constructor() {
      this.channels = { en: [], tr: [] };
      this.rawChannels = { en: [], tr: [] };
      this.meta = { en: null, tr: null };
      this.offset = { en: 0, tr: 0 };
      this.fallbackTranslations = null;
    }

    setFallbackTranslations(map) {
      this.fallbackTranslations = map || null;
    }

    _lookupFallback(text) {
      if (!text || !this.fallbackTranslations) {
        return '';
      }
      if (typeof this.fallbackTranslations.get === 'function') {
        return String(this.fallbackTranslations.get(text) || '').trim();
      }
      return String(this.fallbackTranslations[text] || '').trim();
    }

    _applyOffset(cues, delta) {
      if (!delta || !Array.isArray(cues)) {
        return;
      }
      for (const cue of cues) {
        if (!cue) {
          continue;
        }
        cue.start += delta;
        cue.end += delta;
      }
    }

    _syncTurkishToEnglish() {
      const en = this.channels.en;
      const rawTr = this.rawChannels.tr;
      const enMeta = this.meta.en;
      const trMeta = this.meta.tr;

      if (!rawTr.length) {
        this.channels.tr = [];
        return;
      }

      if (!en.length || (trMeta && trMeta.source === 'auto-translate')) {
        this.channels.tr = rawTr;
        return;
      }

      const enIsLive = Boolean(enMeta && enMeta.confidence === 'live');
      const trIsLive = Boolean(trMeta && trMeta.confidence === 'live');

      if (enIsLive) {
        this.channels.tr = alignToLiveAnchor(en, rawTr);
        return;
      }

      if (trIsLive) {
        this.channels.tr = lockLiveToAnchor(en, rawTr);
        return;
      }

      this.channels.tr = alignToAnchor(en, rawTr);
    }

    // Returns English cues that do not yet have a matching Turkish cue on the
    // exact same [start, end] interval, so auto-translate can seamlessly fill
    // missing lines in a partial or gappy Turkish track.
    uncoveredEnglishCues() {
      const en = this.channels.en;
      const tr = this.channels.tr;
      if (!en.length) {
        return [];
      }
      if (!tr.length) {
        return en.slice();
      }
      const missing = [];
      let tIdx = 0;
      for (let i = 0; i < en.length; i += 1) {
        const a = en[i];
        while (tIdx < tr.length && tr[tIdx].start < a.start - 0.05) {
          tIdx += 1;
        }
        const t = tr[tIdx];
        const matched = Boolean(
          t &&
          Math.abs(t.start - a.start) <= 0.05 &&
          Math.abs(t.end - a.end) <= 0.05 &&
          t.text
        );
        if (!matched) {
          missing.push(a);
        }
      }
      return missing;
    }

    set(kind, rawCues, meta) {
      if (kind !== 'en' && kind !== 'tr') {
        return;
      }

      const normalized = normalizeCues(rawCues);
      const isAutoTr = Boolean(meta && meta.source === 'auto-translate');
      const isLive = Boolean(meta && meta.confidence === 'live');
      const savedOffset = this.offset[kind] || 0;
      if (savedOffset && !isAutoTr && (!isLive || meta.source === 'youtube-dom')) {
        this._applyOffset(normalized, savedOffset);
      }

      this.rawChannels[kind] = normalized;
      this.meta[kind] = meta || null;

      if (kind === 'en') {
        this.channels.en = normalized;
        if (this.rawChannels.tr.length && (!this.meta.tr || this.meta.tr.source !== 'auto-translate')) {
          this._syncTurkishToEnglish();
        }
      } else {
        this._syncTurkishToEnglish();
      }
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

    // Returns the synchronized { en, tr } pair at `time`. Whenever English owns
    // the timeline, Turkish is strictly gated on the active English cue so both
    // lines always share the exact same [start, end] and appear/disappear on
    // the exact same frame.
    pairAt(time) {
      if (!this.has('en')) {
        return {
          en: null,
          tr: this.has('tr') ? this.at('tr', time) : null
        };
      }

      const en = this.at('en', time);
      if (!en) {
        return { en: null, tr: null };
      }

      let tr = this.has('tr') ? this.at('tr', time) : null;
      if (!tr && this.has('tr') && (en.end - en.start) < 60) {
        const mid = (en.start + en.end) * 0.5;
        const candidate = this.at('tr', mid);
        if (candidate && Math.abs(candidate.start - en.start) <= 0.05 && Math.abs(candidate.end - en.end) <= 0.05) {
          tr = candidate;
        }
      }

      // If a matched TR cue still differs in boundary, clamp it strictly to
      // EN's exact [start, end] so Turkish never leads or trails English.
      if (tr && (Math.abs(tr.start - en.start) > 0.002 || Math.abs(tr.end - en.end) > 0.002)) {
        tr = { id: tr.id, start: en.start, end: en.end, text: tr.text };
      }

      // Gap-fill: when a real Turkish track missed this English cue, fall back
      // to any cached translation locked onto EN's exact [start, end].
      if (!tr) {
        const fallback = this._lookupFallback(en.text);
        if (fallback) {
          tr = { id: -en.id, start: en.start, end: en.end, text: fallback };
        }
      }

      return { en: en, tr: tr };
    }

    getOffset(kind) {
      return this.offset[kind || 'en'] || 0;
    }

    // Offset all cues in a channel, used by the [ / ] sync nudge. Stored so
    // late cue updates (cuechange / HLS appends) keep the user's sync setting.
    // Whenever English owns the timeline, aligned Turkish cues stay strictly
    // locked to English's [start, end] without double-shifting if the caller
    // shifts both channels.
    shift(kind, deltaSeconds) {
      if (kind !== 'en' && kind !== 'tr') {
        return;
      }
      const delta = Number(deltaSeconds) || 0;
      if (!delta) {
        return;
      }

      const isAutoTr = Boolean(this.meta.tr && this.meta.tr.source === 'auto-translate');
      if (kind === 'tr' && this.has('en')) {
        this.offset.tr = Math.round(((this.offset.tr || 0) + delta) * 1000) / 1000;
        if (isAutoTr) {
          return;
        }
        this._applyOffset(this.rawChannels.tr, delta);
        this._syncTurkishToEnglish();
        return;
      }

      this.offset[kind] = Math.round(((this.offset[kind] || 0) + delta) * 1000) / 1000;
      const seen = new Set();
      for (const list of [this.channels[kind], this.rawChannels[kind]]) {
        if (!Array.isArray(list)) {
          continue;
        }
        for (const cue of list) {
          if (!cue || seen.has(cue)) {
            continue;
          }
          seen.add(cue);
          cue.start += delta;
          cue.end += delta;
        }
      }

      if (kind === 'en' && this.channels.tr.length) {
        this._applyOffset(this.channels.tr, delta);
      }
    }

    resetShift() {
      const enOff = this.offset.en || 0;
      const trOff = this.offset.tr || 0;
      if (enOff) {
        this.shift('en', -enOff);
      }
      if (trOff && !this.has('en')) {
        this.shift('tr', -trOff);
      } else if (trOff && this.has('en') && !(this.meta.tr && this.meta.tr.source === 'auto-translate')) {
        this._applyOffset(this.rawChannels.tr, -trOff);
        this._syncTurkishToEnglish();
      }
      this.offset = { en: 0, tr: 0 };
    }

    clear() {
      this.channels = { en: [], tr: [] };
      this.rawChannels = { en: [], tr: [] };
      this.meta = { en: null, tr: null };
      this.offset = { en: 0, tr: 0 };
    }
  }

  DS.CueStore = CueStore;
  DS.cueModel = {
    CueStore: CueStore,
    normalizeCues: normalizeCues,
    findIndexAt: findIndexAt,
    alignToAnchor: alignToAnchor
  };
})(typeof self !== 'undefined' ? self : this);
