// Runs every offline test at the same time and prints one line per test.
//   node test/run-all.js
const { spawn } = require('child_process');
const path = require('path');

const TESTS = ['parser', 'worker', 'load-order', 'lang', 'bridge', 'fixes', 'ui', 'cue-translate', 'adaptor', 'roadmap',
  'popup', 'panel-jump', 'motion', 'scrollbar', 'small-window', 'drag', 'youtube-harvest', 'players'];

Promise.all(TESTS.map((name) => new Promise((resolve) => {
  let output = '';
  const child = spawn(process.execPath, [path.join(__dirname, name + '-check.js')], { cwd: path.join(__dirname, '..') });
  const timer = setTimeout(() => { output += '\nFAIL  süre doldu'; child.kill(); }, 100000);
  child.stdout.on('data', (data) => { output += data; });
  child.stderr.on('data', (data) => { output += data; });
  child.on('close', (code) => {
    clearTimeout(timer);
    console.log((code === 0 ? 'ok    ' : 'FAIL  ') + name);
    if (code !== 0) {
      const failed = output.split('\n').filter((line) => /FAIL/.test(line));
      console.log((failed.length ? failed : output.trim().split('\n').slice(-8)).join('\n'));
    }
    resolve(code === 0);
  });
}))).then((results) => {
  console.log(results.filter(Boolean).length + '/' + results.length + ' geçti');
  process.exitCode = results.every(Boolean) ? 0 : 1;
});
