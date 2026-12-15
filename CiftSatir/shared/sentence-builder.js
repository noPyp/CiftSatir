(function (global) {
  'use strict';

  const DS = (global.DualSub = global.DualSub || {});

  // Sentence assembly for auto-generated subtitles.
  //
  // YouTube's automatic captions are painted one fragment at a time: the visible
  // line grows word by word ("so", "so today", "so today I...") and only becomes
  // a sentence at the very end. Rendering every fragment put a stuttering,
  // half-finished line on screen, and the Turkish translation was re-requested
  // for each fragment. This module turns those fragments back into sentences:
  // the fragment is appended to the open sentence, and the sentence is handed
  // over only when it is finished.
  //
  // It is deliberately stateless (append / isTerminal / group). The caller keeps
  // the buffer, which keeps the live YouTube watcher and the offline cue list
  // reader on exactly the same rules.

  // A finished sentence ends with terminal punctuation, optionally followed by a
  // closing quote or bracket. Commas are not a sentence end.
  const TERMINAL_RE = /[.!?…。！？](?:["'”’»)\]]+)?$/;
  const CLAUSE_END_RE = /[,;:—–-](?:["'”’»)\]]+)?$/;
  const INTERNAL_SPLIT_RE = /([.!?…。！？](?:["'”’»)\]]+)?)\s+(?=[^\s])/;

  const DEFAULTS = {
    maxWords: 9,
    minWords: 2,
    clauseWords: 5,
    // A gap longer than this between two captions means a new phrase started
    // even when the speaker's line had no punctuation.
    joinGap: 0.35,
    // Cap assembled ASR cue duration so fast/unpunctuated speech stays tight
    // to the audio instead of showing words 3-5 seconds ahead of speech.
    maxDuration: 2.6
  };

  function words(text) {
    return String(text == null ? '' : text)
      .replace(/\s+/g, ' ')
      .trim()
      .split(' ')
      .filter(Boolean);
  }

  function wordCount(text) {
    return words(text).length;
  }

  // Comparison form of one word: case and punctuation are not part of the
  // identity, because the player repaints "Hello," as "hello" and back.
  function foldWord(value) {
    return String(value == null ? '' : value)
      .toLowerCase()
      .replace(/[’‘]/g, "'")
      .replace(/[^\p{L}\p{N}']/gu, '');
  }

  function foldedWords(text) {
    return words(text).map(foldWord);
  }

  function isTerminal(text) {
    return TERMINAL_RE.test(String(text == null ? '' : text).trim());
  }

  function isClauseEnd(text) {
    return CLAUSE_END_RE.test(String(text == null ? '' : text).trim());
  }

  // Appends a freshly painted caption to the sentence being built.
  //
  // The new text is usually the old text plus a few words ("Hello" ->
  // "Hello everyone"), but it can also be a completely new phrase after the
  // player cleared the line. Finding the largest word overlap keeps both cases
  // from duplicating text.
  function append(buffer, next) {
    const base = String(buffer == null ? '' : buffer).replace(/\s+/g, ' ').trim();
    const addition = String(next == null ? '' : next).replace(/\s+/g, ' ').trim();

    if (!addition) {
      return base;
    }
    if (!base) {
      return addition;
    }

    const baseWords = words(base);
    const nextWords = words(addition);
    const max = Math.min(baseWords.length, nextWords.length);
    let overlap = 0;

    for (let size = max; size > 0; size -= 1) {
      let same = true;
      for (let index = 0; index < size; index += 1) {
        const left = foldWord(baseWords[baseWords.length - size + index]);
        const right = foldWord(nextWords[index]);
        if (left !== right) {
          same = false;
          break;
        }
      }
      if (same) {
        overlap = size;
        break;
      }
    }

    if (overlap >= nextWords.length) {
      // The new line adds nothing; keep what is already assembled.
      return base;
    }

    // The new line is the whole sentence plus more ("Hello" -> "Hello,
    // everyone"). Keeping the newer text preserves punctuation the earlier
    // paint did not have yet.
    if (overlap >= baseWords.length) {
      return addition;
    }

    return base + ' ' + nextWords.slice(overlap).join(' ');
  }

  // True when `text` begins with every word of `prefix`.
  function startsWith(text, prefix) {
    const prefixWords = foldedWords(prefix);
    if (!prefixWords.length) {
      return false;
    }

    const textWords = foldedWords(text);
    if (textWords.length < prefixWords.length) {
      return false;
    }

    for (let index = 0; index < prefixWords.length; index += 1) {
      if (textWords[index] !== prefixWords[index]) {
        return false;
      }
    }

    return true;
  }

  // Removes already-published words from the front of a repainted line. The
  // YouTube caption box keeps the previous line on screen for a moment while the
  // next one starts, so the raw text can include the sentence that is already
  // shown.
  function removePrefix(text, prefix) {
    if (!prefix || !startsWith(text, prefix)) {
      return String(text == null ? '' : text);
    }

    const count = wordCount(prefix);
    return words(text).slice(count).join(' ');
  }

  // Rolling-window version of removePrefix. YouTube's 2-line caption window
  // often drops the first few words of the already-published sentence as a new
  // line scrolls in, so `text` starts with a *suffix* of `previous` rather than
  // the entire `previous`. Strips:
  //   1. the full `previous` prefix (exact startsWith)
  //   2. `text` completely when it is a contiguous (>= 2 words) slice already
  //      contained in `previous`
  //   3. the longest (>= 2 words) suffix of `previous` that matches the front
  //      of `text`
  function stripOverlap(text, previous) {
    const raw = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    if (!raw || !previous) {
      return raw;
    }

    if (startsWith(raw, previous)) {
      return words(raw).slice(wordCount(previous)).join(' ');
    }

    const prevFolded = foldedWords(previous);
    const textWords = words(raw);
    const textFolded = textWords.map(foldWord);

    if (!prevFolded.length || !textFolded.length) {
      return raw;
    }

    // If the entire caption is still a tail/slice of what was already shown
    // (at least 2 words so a single common word starting a new sentence is not
    // eaten), drop it so it is never duplicated.
    if (textFolded.length >= 2 && textFolded.length <= prevFolded.length) {
      const limit = prevFolded.length - textFolded.length;
      for (let start = 0; start <= limit; start += 1) {
        let match = true;
        for (let i = 0; i < textFolded.length; i += 1) {
          if (prevFolded[start + i] !== textFolded[i]) {
            match = false;
            break;
          }
        }
        if (match) {
          return '';
        }
      }
    }

    const max = Math.min(prevFolded.length, textFolded.length);
    for (let size = max; size >= 2; size -= 1) {
      let same = true;
      for (let i = 0; i < size; i += 1) {
        if (prevFolded[prevFolded.length - size + i] !== textFolded[i]) {
          same = false;
          break;
        }
      }
      if (same) {
        return textWords.slice(size).join(' ');
      }
    }

    // A single punctuated tail word from the end of the previous sentence
    // (e.g. "First sentence." followed by "sentence. Second part...") cannot
    // start a new sentence; stripping it prevents "Second sentence." collisions.
    if (textWords.length >= 2 &&
        isTerminal(textWords[0]) &&
        prevFolded[prevFolded.length - 1] === textFolded[0]) {
      return textWords.slice(1).join(' ');
    }

    return raw;
  }

  // Splits a string that contains a completed sentence followed by more words
  // (e.g. fast speech painting "That's right. Now look at this" in one tick).
  // Returns { done: string[], rest: string }.
  function splitCompleted(text) {
    let remaining = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    const done = [];

    while (remaining) {
      const match = INTERNAL_SPLIT_RE.exec(remaining);
      if (!match) {
        break;
      }
      const cut = match.index + match[1].length;
      const head = remaining.slice(0, cut).trim();
      const tail = remaining.slice(match.index + match[0].length).trim();
      // Guard against abbreviations like "Mr." or "Dr." (1 short word before dot).
      if (wordCount(head) < 2 && head.length <= 4 && /\.$/.test(head)) {
        break;
      }
      if (!tail) {
        break;
      }
      done.push(head);
      remaining = tail;
    }

    return { done: done, rest: remaining };
  }

  // Rebuilds sentence-level cues from a list of word- or phrase-level cues.
  // Used for YouTube's auto-generated TextTrack and for the timedtext formats
  // (json3 / srv3) where every word is its own entry.
  function group(cues, options) {
    const opts = Object.assign({}, DEFAULTS, options || {});
    const sorted = (Array.isArray(cues) ? cues : [])
      .filter((cue) => cue && String(cue.text || '').trim())
      .slice()
      .sort((left, right) => Number(left.start) - Number(right.start));

    // Pre-split single cues that already pack multiple sentences together so
    // each sentence gets its own proportional time slot.
    const expanded = [];
    for (const cue of sorted) {
      const start = Number(cue.start);
      const end = Number(cue.end);
      const text = String(cue.text).replace(/\s+/g, ' ').trim();
      const split = splitCompleted(text);
      if (!split.done.length) {
        expanded.push({ start: start, end: end, text: text });
        continue;
      }
      const parts = split.rest ? split.done.concat([split.rest]) : split.done;
      const totalChars = parts.reduce((sum, part) => sum + Math.max(1, part.length), 0);
      const dur = Math.max(0.1, end - start);
      let cursor = start;
      for (let i = 0; i < parts.length; i += 1) {
        const share = dur * (Math.max(1, parts[i].length) / totalChars);
        const nextEnd = i === parts.length - 1 ? Math.max(cursor + 0.05, end) : cursor + share;
        expanded.push({ start: cursor, end: nextEnd, text: parts[i] });
        cursor = nextEnd;
      }
    }

    const out = [];
    let current = null;

    const close = (nextStart) => {
      if (!current) {
        return;
      }
      const text = String(current.text || '').trim();
      if (text) {
        let end = Number(current.end);
        if (Number.isFinite(nextStart) && end > nextStart && nextStart > current.start) {
          end = nextStart;
        }
        out.push({ start: current.start, end: end, text: text });
      }
      current = null;
    };

    for (const cue of expanded) {
      const start = Number(cue.start);
      const end = Number(cue.end);
      const prevOut = out.length ? out[out.length - 1] : null;

      // Strip rolling repetition of the immediately preceding closed sentence.
      let cueText = cue.text;
      if (!current && prevOut && start <= prevOut.end + 0.3) {
        const stripped = stripOverlap(cueText, prevOut.text);
        if (!stripped) {
          continue;
        }
        cueText = stripped;
      }

      if (!current) {
        current = { start: start, end: end, text: cueText };
      } else {
        const gap = start - Number(current.end);
        const currentWords = wordCount(current.text);
        const projectedDuration = Math.max(Number(current.end), end) - Number(current.start);
        const exceedsDuration = opts.maxDuration > 0 &&
          projectedDuration > opts.maxDuration &&
          currentWords >= opts.minWords;
        const continues = gap <= opts.joinGap &&
          !exceedsDuration &&
          !isTerminal(current.text) &&
          currentWords < opts.maxWords &&
          !(opts.clauseWords && currentWords >= opts.clauseWords && isClauseEnd(current.text));

        if (!continues) {
          close(start);
          const closedPrev = out.length ? out[out.length - 1] : null;
          if (closedPrev && start <= closedPrev.end + 0.3) {
            const stripped = stripOverlap(cueText, closedPrev.text);
            if (!stripped) {
              continue;
            }
            cueText = stripped;
          }
          current = { start: start, end: end, text: cueText };
        } else {
          current.text = append(current.text, cueText);
          current.end = Math.max(Number(current.end), end);
        }
      }

      const count = wordCount(current.text);
      const durNow = Number(current.end) - Number(current.start);
      if (isTerminal(current.text) || count >= opts.maxWords ||
          (opts.maxDuration > 0 && durNow >= opts.maxDuration && count >= opts.minWords) ||
          (opts.clauseWords && count >= opts.clauseWords && isClauseEnd(current.text))) {
        close();
      }
    }

    close();

    // Final non-overlap pass so binary search never jumps backwards on ASR cues.
    for (let i = 0; i < out.length - 1; i += 1) {
      if (out[i].end > out[i + 1].start && out[i + 1].start > out[i].start) {
        out[i].end = out[i + 1].start;
      }
    }

    return out;
  }

  DS.sentenceBuilder = {
    append: append,
    isTerminal: isTerminal,
    isClauseEnd: isClauseEnd,
    startsWith: startsWith,
    removePrefix: removePrefix,
    stripOverlap: stripOverlap,
    splitCompleted: splitCompleted,
    group: group,
    words: words,
    wordCount: wordCount,
    foldWord: foldWord,
    DEFAULTS: DEFAULTS
  };
})(typeof self !== 'undefined' ? self : this);
