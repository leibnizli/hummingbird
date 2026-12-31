const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { transformSync } = require('esbuild');
const sharp = require('sharp');

// A red left half and a blue right half distinguish clockwise from anticlockwise.
async function fixture(t, orientation, format = 'jpeg') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hummingbird-'));
  t.after(() => {
    // Release files held by the libvips cache before cleanup on Windows.
    sharp.cache(false);
    sharp.cache(true);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  const file = path.join(dir, `input.${format}`);
  const pixels = Buffer.alloc(80 * 40 * 3);
  for (let i = 0; i < 80 * 40; i++) {
    pixels[i * 3 + (i % 80 < 40 ? 0 : 2)] = 255;
  }
  const image = sharp(pixels, { raw: { width: 80, height: 40, channels: 3 } });
  if (orientation) image.withMetadata({ orientation });
  await image.toFormat(format).toFile(file);
  assert.equal((await sharp(fs.readFileSync(file)).metadata()).orientation, orientation);
  return file;
}

// Run the renderer scripts without starting Electron. Keep Sharp and file I/O real.
function renderer(script, adapters) {
  const filename = path.join(__dirname, '..', script);
  const source = fs.readFileSync(filename, 'utf8');
  const context = {
    __dirname: path.dirname(filename), module: { exports: {} },
    console: { log() {}, warn() {}, error() {} },
    navigator: { language: 'en-US' }, window: { shareCount: 0, shareSize: 0 },
    document: { getElementById: id => id === 'tip' ? {} : null, addEventListener() {} },
    requestAnimationFrame: callback => callback(),
    require(id) {
      if (['sharp', 'path', 'util'].includes(id)) return require(id);
      return adapters[id] || {};
    }
  };
  // app.js mixes ESM imports with CommonJS; convert.js is a classic browser script.
  const code = script === 'src/app.js' ? transformSync(source, { format: 'cjs' }).code : source;
  vm.runInNewContext(code, context, { filename });
  return context;
}

function convert(file, format) {
  return new Promise((resolve, reject) => {
    const page = renderer('public/convert.js', {
      electron: { shell: { openPath() {} } },
      fs: {
        writeFile(out, buffer, done) {
          fs.writeFile(out, buffer, err => {
            done(err);
            if (err) reject(err);
            else resolve(out);
          });
        }
      }
    });
    page.files = [{ path: file, type: `image/${path.extname(file).slice(1)}` }];
    page.checkedData = [format];
    page.Convert();
  });
}

function compress(file, settings) {
  return new Promise((resolve, reject) => {
    const ipcRenderer = {
      on(channel, listener) {
        if (channel === 'quality') listener(null, 80, 85);
        if (channel === 'progressive') listener(null, true);
      },
      send(channel) {
        if (channel !== 'set-share') return;
        if (app.filesArray[0].skip) reject(new Error('JPEG was skipped'));
        else resolve(file);
      }
    };
    const page = renderer('src/app.js', {
      fs, electron: { ipcRenderer }, i18n: { __: key => key },
      '../configuration': { get: key => settings[key] },
      './util.js': { getUserHome: () => path.dirname(file) },
      './components/pie': class { set() {} },
      'ffmpeg-static': 'ffmpeg', 'ffprobe-static': { path: 'ffprobe' },
      'fluent-ffmpeg': { setFfmpegPath() {}, setFfprobePath() {} }
    });
    const app = new page.module.exports({ querySelector: selector => selector === '.ui-area-main' ? {} : null });
    app.filesArray = [{ path: file, type: 'image/jpeg', size: fs.statSync(file).size }];
    app._delFiles();
  });
}

async function check(file, format, width, height, corners) {
  // Compression overwrites the input path. Inspect the bytes now on disk, not a cached load.
  const output = sharp(fs.readFileSync(file));
  const meta = await output.metadata();
  assert.equal(meta.format, format === 'avif' ? 'heif' : format);
  assert.deepEqual([meta.width, meta.height], [width, height]);
  assert.ok(!meta.orientation || meta.orientation === 1, 'output must not rotate again');
  // The TIFF encoder targets 1-bit output, so only check its geometry and tag.
  if (format === 'tiff') return;

  // Sample red/blue quadrants in reading order, away from compression artifacts.
  const { data, info } = await output.raw().toBuffer({ resolveWithObject: true });
  function colorAt(x, y) {
    const offset = (Math.floor(y) * width + Math.floor(x)) * info.channels;
    const contrast = data[offset] - data[offset + 2];
    assert.ok(Math.abs(contrast) > 100, 'expected a red or blue pixel');
    return contrast > 0 ? 'R' : 'B';
  }
  const row = y => colorAt(width / 4, y) + colorAt(3 * width / 4, y);
  assert.equal(row(height / 4) + row(3 * height / 4), corners);
}

for (const [input, output, orientation, width, height, corners] of [
  ['jpeg', 'png', 6, 40, 80, 'RRBB'],
  ['jpeg', 'webp', 8, 40, 80, 'BBRR'],
  ['webp', 'jpeg', 6, 40, 80, 'RRBB'],
  ['jpeg', 'gif', 6, 40, 80, 'RRBB'],
  ['jpeg', 'avif', 8, 40, 80, 'BBRR'],
  ['jpeg', 'tiff', 6, 40, 80],
  ['jpeg', 'png', 2, 80, 40, 'BRBR'],
  ['jpeg', 'png', undefined, 80, 40, 'RBRB']
]) {
  test(`${input} to ${output}, orientation ${orientation}`, async t => {
    const file = await fixture(t, orientation, input);
    await check(await convert(file, output), output, width, height, corners);
  });
}

for (const [orientation, settings, width, height, corners] of [
  [6, {}, 40, 80, 'RRBB'],
  [8, { maxWidth: '20' }, 20, 40, 'BBRR'],
  [6, { maxHeight: '60' }, 30, 60, 'RRBB'],
  [6, { maxWidth: '60' }, 40, 80, 'RRBB'],
  [6, { maxWidth: '20', maxHeight: '60' }, 20, 40, 'RRBB'],
  [2, {}, 80, 40, 'BRBR'],
  [undefined, { maxWidth: '40' }, 40, 20, 'RBRB']
]) {
  test(`compress JPEG, orientation ${orientation}, ${JSON.stringify(settings)}`, async t => {
    const file = await fixture(t, orientation);
    await check(await compress(file, settings), 'jpeg', width, height, corners);
  });
}
