(function (global) {
  'use strict';

  const DS = (global.DualSub = global.DualSub || {});

  // Saved words as files: a tab separated file Anki imports as it is, and JSON.
  // Also the search and ordering of the saved list, so both can be tested
  // without a popup.

  // A tab or a line break inside a value would start a new column or card.
  function cell(value) {
    return String(value || '').replace(/[\t\r\n]+/g, ' ').trim();
  }

  function toTsv(words) {
    const rows = (words || []).map((item) => {
      const source = item.source || {};
      return [
        item.word,
        (item.meanings || []).join(', '),
        item.partOfSpeech,
        item.ipa,
        source.sentence,
        source.trSentence,
        (item.examples || []).map((example) => example.en + (example.tr ? ' (' + example.tr + ')' : '')).join(' | ')
      ].map(cell)
        // Anki reads a line starting with # as a header, and a quote at the
        // start of a field as the start of a quoted field.
        .map((value) => /^["#]/.test(value) ? ' ' + value : value)
        .join('\t');
    });
    return ['#separator:tab', '#html:false',
      '#columns:Kelime\tAnlam\tTür\tOkunuş\tCümle\tCümle (TR)\tÖrnekler'].concat(rows).join('\n') + '\n';
  }

  function toJson(words) {
    return JSON.stringify(words || [], null, 2);
  }

  // order: 'new' | 'old' | 'az'
  function select(words, query, order) {
    const needle = String(query || '').trim().toLocaleLowerCase('tr');
    const found = (words || []).filter((item) => !needle ||
      [item.word, (item.meanings || []).join(' '), item.source && item.source.sentence]
        .some((value) => {
          const text = String(value || '');
          // English "I" lowercases to "ı" in Turkish, so both foldings are tried.
          return text.toLocaleLowerCase('tr').includes(needle) || text.toLowerCase().includes(needle);
        }));
    return found.sort((a, b) => {
      if (order === 'az') return String(a.word).localeCompare(String(b.word), 'en');
      const difference = (b.savedAt || 0) - (a.savedAt || 0);
      return order === 'old' ? -difference : difference;
    });
  }

  DS.wordExport = { toTsv: toTsv, toJson: toJson, select: select };
})(typeof self !== 'undefined' ? self : this);
