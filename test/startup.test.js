const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const path = require('node:path');
const vm = require('node:vm');
const { buildSync } = require('esbuild');

test('main UI starts while log and Windows version checks are pending', async () => {
  const root = path.resolve(__dirname, '..');
  const { outputFiles } = buildSync({
    absWorkingDir: root, entryPoints: ['src/index.ts'], bundle: true,
    packages: 'external', outdir: 'assets', write: false
  });
  const area = {}, waiting = {}, tip = {}, window = {};
  const app = {
    querySelector: selector => ({
      '.ui-area-main': area, '.ui-area-waiting': waiting
    })[selector]
  };
  const ipcRenderer = new EventEmitter();
  const requests = [];
  ipcRenderer.invoke = async channel => {
    requests.push(channel);
    return { appPath: root, count: 7, size: 100, jpg: 80, webp: 85, backup: false,
      progressive: true, png: [0.6, 0.85] };
  };
  const pending = new Promise(() => {});
  const userAgentData = { platform: 'Windows', getHighEntropyValues: () => pending };
  const modules = {
    path, electron: { ipcRenderer }, 'fs/promises': { access: () => pending },
    fs: { existsSync: () => true },
    nconf: { file: () => ({ load() {}, get() {} }) },
    i18n: { configure() {}, __: key => key },
    'ffmpeg-static': 'ffmpeg', 'ffprobe-static': { path: 'ffprobe' },
    'fluent-ffmpeg': { setFfmpegPath() {}, setFfprobePath() {} }
  };
  vm.runInNewContext(outputFiles.find(file => file.path.endsWith('.js')).text, {
    window, process, __dirname: root, navigator: { language: 'zh-CN', userAgentData },
    console: { log() {}, warn() {}, error: console.error },
    document: {
      addEventListener() {}, getElementById: id => id === 'tip' ? tip : null,
      querySelector: selector => selector === '#ui-app' ? app : null
    },
    require: id => modules[id] || {}
  });

  // Neither background check resolves, and no page-load notification is sent.
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requests, ['main-window:init']);
  assert.match(area.innerHTML, /ui-area-icon/);
  assert.equal(waiting.innerHTML, 'waiting');
  assert.equal(window.shareCount, 7);
  assert.equal(window.shareSize, 100);
  ipcRenderer.emit('share-data', {}, 8, 120);
  assert.equal(window.shareCount, 8);
  assert.equal(window.shareSize, 120);
});
