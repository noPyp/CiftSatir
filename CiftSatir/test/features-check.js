/* Saved-word files, search and order, and the pause at the end of a line.

     node test/features-check.js
*/
'use strict';

const path = require('path');

const root = path.resolve(__dirname, '..');
globalThis.self = globalThis;
require(path.join(root, 'shared/word-export.js'));
require(path.join(root, 'content/auto-pause.js'));
const DS = globalThis.DualSub;

let failures = 0;
function check(label, ok, detail) {
  if (!ok) failures += 1;
  console.log((ok ? 'ok    ' : 'FAIL  ') + label + (ok ? '' : '  (' + JSON.stringify(detail) + ')'));
}

const words = [
  { word: 'reluctant', meanings: ['isteksiz'], partOfSpeech: 'sıfat', savedAt: 2,
    source: { sentence: 'I was\treluctant\nto say it.', trSentence: 'İstemiyordum.' },
    examples: [{ en: 'A reluctant yes.', tr: 'İsteksiz bir evet.' }] },
  { word: 'Ice', meanings: ['buz'], savedAt: 3 },
  { word: 'apple', meanings: ['elma'], savedAt: 1, source: { sentence: '"Apples," she said.' } }
];

const lines = DS.wordExport.toTsv(words).replace(/\n$/, '').split('\n');
const rows = lines.filter((line) => !line.startsWith('#'));
check('tsv: bir başlık bloğu ve kelime başına bir satır', lines.length === 6 && rows.length === 3, lines);
check('tsv: her satırda 7 sütun', rows.every((row) => row.split('\t').length === 7), rows);
check('tsv: sekme ve satır sonu boşluğa döner', rows[0].includes('I was reluctant to say it.'), rows[0]);
check('tsv: tırnakla başlayan alan tırnaklı alan sanılmaz', rows[2].split('\t')[4] === ' "Apples," she said.', rows[2]);
check('json: geri okununca aynı', JSON.stringify(JSON.parse(DS.wordExport.toJson(words))) === JSON.stringify(words));

const names = (list) => list.map((item) => item.word).join(',');
check('sıra: en yeni', names(DS.wordExport.select(words, '', 'new')) === 'Ice,reluctant,apple');
check('sıra: en eski', names(DS.wordExport.select(words, '', 'old')) === 'apple,reluctant,Ice');
check('sıra: A-Z', names(DS.wordExport.select(words, '', 'az')) === 'apple,Ice,reluctant');
check('arama: anlamda', names(DS.wordExport.select(words, 'elma', 'new')) === 'apple');
check('arama: büyük I harfi', names(DS.wordExport.select(words, 'ice', 'new')) === 'Ice');
check('arama: cümlede', names(DS.wordExport.select(words, 'SAY', 'new')) === 'reluctant');

// ---- pause at the end of a line ----
const cues = [{ start: 1, end: 2 }, { start: 2, end: 3 }];
let confidence = '';
const store = {
  has: () => true,
  metaFor: () => ({ confidence: confidence }),
  at: (kind, time) => cues.find((cue) => time >= cue.start && time < cue.end) || null
};
const video = { paused: false, currentTime: 0, playbackRate: 1, pauses: 0,
  pause() { this.paused = true; this.pauses += 1; } };
const pause = DS.autoPause.create(() => ({ video: video, store: store }));
const playTo = (end) => {
  video.paused = false;
  while (!video.paused && video.currentTime < end) {
    video.currentTime += 0.03;
    pause.tick();
  }
};

playTo(5);
check('duraklatma: ilk satır bitmeden', video.pauses === 1 && video.currentTime > 1.85 && video.currentTime < 2, video.currentTime);
playTo(5);
check('duraklatma: devam edince sıradaki satırın sonunda', video.pauses === 2 && video.currentTime > 2.85 && video.currentTime < 3, video.currentTime);
playTo(5);
check('duraklatma: son satırdan sonra durmaz', video.pauses === 2 && video.currentTime >= 5);
video.currentTime = 1;
playTo(5);
check('duraklatma: başa sarınca yeniden', video.pauses === 3 && video.currentTime < 2, video.currentTime);

video.currentTime = 1.2;
video.paused = false;
pause.tick();
video.currentTime = 40;
pause.tick();
check('duraklatma: ileri atlayınca durdurmaz', video.pauses === 3);

confidence = 'live';
video.currentTime = 1;
playTo(3.5);
check('duraklatma: sonu bilinmeyen canlı satırda çalışmaz', video.pauses === 3);

process.exitCode = failures ? 1 : 0;
