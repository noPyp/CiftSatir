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

  function parseVTT(text) {
    return cleanRollingVTT(parseBlocks(text, VTT_BLOCK_PREFIXES));
  }

  // YouTube's timedtext endpoint answers in formats the VTT/SRT parsers do not
  // read. The player itself uses `json3` (one event per word for auto captions)
  // and `srv3` (an XML transcript). A harvested second-language track may come
  // back in either, and the player's own caption fetch is sniffed too, so both
  // are parsed here.
  //
  // json3 events are word-sized. Grouping them into sentences keeps the
  // overlay from stuttering one word at a time; the shared sentence builder is
  // used when it is loaded (it always is in the content script).
  function groupSentences(cues) {
    if (DS.sentenceBuilder) {
      return DS.sentenceBuilder.group(cues, { maxWords: 16, joinGap: 1.0 });
    }
    return cues;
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

    for (const event of events) {
      if (!event || !Array.isArray(event.segs)) {
        continue;
      }

      const baseStart = Number(event.tStartMs) / 1000;
      const rawDuration = Number(event.dDurationMs) / 1000;
      if (!Number.isFinite(baseStart) || baseStart < 0) {
        continue;
      }
      const eventEnd = baseStart + (Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 0.001);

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
        for (let i = 0; i < timedSegs.length; i += 1) {
          const segStart = baseStart + (timedSegs[i].offset || 0);
          const nextOffset = i + 1 < timedSegs.length && timedSegs[i + 1].offset !== null
            ? baseStart + timedSegs[i + 1].offset
            : eventEnd;
          const segEnd = Math.max(segStart + 0.05, Math.min(eventEnd, nextOffset));
          cues.push({ start: segStart, end: segEnd, text: timedSegs[i].text });
        }
      } else {
        const raw = event.segs
          .map((seg) => String((seg && seg.utf8) == null ? '' : seg.utf8))
          .join('')
          .replace(/\n+/g, ' ');
        const cueText = cleanCueText(raw);
        if (cueText) {
          cues.push({ start: baseStart, end: eventEnd, text: cueText });
        }
      }
    }

    cues.sort((left, right) => left.start - right.start);
    return groupSentences(clampOverlaps(cues));
  }

  function parseSRV3(text) {
    const source = normalizeNewlines(stripBom(String(text)));
    const cues = [];
    const pattern = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
    let match = pattern.exec(source);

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

      match = pattern.exec(source);
    }

    cues.sort((left, right) => left.start - right.start);
    return groupSentences(clampOverlaps(cues));
  }

  function parseTTMLTime(value, tickRate) {
    const raw = String(value == null ? '' : value).trim();
    if (!raw) {
      return null;
    }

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
      if (unit === 'f') return amount / 30;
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
        return h * 3600 + m * 60 + s + f / 30;
      }
    }

    return parseTimestamp(raw);
  }

  // Parses W3C TTML / DFXP XML subtitles (Netflix, Prime Video, Disney+, BBC).
  function parseTTML(text) {
    const source = normalizeNewlines(stripBom(String(text)));
    const tickMatch = /tickRate\s*=\s*"(\d+)"/i.exec(source.slice(0, 1000));
    const tickRate = tickMatch ? Number(tickMatch[1]) : 10000000;
    const cues = [];
    const pattern = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
    let match = pattern.exec(source);

    while (match) {
      const attrs = match[1] || '';
      const beginMatch = /\bbegin\s*=\s*"([^"]+)"/i.exec(attrs);
      const endMatch = /\bend\s*=\s*"([^"]+)"/i.exec(attrs);
      const durMatch = /\bdur\s*=\s*"([^"]+)"/i.exec(attrs);

      const start = beginMatch ? parseTTMLTime(beginMatch[1], tickRate) : null;
      let end = endMatch ? parseTTMLTime(endMatch[1], tickRate) : null;
      if (end === null && start !== null && durMatch) {
        const dur = parseTTMLTime(durMatch[1], tickRate);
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

  function detectFormat(text, url) {
    const source = normalizeNewlines(stripBom(String(text)));
    const head = source.slice(0, 500);
    const upperUrl = String(url || '').toUpperCase();

    if (/^\s*\{/.test(head) && /"?events"?\s*:/i.test(head) &&
      /"(?:tStartMs|dDurationMs|segs)"\s*:/.test(head)) {
      return 'json3';
    }

    if (/<transcript[\s>]/i.test(head)) {
      return 'srv3';
    }

    if (/<tt[\s>]/i.test(head) || /\.(?:TTML|DFXP)(?:[?#]|$)/.test(upperUrl)) {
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
    detectFormat: detectFormat,
    parseTimestamp: parseTimestamp,
    cleanCueText: cleanCueText,
    looksLikeDialogue: looksLikeDialogue,
    filterDialogue: filterDialogue
  };
})(typeof self !== 'undefined' ? self : this);
