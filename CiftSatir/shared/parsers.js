(function (global) {
  'use strict';

  const DS = (global.DualSub = global.DualSub || {});

  // "HH:MM:SS,mmm" (SRT) or "HH:MM:SS.mmm" / "MM:SS.mmm" (VTT).
  // SRT uses a comma for the decimal separator; VTT uses a dot. One pattern
  // accepts both so neither parser needs its own timing code.
  const TIMESTAMP_RE = /^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/;
  const INLINE_TIMESTAMP_RE = /<\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}>/g;
  const HTML_TAG_RE = /<\/?[a-zA-Z][^>]*>/g;
  const ASS_OVERRIDE_RE = /\{\\[^}]*\}/g;

  const VTT_BLOCK_PREFIXES = ['WEBVTT', 'NOTE', 'STYLE', 'REGION'];

  function stripBom(text) {
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  }

  function normalizeNewlines(text) {
    return String(text).replace(/\r\n?/g, '\n');
  }

  function parseTimestamp(value) {
    if (typeof value !== 'string') {
      return null;
    }

    const match = TIMESTAMP_RE.exec(value.trim());
    if (!match) {
      return null;
    }

    const hours = match[1] ? Number(match[1]) : 0;
    const minutes = Number(match[2]);
    const seconds = Number(match[3]);
    const fraction = match[4] ? Number(match[4].padEnd(3, '0')) : 0;

    if (minutes > 59 || seconds > 59) {
      return null;
    }

    return hours * 3600 + minutes * 60 + seconds + fraction / 1000;
  }

  // Strips VTT inline timestamps, HTML-ish styling tags, ASS override blocks and
  // resolves the few entities that show up in subtitle files.
  function cleanCueText(raw) {
    return String(raw)
      .replace(INLINE_TIMESTAMP_RE, '')
      .replace(ASS_OVERRIDE_RE, '')
      .replace(HTML_TAG_RE, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&quot;/gi, '"')
      .replace(/&#0*39;|&apos;/gi, "'")
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&amp;/gi, '&')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Not every timed text is a subtitle. Players expose internal bookkeeping as
  // `kind="metadata"` TextTracks (HLS discontinuity tags, ID3/EMSG payloads,
  // "chapter" markers) and some of them stringify an object into cue text. Such
  // a cue was read as dialogue and painted on screen - the visible symptom was
  // a giant JSON blob instead of a sentence:
  //   {"metadataType":"discontinuity","tag":"DISCONTINUITY",...}
  // The check is deliberately conservative: it only rejects text that cannot be
  // spoken dialogue, so ordinary lines (including ones made mostly of numbers,
  // names or punctuation) still pass.
  const NON_DIALOGUE_KEYS = /"(?:metadataType|discontinuitySequence|cueType|PTS|tag|payload|segment)"\s*:/i;
  const LETTER_RE = /[A-Za-zÀ-ÖØ-öø-ÿĀ-žĞÜŞİÖÇğüşıöç]/g;

  function looksLikeDialogue(value) {
    const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
    if (text.length < 2) {
      return false;
    }

    // A JSON object/array printed as a subtitle line. A bracketed sound
    // description ("[sighs] ...") is legitimate dialogue, so the bracket form is
    // only rejected when the text actually parses as JSON.
    if (/^[[{]/.test(text)) {
      try {
        JSON.parse(text);
        return false;
      } catch (error) {
        // Not JSON; keep checking as ordinary text.
      }
    }
    if (NON_DIALOGUE_KEYS.test(text) && /[{}"]/.test(text)) {
      return false;
    }
    // HLS playlist tags and player telemetry.
    if (/^#EXT/.test(text) || /^\[?(?:ADS?|AD-|SCTE|EMSG|ID3)\b/i.test(text)) {
      return false;
    }
    if (/^(?:data|blob):/.test(text)) {
      return false;
    }
    // A "key=value key=value" dump (player telemetry), not speech.
    const assignments = (text.match(/(?:^|\s)[A-Za-z][\w.-]*=/g) || []).length;
    if (assignments >= 2) {
      return false;
    }

    const letters = (text.match(LETTER_RE) || []).length;
    if (letters < 2) {
      return false;
    }
    // A real sentence is mostly letters, spaces and punctuation. A serialized
    // object or a key=value dump is mostly structural characters.
    return letters / text.length >= 0.35;
  }

  function filterDialogue(cues) {
    if (!Array.isArray(cues)) {
      return [];
    }
    return cues.filter((cue) => cue && looksLikeDialogue(cue.text));
  }

  function parseBlocks(text, skipPrefixes) {
    const cues = [];
    const blocks = normalizeNewlines(stripBom(String(text))).split(/\n{2,}/);

    for (const block of blocks) {
      const lines = block
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0);

      if (!lines.length) {
        continue;
      }

      const first = lines[0].toUpperCase();
      if (skipPrefixes.some((prefix) => first.startsWith(prefix))) {
        continue;
      }

      const timingIndex = lines.findIndex((line) => line.includes('-->'));
      if (timingIndex === -1) {
        continue;
      }

      const [rawStart, rawEnd] = lines[timingIndex].split('-->');
      const start = parseTimestamp(rawStart || '');
      // The end side may carry VTT cue settings ("align:start position:10%").
      const end = parseTimestamp(((rawEnd || '').trim().split(/\s+/)[0]) || '');

      if (start === null || end === null || end <= start) {
        continue;
      }

      const cueText = cleanCueText(lines.slice(timingIndex + 1).join(' '));
      if (!cueText) {
        continue;
      }

      cues.push({ start, end, text: cueText });
    }

    cues.sort((a, b) => a.start - b.start || a.end - b.end);
    return cues;
  }

  function parseSRT(text) {
    return parseBlocks(text, []);
  }

  // YouTube's auto-generated WebVTT uses a rolling 2-line window: each cue
  // repeats the previous cue's line above the new line, and inserts 10 ms
  // transition cues carrying only the repeated line. Without deduplicating
  // those overlaps, fast speech mashes two sentences together and flashes
  // duplicate text between cues.
  function cleanRollingVTT(cues) {
    if (!Array.isArray(cues) || cues.length < 2) {
      return cues || [];
    }

    const out = [];
    for (let i = 0; i < cues.length; i += 1) {
      const cue = cues[i];
      if (!cue || !cue.text) {
        continue;
      }

      const duration = cue.end - cue.start;
      const prev = out.length ? out[out.length - 1] : null;

      // Drop ultra-short (<= 50 ms) transition flashes that merely repeat the
      // previous cue or a suffix of it.
      if (prev && duration <= 0.05 && cue.start <= prev.end + 0.15) {
        const strippedFlash = DS.sentenceBuilder && typeof DS.sentenceBuilder.stripOverlap === 'function'
          ? DS.sentenceBuilder.stripOverlap(cue.text, prev.text)
          : (cue.text === prev.text ? '' : cue.text);
        if (!strippedFlash) {
          continue;
        }
      }

      let text = cue.text;
      if (prev && cue.start <= prev.end + 0.3 &&
          DS.sentenceBuilder && typeof DS.sentenceBuilder.stripOverlap === 'function') {
        const stripped = DS.sentenceBuilder.stripOverlap(text, prev.text);
        if (!stripped) {
          // Exact or contained repetition: extend the previous cue slightly if
          // it's contiguous and skip creating a duplicate flashing cue.
          if (cue.start <= prev.end + 0.1) {
            prev.end = Math.max(prev.end, cue.end);
          }
          continue;
        }
        text = stripped;
      }

      if (prev && prev.end > cue.start) {
        prev.end = cue.start;
      }

      out.push({ start: cue.start, end: cue.end, text: text });
    }

    return out;
  }

  // YouTube gives each word a start, but a rolling window end may extend
  // through several seconds of silence. Estimate an end only at a pause or
  // at the last word. All three formats then use the same phrase boundaries.
  function timedWords(pieces, blockEnd) {
    const words = [];
    let sum = 0;
    let count = 0;
    for (const piece of pieces) {
      const previous = words[words.length - 1];
      if (previous) {
        const step = piece.start - previous.start;
        if (step <= 0) {
          previous.text += ' ' + piece.text;
          continue;
        }
        if (step > 0.04 && step <= 1) {
          sum += step;
          count += 1;
        }
      }
      words.push({ start: piece.start, text: piece.text });
    }
    const tail = count ? Math.min(0.55, Math.max(0.24, sum / count)) : 0.35;
    for (let i = 0; i < words.length; i += 1) {
      const word = words[i];
      const next = words[i + 1];
      const boundary = next && next.start - word.start <= 1 ? next.start : word.start + tail;
      word.end = Math.max(word.start + 0.05, Math.min(blockEnd, boundary));
    }
    return words;
  }

  function timedSegments(segments, baseStart, duration) {
    let offset = 0;
    const pieces = segments.map((segment) => {
      offset = Math.max(offset, segment.offset || 0);
      return { start: baseStart + offset, text: segment.text };
    });
    return timedWords(pieces, duration ? baseStart + duration : Infinity);
  }

  // Extracts word-level timings from YouTube auto-generated WebVTT blocks that
  // carry inline karaoke timestamps (`word<00:00:01.200><c> next</c>`). Without
  // this, stripping inline timestamps collapses every phrase onto YouTube's
  // 3-5s rolling window boundaries, making English drift ahead/behind speech.
  function parseWordTimedVTT(text) {
    const blocks = normalizeNewlines(stripBom(String(text))).split(/\n{2,}/);
    const wordCues = [];
    let recentPlain = '';

    const splitInlineLine = (line, blockStart, blockEnd) => {
      const tokenRe = /<(\d{1,2}:\d{2}:\d{2}[.,]\d{1,3})>/g;
      const pieces = [];
      let cursor = 0;
      let currentStart = blockStart;
      let match = tokenRe.exec(line);

      while (match) {
        const chunk = cleanCueText(line.slice(cursor, match.index));
        if (chunk) {
          pieces.push({ start: currentStart, text: chunk });
        }
        const ts = parseTimestamp(match[1]);
        if (ts !== null && ts >= currentStart) {
          currentStart = ts;
        }
        cursor = match.index + match[0].length;
        match = tokenRe.exec(line);
      }

      const tail = cleanCueText(line.slice(cursor));
      if (tail) {
        pieces.push({ start: currentStart, text: tail });
      }

      if (!pieces.length) {
        return [];
      }

      return timedWords(pieces, blockEnd);
    };

    for (const block of blocks) {
      const lines = block
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      if (!lines.length) {
        continue;
      }

      const first = lines[0].toUpperCase();
      if (VTT_BLOCK_PREFIXES.some((prefix) => first.startsWith(prefix))) {
        continue;
      }

      const timingIndex = lines.findIndex((line) => line.includes('-->'));
      if (timingIndex === -1) {
        continue;
      }

      const [rawStart, rawEnd] = lines[timingIndex].split('-->');
      const start = parseTimestamp(rawStart || '');
      const end = parseTimestamp(((rawEnd || '').trim().split(/\s+/)[0]) || '');
      if (start === null || end === null || end <= start) {
        continue;
      }

      const payloadLines = lines.slice(timingIndex + 1);
      const timedLines = payloadLines.filter((line) => /<\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}>/.test(line));

      if (timedLines.length) {
        for (const line of timedLines) {
          const extracted = splitInlineLine(line, start, end);
          for (const item of extracted) {
            wordCues.push(item);
          }
        }
        recentPlain = cleanCueText(timedLines.join(' '));
        continue;
      }

      // Skip YouTube's <= 50 ms scroll-up flash frames that carry no new word
      // timestamps (they only repeat the previous spoken line).
      if (end - start <= 0.05) {
        continue;
      }

      let plain = cleanCueText(payloadLines.join(' '));
      if (!plain) {
        continue;
      }
      if (recentPlain && DS.sentenceBuilder && typeof DS.sentenceBuilder.stripOverlap === 'function') {
        plain = DS.sentenceBuilder.stripOverlap(plain, recentPlain);
        if (!plain) {
          continue;
        }
      }
      const wCount = plain.split(/\s+/).filter(Boolean).length;
      const cappedEnd = Math.min(end, start + Math.max(0.45, Math.min(2.4, wCount * 0.36)));
      wordCues.push({ start: start, end: Math.max(start + 0.05, cappedEnd), text: plain });
      recentPlain = plain;
    }

    if (!wordCues.length) {
      return [];
    }

    wordCues.sort((a, b) => a.start - b.start || a.end - b.end);
    return groupSentences(clampOverlaps(wordCues));
  }

  function isWordTimedVTT(text) {
    const source = String(text || '');
    if (!/<c(?:\.[^>]*)?>/i.test(source)) {
      return false;
    }
    const matches = source.match(INLINE_TIMESTAMP_RE);
    return Boolean(matches && matches.length);
  }

  function parseVTT(text) {
    if (isWordTimedVTT(text)) {
      const parsed = parseWordTimedVTT(text);
      if (parsed.length) {
        return parsed;
      }
    }
    return cleanRollingVTT(parseBlocks(text, VTT_BLOCK_PREFIXES));
  }

  // YouTube's timedtext endpoint answers in formats the VTT/SRT parsers do not
  // read. The player itself uses `json3` (one event per word for auto captions)
  // and `srv3` (an XML transcript). A harvested second-language track may come
  // back in either, and the player's own caption fetch is sniffed too, so both
  // are parsed here.
  //
  // json3 events are word-sized for ASR, but already complete lines for human
  // subtitles. Only word-level tracks should be regrouped into phrases; human
  // tracks keep their exact author-timed boundaries so lines never arrive early
  // or linger late.
  function groupSentences(cues) {
    if (DS.sentenceBuilder) {
      return DS.sentenceBuilder.group(cues, {
        maxWords: 9,
        clauseWords: 5,
        joinGap: 0.35,
        maxDuration: 2.6
      });
    }
    return cues;
  }

  function looksWordLevel(cues) {
    if (!Array.isArray(cues) || cues.length < 2) {
      return false;
    }
    let totalWords = 0;
    const durations = [];
    for (const cue of cues) {
      const words = String(cue.text || '').trim().split(/\s+/).filter(Boolean).length;
      totalWords += words;
      durations.push(Math.max(0, Number(cue.end) - Number(cue.start)));
    }
    durations.sort((a, b) => a - b);
    const medianDur = durations[Math.floor(durations.length / 2)];
    const avgWords = totalWords / cues.length;
    return avgWords <= 2.5 && medianDur <= 1.0;
  }

  // YouTube ASR events carry a 3-5 s rolling display duration that extends well
  // past the next event's start. Clamping raw cue ends before grouping keeps
  // gap detection accurate and prevents consecutive sentences from overlapping.
  function clampOverlaps(cues) {
    for (let i = 0; i < cues.length - 1; i += 1) {
      if (cues[i].end > cues[i + 1].start && cues[i + 1].start > cues[i].start) {
        cues[i].end = cues[i + 1].start;
      }
    }
    return cues;
  }

  function parseJSON3(text) {
    let data = null;
    try {
      data = JSON.parse(stripBom(String(text)));
    } catch (error) {
      return [];
    }

    const events = data && Array.isArray(data.events) ? data.events : [];
    const cues = [];
    let hadWordOffsets = false;

    for (const event of events) {
      if (!event || !Array.isArray(event.segs)) {
        continue;
      }

      const baseStart = Number(event.tStartMs) / 1000;
      const rawDuration = Number(event.dDurationMs) / 1000;
      if (!Number.isFinite(baseStart) || baseStart < 0) {
        continue;
      }
      const hasRawDuration = Number.isFinite(rawDuration) && rawDuration > 0;

      // When segments carry individual `tOffsetMs` offsets (YouTube ASR word
      // timings), emit per-segment cues so sentence boundaries inside a fast
      // rolling event keep exact timestamps instead of collapsing onto baseStart.
      const timedSegs = event.segs
        .map((seg) => ({
          text: cleanCueText(String((seg && seg.utf8) == null ? '' : seg.utf8).replace(/\n+/g, ' ')),
          offset: seg && Number.isFinite(Number(seg.tOffsetMs)) ? Number(seg.tOffsetMs) / 1000 : null
        }))
        .filter((seg) => seg.text);

      if (!timedSegs.length) {
        continue;
      }

      const hasOffsets = timedSegs.length > 1 && timedSegs.some((seg) => seg.offset !== null && seg.offset > 0);
      if (hasOffsets) {
        hadWordOffsets = true;
        cues.push(...timedSegments(timedSegs, baseStart, hasRawDuration ? rawDuration : 0));
      } else {
        const raw = event.segs
          .map((seg) => String((seg && seg.utf8) == null ? '' : seg.utf8))
          .join('')
          .replace(/\n+/g, ' ');
        const cueText = cleanCueText(raw);
        if (cueText) {
          const singleOffset = timedSegs.length === 1 && timedSegs[0].offset !== null && timedSegs[0].offset > 0
            ? timedSegs[0].offset
            : 0;
          const start = baseStart + singleOffset;
          const words = cueText.split(/\s+/).filter(Boolean).length;
          const fallbackDur = Math.max(0.8, Math.min(4.0, words * 0.38));
          const end = hasRawDuration ? Math.max(start + 0.05, baseStart + rawDuration) : start + fallbackDur;
          cues.push({ start: start, end: end, text: cueText, singleEvent: true });
        }
      }
    }

    // In ASR tracks, a lone 1-word event can still carry YouTube's 4-5s rolling
    // display hold. Cap it so a genuine pause after that word is preserved.
    if (hadWordOffsets) {
      for (const cue of cues) {
        if (cue.singleEvent) {
          const wCount = cue.text.split(/\s+/).filter(Boolean).length;
          const maxSpoken = Math.max(0.45, wCount * 0.38);
          if (cue.end - cue.start > maxSpoken && cue.end - cue.start >= 2.2) {
            cue.end = cue.start + maxSpoken;
          }
        }
      }
    }

    const cleaned = cues.map((cue) => ({ start: cue.start, end: cue.end, text: cue.text }));
    cleaned.sort((left, right) => left.start - right.start);
    const clamped = clampOverlaps(cleaned);
    return (hadWordOffsets || looksWordLevel(clamped)) ? groupSentences(clamped) : clamped;
  }

  function parseSRV3(text) {
    const source = normalizeNewlines(stripBom(String(text)));
    const cues = [];
    let hadWordOffsets = false;

    const textPattern = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
    let match = textPattern.exec(source);

    while (match) {
      const attrs = match[1] || '';
      const startMatch = /\bstart\s*=\s*"([^"]+)"/i.exec(attrs);
      const durMatch = /\bdur\s*=\s*"([^"]+)"/i.exec(attrs);
      const start = startMatch ? Number(startMatch[1]) : NaN;
      const duration = durMatch ? Number(durMatch[1]) : 0;
      const cueText = cleanCueText(match[2]);

      if (Number.isFinite(start) && start >= 0 && cueText) {
        cues.push({
          start: start,
          end: start + (Number.isFinite(duration) && duration > 0 ? duration : 0.001),
          text: cueText
        });
      }

      match = textPattern.exec(source);
    }

    // Newer YouTube srv3 (<timedtext format="3">) uses <p t="ms" d="ms"> with
    // optional per-word <s t="offsetMs"> segments.
    if (!cues.length && /<timedtext[\s>]/i.test(source.slice(0, 600))) {
      const pPattern = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
      let pMatch = pPattern.exec(source);
      while (pMatch) {
        const attrs = pMatch[1] || '';
        const tMatch = /\bt\s*=\s*"(\d+)"/i.exec(attrs);
        const dMatch = /\bd\s*=\s*"(\d+)"/i.exec(attrs);
        const baseStart = tMatch ? Number(tMatch[1]) / 1000 : NaN;
        const dur = dMatch ? Number(dMatch[1]) / 1000 : 0;
        if (!Number.isFinite(baseStart) || baseStart < 0) {
          pMatch = pPattern.exec(source);
          continue;
        }
        const hasDur = Number.isFinite(dur) && dur > 0;
        const body = pMatch[2] || '';
        const sPattern = /<s\b([^>]*)>([\s\S]*?)<\/s>/gi;
        const segs = [];
        let sMatch = sPattern.exec(body);
        while (sMatch) {
          const sAttrs = sMatch[1] || '';
          const offMatch = /\bt\s*=\s*"(\d+)"/i.exec(sAttrs);
          const segText = cleanCueText(sMatch[2]);
          if (segText) {
            segs.push({
              text: segText,
              offset: offMatch ? Number(offMatch[1]) / 1000 : null
            });
          }
          sMatch = sPattern.exec(body);
        }

        if (segs.length > 1 && segs.some((s) => s.offset !== null && s.offset > 0)) {
          hadWordOffsets = true;
          cues.push(...timedSegments(segs, baseStart, hasDur ? dur : 0));
        } else {
          const cueText = cleanCueText(body);
          if (cueText) {
            const singleOff = segs.length === 1 && segs[0].offset !== null && segs[0].offset > 0
              ? segs[0].offset
              : 0;
            const start = baseStart + singleOff;
            const words = cueText.split(/\s+/).filter(Boolean).length;
            const fallbackDur = Math.max(0.8, Math.min(4.0, words * 0.38));
            const end = hasDur ? Math.max(start + 0.05, baseStart + dur) : start + fallbackDur;
            cues.push({ start: start, end: end, text: cueText });
          }
        }
        pMatch = pPattern.exec(source);
      }
    }

    cues.sort((left, right) => left.start - right.start);
    const clamped = clampOverlaps(cues);
    return (hadWordOffsets || looksWordLevel(clamped)) ? groupSentences(clamped) : clamped;
  }

  function parseTTMLTime(value, tickRate, frameRate) {
    const raw = String(value == null ? '' : value).trim();
    if (!raw) {
      return null;
    }
    const fps = frameRate > 0 ? frameRate : 30;

    const offsetMatch = /^(\d+(?:\.\d+)?)(h|m|s|ms|f|t)$/i.exec(raw);
    if (offsetMatch) {
      const amount = Number(offsetMatch[1]);
      const unit = offsetMatch[2].toLowerCase();
      if (!Number.isFinite(amount)) {
        return null;
      }
      if (unit === 'h') return amount * 3600;
      if (unit === 'm') return amount * 60;
      if (unit === 's') return amount;
      if (unit === 'ms') return amount / 1000;
      if (unit === 'f') return amount / fps;
      if (unit === 't') return amount / (tickRate > 0 ? tickRate : 10000000);
    }

    // HH:MM:SS:ff (SMPTE frame notation used by some DFXP streams)
    const frameMatch = /^(\d+):(\d{1,2}):(\d{2}):(\d{1,2})$/.exec(raw);
    if (frameMatch) {
      const h = Number(frameMatch[1]);
      const m = Number(frameMatch[2]);
      const s = Number(frameMatch[3]);
      const f = Number(frameMatch[4]);
      if (m <= 59 && s <= 59) {
        return h * 3600 + m * 60 + s + f / fps;
      }
    }

    return parseTimestamp(raw);
  }

  // Parses W3C TTML / DFXP XML subtitles (Netflix, Prime Video, Disney+, BBC).
  function parseTTML(text) {
    const source = normalizeNewlines(stripBom(String(text)));
    const header = source.slice(0, 2000);
    const tickMatch = /tickRate\s*=\s*"(\d+)"/i.exec(header);
    const tickRate = tickMatch ? Number(tickMatch[1]) : 10000000;
    const fpsMatch = /frameRate\s*=\s*"(\d+(?:\.\d+)?)"/i.exec(header);
    let frameRate = fpsMatch ? Number(fpsMatch[1]) : 30;
    const multMatch = /frameRateMultiplier\s*=\s*"(\d+)\s+(\d+)"/i.exec(header);
    if (multMatch && Number(multMatch[2]) > 0) {
      frameRate = frameRate * (Number(multMatch[1]) / Number(multMatch[2]));
    }
    const cues = [];
    const pattern = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
    let match = pattern.exec(source);

    while (match) {
      const attrs = match[1] || '';
      const beginMatch = /\bbegin\s*=\s*"([^"]+)"/i.exec(attrs);
      const endMatch = /\bend\s*=\s*"([^"]+)"/i.exec(attrs);
      const durMatch = /\bdur\s*=\s*"([^"]+)"/i.exec(attrs);

      const start = beginMatch ? parseTTMLTime(beginMatch[1], tickRate, frameRate) : null;
      let end = endMatch ? parseTTMLTime(endMatch[1], tickRate, frameRate) : null;
      if (end === null && start !== null && durMatch) {
        const dur = parseTTMLTime(durMatch[1], tickRate, frameRate);
        if (dur !== null && dur > 0) {
          end = start + dur;
        }
      }

      const rawBody = String(match[2] || '').replace(/<br\s*\/?>/gi, ' ');
      const cueText = cleanCueText(rawBody);

      if (start !== null && end !== null && end > start && cueText) {
        cues.push({ start: start, end: end, text: cueText });
      }

      match = pattern.exec(source);
    }

    cues.sort((a, b) => a.start - b.start || a.end - b.end);
    return cues;
  }

  // Parses SubStation Alpha (.ass / .ssa) dialogue lines.
  function parseASS(text) {
    const lines = normalizeNewlines(stripBom(String(text))).split('\n');
    const cues = [];
    let startIdx = 1;
    let endIdx = 2;
    let textIdx = 9;
    let inEvents = false;

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith(';')) {
        continue;
      }

      if (/^\[Events\]$/i.test(line)) {
        inEvents = true;
        continue;
      }
      if (/^\[.+\]$/.test(line)) {
        inEvents = false;
        continue;
      }

      if (inEvents && /^Format\s*:/i.test(line)) {
        const cols = line.replace(/^Format\s*:/i, '').split(',').map((c) => c.trim().toLowerCase());
        const s = cols.indexOf('start');
        const e = cols.indexOf('end');
        const t = cols.indexOf('text');
        if (s >= 0) startIdx = s;
        if (e >= 0) endIdx = e;
        if (t >= 0) textIdx = t;
        continue;
      }

      if (!/^Dialogue\s*:/i.test(line)) {
        continue;
      }

      const payload = line.replace(/^Dialogue\s*:/i, '').trim();
      // The final Text field may contain commas, so split only up to textIdx.
      const parts = [];
      let cursor = 0;
      for (let i = 0; i < textIdx; i += 1) {
        const comma = payload.indexOf(',', cursor);
        if (comma === -1) {
          break;
        }
        parts.push(payload.slice(cursor, comma).trim());
        cursor = comma + 1;
      }
      parts.push(payload.slice(cursor));

      if (parts.length <= Math.max(startIdx, endIdx, textIdx)) {
        continue;
      }

      const start = parseTimestamp(parts[startIdx]);
      const end = parseTimestamp(parts[endIdx]);
      if (start === null || end === null || end <= start) {
        continue;
      }

      const cleaned = cleanCueText(
        parts[textIdx]
          .replace(/\\N|\\n|\\h/g, ' ')
          .replace(/\{[^}]*\}/g, '')
      );
      if (cleaned) {
        cues.push({ start: start, end: end, text: cleaned });
      }
    }

    cues.sort((a, b) => a.start - b.start || a.end - b.end);
    return cues;
  }

  // Extracts explicit language metadata declared in the subtitle header or
  // YouTube timedtext query parameters (e.g. TTML `xml:lang="en"`, WebVTT
  // `Language: tr`, or `/api/timedtext?lang=en&tlang=tr`). Returns a BCP-47
  // tag string or ''.
  function extractLanguage(text, url) {
    const rawUrl = String(url || '');
    if (/\/api\/timedtext\b/i.test(rawUrl)) {
      const tlang = (/[?&]tlang=([^&#]+)/i.exec(rawUrl) || [])[1];
      if (tlang) {
        return decodeURIComponent(tlang).trim().toLowerCase();
      }
      const lang = (/[?&]lang=([^&#]+)/i.exec(rawUrl) || [])[1];
      if (lang) {
        return decodeURIComponent(lang).trim().toLowerCase();
      }
    }

    const head = normalizeNewlines(stripBom(String(text || ''))).slice(0, 1500);
    const ttmlLang = /<tt\b[^>]*\bxml:lang\s*=\s*["']([^"']+)["']/i.exec(head);
    if (ttmlLang && ttmlLang[1]) {
      return ttmlLang[1].trim().toLowerCase();
    }
    const vttLang = /^Language\s*:\s*([A-Za-z0-9_-]+)/im.exec(head);
    if (vttLang && vttLang[1]) {
      return vttLang[1].trim().toLowerCase();
    }
    return '';
  }

  function detectFormat(text, url) {
    const source = normalizeNewlines(stripBom(String(text)));
    const head = source.slice(0, 500);
    const scan = source.slice(0, 12000);
    const upperUrl = String(url || '').toUpperCase();

    if (/^\s*\{/.test(head) && (
      /"wireMagic"\s*:\s*"pb3"/i.test(scan) ||
      (/[?&]FMT=JSON3(?:&|$)/.test(upperUrl)) ||
      (/"?events"?\s*:/i.test(scan) && /"(?:tStartMs|dDurationMs|segs)"\s*:/.test(scan))
    )) {
      return 'json3';
    }

    if (/<(?:transcript|timedtext)[\s>]/i.test(source.slice(0, 4000))) {
      return 'srv3';
    }

    if (/<tt[\s>]/i.test(source.slice(0, 4000)) || /\.(?:TTML|DFXP)(?:[?#]|$)/.test(upperUrl)) {
      return 'ttml';
    }

    if (/\[Script Info\]/i.test(head) || /^Dialogue\s*:\s*\d+,/m.test(source.slice(0, 2000)) ||
      /\.(?:ASS|SSA)(?:[?#]|$)/.test(upperUrl)) {
      return 'ass';
    }

    if (head.slice(0, 200).toUpperCase().includes('WEBVTT')) {
      return 'vtt';
    }

    if (/\.VTT(?:[?#]|$)/.test(upperUrl)) {
      return 'vtt';
    }

    return 'srt';
  }

  function parse(text, url) {
    const format = detectFormat(text, url);
    if (format === 'json3') {
      return parseJSON3(text);
    }
    if (format === 'srv3') {
      return parseSRV3(text);
    }
    if (format === 'ttml') {
      return parseTTML(text);
    }
    if (format === 'ass') {
      return parseASS(text);
    }
    return format === 'vtt' ? parseVTT(text) : parseSRT(text);
  }

  DS.parsers = {
    parse: parse,
    parseSRT: parseSRT,
    parseVTT: parseVTT,
    parseJSON3: parseJSON3,
    parseSRV3: parseSRV3,
    parseTTML: parseTTML,
    parseASS: parseASS,
    cleanRollingVTT: cleanRollingVTT,
    extractLanguage: extractLanguage,
    detectFormat: detectFormat,
    parseTimestamp: parseTimestamp,
    cleanCueText: cleanCueText,
    looksLikeDialogue: looksLikeDialogue,
    filterDialogue: filterDialogue
  };
})(typeof self !== 'undefined' ? self : this);
