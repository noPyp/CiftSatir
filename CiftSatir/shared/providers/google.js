(function (global) {
  'use strict';

  const DS = (global.DualSub = global.DualSub || {});
  const { fetchJson } = DS.providers.util;

  // Google's public "gtx" endpoint: the same one the learning site uses. It is
  // keyless, answers in well under a second and covers EN<->TR far better than
  // MyMemory. It is not a documented API, so it is used as the first link in a
  // chain rather than the only link: MyMemory stays behind it as a fallback.
  const ENDPOINT = 'https://translate.googleapis.com/translate_a/single';

  function pickText(data) {
    if (!Array.isArray(data) || !Array.isArray(data[0])) {
      return '';
    }

    // The response is an array of segments: [[translated, original, ...], ...].
    // Joining every segment keeps multi-sentence input intact.
    return data[0]
      .map((segment) => (Array.isArray(segment) ? String(segment[0] || '') : ''))
      .join('')
      .trim();
  }

  async function translate(text, from, to) {
    const source = String(text || '').trim();
    if (!source) {
      return null;
    }

    const url = ENDPOINT +
      '?client=gtx&sl=' + encodeURIComponent(from || 'en') +
      '&tl=' + encodeURIComponent(to || 'tr') +
      '&dt=t&q=' + encodeURIComponent(source);

    const data = await fetchJson(url, null, 6000, 'Google Çeviri');
    const translated = pickText(data);
    return translated || null;
  }

  // Translates multiple subtitle cues in a single HTTP request by joining
  // single-line cues with newlines. Cuts network requests by ~10x (avoiding
  // 429 rate limits) and fills the lookahead buffer fast enough for English
  // and Turkish lines to appear on the exact same frame.
  async function translateBatch(texts, from, to) {
    const cleaned = (Array.isArray(texts) ? texts : [])
      .map((item) => String(item || '').replace(/\r?\n+/g, ' ').trim());
    if (!cleaned.length) {
      return [];
    }
    if (cleaned.length === 1) {
      const single = await translate(cleaned[0], from, to);
      return [single || ''];
    }

    // Keep GET query URL comfortably within length limits (~1400 chars raw).
    const groups = [];
    let current = [];
    let currentLen = 0;
    for (let i = 0; i < cleaned.length; i += 1) {
      const line = cleaned[i];
      if (current.length && (current.length >= 12 || currentLen + line.length + 1 > 1350)) {
        groups.push(current);
        current = [];
        currentLen = 0;
      }
      current.push({ index: i, text: line });
      currentLen += line.length + 1;
    }
    if (current.length) {
      groups.push(current);
    }

    const results = new Array(cleaned.length).fill('');

    for (const group of groups) {
      const joined = group.map((item) => item.text).join('\n');
      const url = ENDPOINT +
        '?client=gtx&sl=' + encodeURIComponent(from || 'en') +
        '&tl=' + encodeURIComponent(to || 'tr') +
        '&dt=t&q=' + encodeURIComponent(joined);

      const data = await fetchJson(url, null, 6000, 'Google Çeviri');
      const combined = pickText(data);
      const rawParts = combined ? combined.split(/\r?\n/).map((line) => line.trim()) : [];
      const parts = rawParts.length === group.length
        ? rawParts
        : rawParts.filter(Boolean);
      if (parts.length === group.length && parts.every((line) => line.length > 0)) {
        for (let i = 0; i < group.length; i += 1) {
          results[group[i].index] = parts[i];
        }
      }
    }

    return results;
  }

  DS.providers.google = {
    id: 'google-translate',
    translate: translate,
    translateBatch: translateBatch
  };
})(typeof self !== 'undefined' ? self : this);
