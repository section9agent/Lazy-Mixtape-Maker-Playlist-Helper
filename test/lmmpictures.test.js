// Using Lazy Mixtape Maker's own pictures of your MilkDrop presets (its thumbnails folder) instead of drawing them.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const VL = require('../main/visuals');

const SRC = '[preset00]\nper_frame_1=zoom=1.01; // café ✓ 🎵\n';

test("the picture's file name is worked out the way Lazy Mixtape Maker works it out", () => {
  // the same as Python's hashlib.sha1(json.dumps([1, (256, 144), 4.0, "milkdrop", SRC, [], [], auto_input]))[:24],
  // checked against lazy_mixtape_maker/thumbs.py file_for (accents and emoji included)
  assert.deepStrictEqual(VL.lmmPictureNames('milkdrop', SRC), ['cf3bad919afb0495d4489f8b.jpg', '8ea53adbb05e5e2169ae3f40.jpg']);
});

test("one of your presets shows Lazy Mixtape Maker's picture when it has drawn one", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmmpic-'));
  fs.mkdirSync(path.join(dir, 'shaders', 'My preset'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'thumbnails'));
  fs.writeFileSync(path.join(dir, 'shaders', 'My preset', 'abcdef0123.json'), JSON.stringify({ id: 'abcdef0123', name: 'My preset', kind: 'milkdrop', source: SRC, added: '1' }));
  fs.writeFileSync(path.join(dir, 'shaders', 'def0123456.json'), JSON.stringify({ id: 'def0123456', name: 'Not drawn', kind: 'milkdrop', source: 'x', added: '2' }));
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(300, 7)]);
  fs.writeFileSync(path.join(dir, 'thumbnails', '8ea53adbb05e5e2169ae3f40.jpg'), jpg);
  const lib = new VL.Library(dir);
  assert.strictEqual(lib.lmmPicture('abcdef0123'), `data:image/jpeg;base64,${jpg.toString('base64')}`);
  assert.strictEqual(lib.lmmPicture('def0123456'), '');
  assert.strictEqual(lib.lmmPicture('nope'), '');
});
