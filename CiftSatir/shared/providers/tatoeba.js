(function (global) {
  'use strict';

  const DS = (global.DualSub = global.DualSub || {});
  const { fetchJson } = DS.providers.util;

  // Tatoeba: a community sentence bank with human Turkish translations. Keyless
  // and CORS-open. It matches inflected forms too ("headaches" also finds
  // "headache"), so the caller checks which sentences really fit the word.
  //
  // The old endpoint returns ten rows per request, which a word used up after
  // being opened two or three times. The new one returns a larger pool in one
  // request; the old one stays as a fallback.
  const ENDPOINT = 'https://api.tatoeba.org/unstable/sentences';
  const OLD_ENDPOINT = 'https://tatoeba.org/en/api_v0/search';
  const POOL = 40;
  // Tatoeba queues requests and often needs 3 s, more when it is busy.
  const TIMEOUT = 9000;

  // Punctuation is search syntax there. A phrase has to match as a phrase.
  function searchTerm(word) {
    const clean = String(word || '').replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').trim();
    return clean.includes(' ') ? '"' + clean + '"' : clean;
  }

  function turkishTranslation(candidate) {
    // The old endpoint groups translations in nested arrays, the new one does not.
    const found = [].concat(...((candidate && candidate.translations) || []))
      .find((item) => item && item.lang === 'tur' && item.text);
    return found ? String(found.text).trim() : '';
  }

  function readRows(list) {
    return (Array.isArray(list) ? list : [])
      .map((row) => ({
        en: String((row && row.text) || '').trim(),
        tr: turkishTranslation(row),
        source: 'Tatoeba'
      }))
      .filter((row) => row.en);
  }

  async function examples(word) {
    const term = searchTerm(word);
    if (!term) {
      return [];
    }

    let rows;
    try {
      const data = await fetchJson(ENDPOINT + '?lang=eng&trans:lang=tur&word_count=4-16&sort=relevance&limit=' + POOL +
        '&q=' + encodeURIComponent(term), null, TIMEOUT, 'Tatoeba');
      rows = readRows(data && data.data);
    } catch (error) {
      const data = await fetchJson(OLD_ENDPOINT + '?from=eng&to=tur&query=' + encodeURIComponent(term) +
        '&orphans=no&unapproved=no&sort=relevance', null, TIMEOUT, 'Tatoeba');
      rows = readRows(data && data.results);
    }
    return rows.filter((row) => row.tr);
  }

  // Rare words have English sentences but no Turkish ones. The caller has these
  // translated by machine.
  async function untranslated(word) {
    const term = searchTerm(word);
    if (!term) {
      return [];
    }
    const data = await fetchJson(ENDPOINT + '?lang=eng&word_count=4-16&sort=relevance&limit=12&q=' +
      encodeURIComponent(term), null, TIMEOUT, 'Tatoeba');
    return readRows(data && data.data);
  }

  DS.providers.tatoeba = {
    id: 'tatoeba',
    examples: examples,
    untranslated: untranslated
  };
})(typeof self !== 'undefined' ? self : this);
